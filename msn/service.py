"""Serviço Messenger do ZapFlow (NÃO OFICIAL, usa a API privada do Facebook).

Fala HTTP simples com o ZapFlow (igual o serviço do Instagram) e guarda a conta logada
em memória (ACC) pelo tempo que o processo roda.

Como funciona (versão "como a gente consegue"):
  - a conta do Facebook entra só com o COOKIE da sessão (c_user e xs) — e-mail e senha
    sozinhos o Facebook já bloqueia hoje, então nem tenta;
  - a biblioteca é a `fbapy` (pip install fbapy, pacote Python de verdade, com código —
    testei de ponta a ponta antes de usar: a "facebook-chat-api" que estava aqui antes não
    existe no PyPI, e a "fca-unofficial" só tem a descrição lá, nenhum código dentro —
    nenhuma das duas chegava a funcionar);
  - ENVIAR é por HTTP simples (api.http.send_message) — não precisa de MQTT ligado;
  - LER as mensagens novas é por um OUVINTE em tempo real (api.listen_mqtt), não por
    buscar o histórico: essa biblioteca não tem um método de "listar conversas antigas"
    hoje, só o tempo real. Por isso cada mensagem que chega fica guardada numa lista em
    memória (BUFFERS) e /inbox só lê dali — não existe um "puxar de novo" o que já passou
    antes de o ouvinte estar de pé (ex.: se o processo reiniciar, as conversas de antes
    somem daqui, mas continuam no Facebook de verdade, só não aparecem no ZapFlow).

Aviso: uso fora dos termos do Facebook/Meta. A conta pode ser bloqueada. Use uma conta
secundária (a mesma de sempre: quem faz atendimento não é a conta pessoal). É uma
biblioteca pequena, sem muita gente por trás — pode quebrar quando o Facebook mudar algo,
como qualquer integração não oficial (isso nunca dá pra garantir 100%, oficial é diferente).

Endpoints:
  GET  /health
  POST /login   {name, cookie}
  POST /logout  {name}
  GET  /inbox?since=123        -> [{id, thread, text, from_me, ts, author}]
  POST /send   {name, thread, text, media_b64?, media_mimetype?, media_nome?}  (foto/áudio/arquivo em base64)
  GET  /me     {name}
  GET  /ouvindo?name=...  -> {ouvindo, ultimo_evento, quedas} — o ZapFlow usa pra saber se o
                             ouvinte MQTT caiu e reconectar a conta sozinho quando precisar
"""
import base64, json, os, threading, time, traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

KEY = os.environ.get("MSN_API_KEY", "")
DATA = os.environ.get("MSN_DATA_DIR", "/data/msn")
PORT = int(os.environ.get("MSN_PORT", "8091"))
os.makedirs(DATA, exist_ok=True)
ACC = {}          # name -> api logada (fbapy)
ACC_UID = {}      # name -> id da própria conta (pra saber quando uma mensagem é nossa, não do cliente)
ATIVA = set()     # names logados agora — o ouvinte MQTT roda numa thread que a lib não dá
                  # como parar de verdade; ao deslogar, só tira daqui, e o evento que ainda
                  # chegar dessa thread (órfã) é ignorado por não estar mais em ATIVA.
THREAD_GROUP = {} # name -> {thread_id: é grupo?} — guardado de quando a mensagem chegou,
                  # pra mandar a resposta do jeito certo (grupo manda diferente de 1-a-1)
BUFFERS = {}      # name -> lista das últimas mensagens recebidas (o ouvinte vai enchendo)
LOCK = threading.Lock()
LOCKS = {}        # um lock por conta (a biblioteca não é thread-safe)
OUVINTE = {}      # name -> {"ouvindo": bool, "ultimo_evento": ms, "quedas": int} — pra saber se o
                  # ouvinte caiu (o ZapFlow usa isso pra reconectar sozinho quando percebe que parou)


class Err(Exception):
    def __init__(self, msg, status=400, code="error"):
        super().__init__(msg); self.status = status; self.code = code


def acct_lock(name):
    with LOCK:
        return LOCKS.setdefault(name, threading.Lock())


def parse_cookie(raw):
    """"c_user=123; xs=abc" -> {"c_user": "123", "xs": "abc"}"""
    out = {}
    for part in str(raw or "").split(";"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        if k:
            out[k] = v.strip()
    return out


def client_of(name):
    c = ACC.get(name)
    if not c:
        raise Err("A conta do Messenger não está conectada", 404, "not_logged")
    return c


def _buffer_of(name):
    return BUFFERS.setdefault(name, [])


def _on_event(name):
    # chamado pela fbapy como cb(event, api) — confirmado lendo o código-fonte dela
    # (_apis/_listen_mqtt.py): nada de "erro" como primeiro argumento.
    def cb(event, api):
        if name not in ATIVA or not isinstance(event, dict):
            return   # conta já deslogada (ou thread órfã de um login antigo) — ignora
        OUVINTE.setdefault(name, {})["ultimo_evento"] = int(time.time() * 1000)   # prova de vida do
        # ouvinte: QUALQUER evento conta (digitando, reação...), não só mensagem de texto
        try:
            if event.get("type") != "message":
                return   # digitando, reação, presença, etc. — só texto de verdade interessa
            texto = str(event.get("body") or "").strip()
            if not texto:
                return
            thread = str(event.get("thread_id") or "")
            autor = str(event.get("sender_id") or "")
            ts = event.get("timestamp")
            try:
                ts = int(ts)
            except (TypeError, ValueError):
                ts = 0
            THREAD_GROUP.setdefault(name, {})[thread] = bool(event.get("is_group"))
            msg = {
                "id": str(event.get("message_id") or (thread + ":" + str(int(time.time() * 1000)))),
                "thread": thread, "text": texto,
                "from_me": bool(autor) and autor == str(ACC_UID.get(name, "")),
                "ts": ts or int(time.time() * 1000), "author": autor,
            }
            with acct_lock(name):
                buf = _buffer_of(name)
                buf.append(msg)
                del buf[:-300]   # só guarda as últimas 300 — isso aqui é um buffer, não histórico
        except Exception:
            traceback.print_exc()
    return cb


def _iniciar_listener(name, api):
    # api.listen_mqtt(...) é PRA ficar rodando pra sempre, mas na prática cai de vez em
    # quando (rede, o Facebook fechando a conexão) e aí a própria lib simplesmente sai da
    # função — sem avisar erro nenhum. Antes disso aqui a thread morria ali e ninguém
    # percebia: a conta continuava marcada "conectada" no ZapFlow, só que nenhuma
    # mensagem nova chegava mais (foi o que aconteceu: a mensagem chegou de verdade no
    # Messenger, mas o ouvinte já tinha caído). Agora, enquanto a conta continuar logada
    # (em ATIVA), ela entra de novo sozinha, com uma pausa que cresce a cada queda seguida
    # (2s, 4s, 8s... até 60s) pra não bater sem parar se a queda for coisa do Facebook.
    def correr():
        atraso = 2
        while name in ATIVA:
            OUVINTE.setdefault(name, {})["ouvindo"] = True
            try:
                api.listen_mqtt(_on_event(name))
            except Exception:
                traceback.print_exc()
            if name not in ATIVA:
                break
            st = OUVINTE.setdefault(name, {})
            st["ouvindo"] = False
            st["quedas"] = st.get("quedas", 0) + 1
            time.sleep(atraso)
            atraso = min(atraso * 2, 60)
    threading.Thread(target=correr, daemon=True, name=f"msn-listen-{name}").start()


def login(b):
    name = b["name"]
    cookie = parse_cookie(b.get("cookie"))
    if not cookie:
        # a biblioteca de hoje só aceita entrar pelo cookie — e-mail+senha sozinho o
        # Facebook já barra (é por isso que o jeito antigo deste serviço nunca funcionava
        # de verdade: tentava senha primeiro, e isso nem existe mais pra automação).
        raise Err("O Messenger só entra pelo cookie da sessão (c_user e xs) — e-mail e senha não são mais aceitos para login automático. Copie o cookie do navegador já logado na conta e cole aqui.", 400, "bad_password")
    from fbapy import Client
    app_state = [{"key": k, "value": v, "path": "/", "domain": ".facebook.com"} for k, v in cookie.items()]
    appstate_b64 = base64.b64encode(json.dumps(app_state).encode("utf-8")).decode("ascii")
    with acct_lock(name):
        client = Client()
        try:
            api = client.login(appstate_b64)
        except Exception as e:
            raise Err("Não consegui entrar no Facebook com esse cookie: " + str(e)[:220], 502, "login_failed")
        if api is None:
            # a lib não diz o motivo de volta (só imprime no log) — cookie vencido e
            # confirmação de segurança pedida ficam parecidos daqui, por isso a mensagem
            # cobre os dois.
            raise Err("O cookie não entrou — pode estar vencido ou o Facebook pediu confirmação de segurança. Abra o Facebook no navegador (resolva qualquer aviso que aparecer), pegue o cookie de novo já logado, e tente mais uma vez.", 409, "challenge")
        uid = str(getattr(client, "user_id", "") or "")
        ACC[name] = api
        ACC_UID[name] = uid
        ATIVA.add(name)
        BUFFERS.setdefault(name, [])
        OUVINTE[name] = {"ouvindo": False, "ultimo_evento": 0, "quedas": 0}
        _iniciar_listener(name, api)
        return {"status": "open", "name": "", "email": str(b.get("email") or ""), "cookie": True, "id": uid}


def logout(name):
    with acct_lock(name):
        ATIVA.discard(name)
        ACC.pop(name, None)
        ACC_UID.pop(name, None)
        BUFFERS.pop(name, None)
        THREAD_GROUP.pop(name, None)
        OUVINTE.pop(name, None)
    return {"ok": True}


def ouvindo(name):
    # pra quem não está logado ainda, devolve "não está ouvindo" em vez de dar erro —
    # o ZapFlow chama isso periodicamente pra toda conta marcada como conectada.
    st = OUVINTE.get(name) or {}
    return {"ouvindo": bool(st.get("ouvindo")), "ultimo_evento": st.get("ultimo_evento", 0), "quedas": st.get("quedas", 0)}


def inbox(name, since=0):
    client_of(name)   # só confere que a conta está logada (dá 404 "not_logged" senão)
    with acct_lock(name):
        buf = list(_buffer_of(name))
    since = int(since or 0)
    msgs = [m for m in buf if not since or m["ts"] > since]
    msgs.sort(key=lambda x: x["ts"])
    return msgs[-120:]


def send(name, thread, text, media_b64=None, media_mimetype=None, media_nome=None):
    api = client_of(name)
    text = str(text or "")
    if not text.strip() and not media_b64:
        raise Err("Mensagem vazia", 400, "error")
    is_group = THREAD_GROUP.get(name, {}).get(str(thread))   # None = a lib tenta adivinhar sozinha
    msg = {"body": text}
    tmp_path, fh = None, None
    if media_b64:
        # a fbapy só aceita anexo como arquivo de verdade aberto em disco (BufferedReader),
        # não aceita bytes em memória — por isso grava num temporário, manda e apaga na hora.
        import base64, tempfile
        try:
            data = base64.b64decode(media_b64)
        except Exception:
            raise Err("Anexo inválido (base64 corrompido)", 400, "error")
        nome = str(media_nome or "arquivo")
        suffix = "." + nome.rsplit(".", 1)[-1] if "." in nome else ""
        fd, tmp_path = tempfile.mkstemp(suffix=suffix)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        fh = open(tmp_path, "rb")
        msg["attachment"] = (nome, fh, str(media_mimetype or "application/octet-stream"))
    with acct_lock(name):
        try:
            r = api.http.send_message(msg, str(thread), is_group=is_group)
        except Exception as e:
            raise Err("Não consegui mandar a mensagem pelo Messenger: " + str(e)[:200], 500, "send_failed")
        finally:
            if fh:
                fh.close()
            if tmp_path:
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
    ident = ""
    if isinstance(r, dict):
        ident = str(r.get("message_id") or (r.get("payload") or {}).get("message_id") or "")
    return {"id": ident or f"{thread}:{int(time.time())}"}


def me(name):
    client_of(name)
    return {"name": "", "id": str(ACC_UID.get(name, ""))}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/health":
            return self._send(200, {"ok": True, "accounts": len(ACC)})
        if u.path == "/inbox":
            if self.headers.get("x-api-key") != KEY:
                return self._send(401, {"error": "chave inválida"})
            q = parse_qs(u.query)
            name = (q.get("name") or [""])[0]
            since = int((q.get("since") or ["0"])[0] or 0)
            try:
                return self._send(200, inbox(name, since))
            except Err as e:
                return self._send(e.status, {"error": str(e), "code": e.code})
            except Exception as e:
                return self._send(500, {"error": str(e)[:200]})
        if u.path == "/me":
            if self.headers.get("x-api-key") != KEY:
                return self._send(401, {"error": "chave inválida"})
            q = parse_qs(u.query)
            try:
                return self._send(200, me((q.get("name") or [""])[0]))
            except Err as e:
                return self._send(e.status, {"error": str(e), "code": e.code})
            except Exception as e:
                return self._send(500, {"error": str(e)[:200]})
        if u.path == "/ouvindo":
            if self.headers.get("x-api-key") != KEY:
                return self._send(401, {"error": "chave inválida"})
            q = parse_qs(u.query)
            return self._send(200, ouvindo((q.get("name") or [""])[0]))
        return self._send(404, {"error": "msn: " + u.path})

    def do_POST(self):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        try:
            b = json.loads(raw or b"{}")
        except Exception:
            b = {}
        if self.headers.get("x-api-key") != KEY:
            return self._send(401, {"error": "chave inválida"})
        try:
            if u.path == "/login":
                return self._send(200, login(b))
            if u.path == "/logout":
                return self._send(200, logout(b.get("name", "")))
            if u.path == "/send":
                return self._send(200, send(b.get("name", ""), b.get("thread", ""), b.get("text", ""),
                                             b.get("media_b64"), b.get("media_mimetype"), b.get("media_nome")))
        except Err as e:
            return self._send(e.status, {"error": str(e), "code": e.code})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"error": str(e)[:200]})
        return self._send(404, {"error": "msn: " + u.path})


if __name__ == "__main__":
    print(f"Serviço do Messenger em http://0.0.0.0:{PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
