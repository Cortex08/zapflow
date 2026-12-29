"""Serviço Instagram do ZapFlow (NÃO OFICIAL, usa a API privada do app via instagrapi).
Fala HTTP simples com o ZapFlow. Guarda a sessão de cada conta em IG_DATA_DIR para manter logado.
Aviso: uso fora dos termos do Instagram; contas podem ser bloqueadas."""
import json, os, re, threading, traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

KEY = os.environ.get("IG_API_KEY", "")
DATA = os.environ.get("IG_DATA_DIR", "/data/ig")
PORT = int(os.environ.get("IG_PORT", "8090"))
os.makedirs(DATA, exist_ok=True)
ACC = {}          # name -> instagrapi Client
LOCK = threading.Lock()
LOCKS = {}        # um lock por conta: o instagrapi não é thread-safe


def acct_lock(name):
    with LOCK:
        return LOCKS.setdefault(name, threading.Lock())


def safe(name):
    return re.sub(r"[^a-zA-Z0-9_.-]", "_", name)


def sess_path(name):
    return os.path.join(DATA, safe(name) + ".json")


def new_client(proxy=None):
    from instagrapi import Client
    cl = Client()
    cl.delay_range = [2, 6]          # pausas curtas entre chamadas internas
    cl.set_locale("pt_BR"); cl.set_country("BR"); cl.set_country_code(55); cl.set_timezone_offset(-3 * 3600)
    if proxy:
        cl.set_proxy(proxy)
    return cl


class Err(Exception):
    def __init__(self, msg, status=400, code="error"):
        super().__init__(msg); self.status = status; self.code = code


def get(name):
    cl = ACC.get(name)
    if not cl:
        raise Err("Conta não está logada no serviço", 404, "not_logged")
    return cl


def login(b):
    name, user, pw = b["name"], b["username"], b.get("password", "")
    cl = new_client(b.get("proxy") or None)
    p = sess_path(name)
    if os.path.exists(p):
        try:
            cl.load_settings(p)
            if b.get("proxy"):
                cl.set_proxy(b["proxy"])
        except Exception:
            pass
    from instagrapi.exceptions import TwoFactorRequired, ChallengeRequired, BadPassword, ChallengeUnknownStep
    try:
        cl.login(user, pw, verification_code=(b.get("code") or ""))
    except TwoFactorRequired:
        return {"status": "2fa", "message": "Digite o código do app autenticador / SMS e tente de novo."}
    except (ChallengeRequired, ChallengeUnknownStep):
        return {"status": "challenge", "message": "O Instagram pediu verificação. Abra o app no celular, aprove 'Fui eu' e tente de novo."}
    except BadPassword:
        raise Err("Usuário ou senha incorretos", 401, "bad_password")
    except Exception as e:
        raise Err(str(e)[:300], 502, "login_failed")
    cl.dump_settings(p)
    ACC[name] = cl
    return {"status": "open", "user_id": str(cl.user_id), "username": user, "full_name": ""}


def with_relogin(name, fn):
    cl = get(name)
    with acct_lock(name):
        try:
            return fn(cl)
        except Exception as e:
            msg = type(e).__name__
            if msg in ("LoginRequired", "ClientLoginRequired", "ChallengeRequired", "ChallengeUnknownStep", "CaptchaChallengeRequired"):
                ACC.pop(name, None)
                raise Err("Sessão expirou, é preciso entrar de novo", 401, "not_logged")
            if msg in ("PleaseWaitFewMinutes", "RateLimitError", "ClientThrottledError"):
                raise Err("Instagram pediu para aguardar (limite). Tente em alguns minutos.", 429, "rate_limited")
            if msg in ("FeedbackRequired", "ActionBlock", "SpamDetected", "SentryBlock", "ClientForbiddenError", "ProxyAddressIsBlocked"):
                raise Err("Ação bloqueada pelo Instagram nesta conta", 403, "blocked")
            raise Err(f"{msg}: {str(e)[:200]}", 502, "ig_error")


def dm(name, b):
    def f(cl):
        user = str(b["user"]).lstrip("@")
        uid = int(user) if user.isdigit() else int(cl.user_id_from_username(user))
        m = cl.direct_send(b["text"], user_ids=[uid])
        return {"id": str(m.id), "thread_id": str(m.thread_id or ""), "user_id": str(uid)}
    return with_relogin(name, f)


def inbox(name, since):
    def f(cl):
        out = []
        me = str(cl.user_id)
        for t in cl.direct_threads(amount=20):
            peers = {str(u.pk): u for u in t.users}
            for m in t.messages:
                ts = int(m.timestamp.timestamp() * 1000)
                if ts <= since:
                    continue
                uid = str(m.user_id)
                other = None if uid == me else peers.get(uid)
                if not peers:
                    continue
                peer = other or next(iter(peers.values()))
                out.append({"id": str(m.id), "thread_id": str(t.id), "user_id": str(peer.pk), "username": peer.username,
                            "full_name": peer.full_name or "", "text": m.text or ("[mídia]" if m.item_type != "text" else ""),
                            "ts": ts, "from_me": uid == me})
        return sorted(out, key=lambda x: x["ts"])
    return with_relogin(name, f)


def media(name, amount):
    def f(cl):
        return [{"pk": str(m.pk), "code": m.code, "caption": (m.caption_text or "")[:120], "like_count": m.like_count,
                 "comment_count": m.comment_count, "taken_at": int(m.taken_at.timestamp() * 1000)}
                for m in cl.user_medias(cl.user_id, amount)]
    return with_relogin(name, f)


def comments(name, pk, amount):
    def f(cl):
        return [{"id": str(c.pk), "user_id": str(c.user.pk), "username": c.user.username, "text": c.text,
                 "ts": int(c.created_at_utc.timestamp() * 1000)} for c in cl.media_comments(pk, amount)]
    return with_relogin(name, f)


def likers(name, pk):
    def f(cl):
        return [{"user_id": str(u.pk), "username": u.username, "full_name": u.full_name or ""} for u in cl.media_likers(pk)]
    return with_relogin(name, f)


def resolve(name, url):
    def f(cl):
        pk = cl.media_pk_from_url(url)
        return {"pk": str(pk)}
    return with_relogin(name, f)


def me(name):
    def f(cl):
        u = cl.user_info(cl.user_id)
        return {"username": u.username, "followers": u.follower_count, "following": u.following_count, "media": u.media_count}
    return with_relogin(name, f)


def followers(name, amount, cursor):
    """Uma página de seguidores da própria conta (o ZapFlow pede página por página, com pausas, para não chamar atenção)."""
    def f(cl):
        users, nxt = cl.user_followers_v1_chunk(cl.user_id, max_amount=max(1, min(amount, 200)), max_id=cursor or "")
        return {"users": [{"pk": str(u.pk), "username": u.username, "full_name": u.full_name or "", "is_private": bool(u.is_private)} for u in users],
                "next": nxt or ""}
    return with_relogin(name, f)


def logout(name):
    cl = ACC.pop(name, None)
    try:
        if cl: cl.logout()
    except Exception:
        pass
    try: os.remove(sess_path(name))
    except OSError: pass
    return {"ok": True}


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass

    def reply(self, status, data):
        raw = json.dumps(data).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)

    def handle_any(self, method):
        try:
            if KEY and self.headers.get("x-api-key") != KEY:
                return self.reply(401, {"error": "chave inválida"})
            u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}; p = u.path.strip("/").split("/")
            n = int(self.headers.get("Content-Length") or 0); body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            if method == "GET" and p == ["health"]: return self.reply(200, {"ok": True, "accounts": len(ACC)})
            if method == "POST" and p == ["login"]: return self.reply(200, login(body))
            if p[0] == "accounts" and len(p) >= 3:
                name, act = p[1], p[2]
                if method == "GET" and act == "status": get(name); return self.reply(200, {"status": "open"})
                if method == "POST" and act == "dm": return self.reply(200, dm(name, body))
                if method == "GET" and act == "inbox": return self.reply(200, inbox(name, int(q.get("since", 0))))
                if method == "GET" and act == "media": return self.reply(200, media(name, int(q.get("amount", 12))))
                if method == "GET" and act == "comments": return self.reply(200, comments(name, q["media"], int(q.get("amount", 50))))
                if method == "GET" and act == "likers": return self.reply(200, likers(name, q["media"]))
                if method == "GET" and act == "resolve": return self.reply(200, resolve(name, q["url"]))
                if method == "GET" and act == "me": return self.reply(200, me(name))
                if method == "GET" and act == "followers": return self.reply(200, followers(name, int(q.get("amount", 100)), q.get("cursor", "")))
                if method == "POST" and act == "logout": return self.reply(200, logout(name))
            self.reply(404, {"error": "rota não encontrada"})
        except Err as e:
            self.reply(e.status, {"error": str(e), "code": e.code})
        except KeyError as e:
            self.reply(400, {"error": f"campo ausente: {e}"})
        except Exception as e:
            traceback.print_exc(); self.reply(500, {"error": str(e)[:300]})

    def do_GET(self): self.handle_any("GET")
    def do_POST(self): self.handle_any("POST")


if __name__ == "__main__":
    print(f"[ig] serviço Instagram em :{PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
