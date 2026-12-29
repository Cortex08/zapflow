// Serviço Messenger SIMULADO (mesma API do msn/service.py), só para testar o ZapFlow sem conta real.
// Uso: node dev/mock-msn.js
// Controle: POST /mock/in {account,thread,author,text} | /mock/sent | /mock/restart
import http from 'node:http';
const PORT = +process.env.MOCK_MSN_PORT || 8091, KEY = process.env.MOCK_MSN_KEY || 'msn-key';
const logged = new Set(), inbox = new Map(), sent = [], ouvindoCaido = new Set();
let id = 0, recusa = false, logins = 0;   // recusa=true: o serviço simula a sessão caída e não aceita entrar sozinho
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname.split('/').filter(Boolean), send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  let b = {}; try { const c = []; for await (const x of req) c.push(x); b = JSON.parse(Buffer.concat(c).toString() || '{}'); } catch {}
  if (p[0] === 'mock') {
    if (p[1] === 'sent') return send(200, sent);
    if (p[1] === 'restart') { logged.clear(); recusa = true; return send(200, { ok: true }); }
    if (p[1] === 'ok') { recusa = false; return send(200, { ok: true }); }
    if (p[1] === 'logins') return send(200, { logins });
    // simula o ouvinte MQTT caindo sem avisar (rede, o Facebook fechando a conexão) — a
    // conta continua "logada" (como caiu de verdade), só que /ouvindo passa a dizer que
    // parou, pra testar que o ZapFlow percebe e reconecta sozinho.
    if (p[1] === 'listener_down') { ouvindoCaido.add(b.account); return send(200, { ok: true }); }
    if (p[1] === 'in') {
      const a = inbox.get(b.account) || [];
      a.push({ id: 'in' + ++id, thread: b.thread || 't1', text: b.text || '', from_me: false, ts: Date.now(), author: b.author || 'Cliente Teste' });
      inbox.set(b.account, a); return send(200, { ok: true });
    }
  }
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: 'chave inválida', code: 'bad_key' });
  if (p[0] === 'health') return send(200, { ok: true, accounts: logged.size });
  if (p[0] === 'login') {
    const email = String(b.email || ''), cookie = String(b.cookie || '');
    if (!email && !cookie) return send(400, { error: 'Informe o e-mail com a senha ou o cookie da sessão', code: 'bad_password' });
    if (recusa && !cookie) return send(401, { error: 'Sessão expirada. Entre de novo com a senha ou o cookie.', code: 'bad_password' });
    if (email === 'desafio@fb.com' && !cookie) return send(409, { error: 'O Facebook pediu confirmação de segurança. Use o COOKIE (c_user e xs) no lugar da senha.', code: 'challenge' });
    if (email === 'errado@fb.com' || b.password === 'errada') return send(401, { error: 'E-mail ou senha inválidos.', code: 'bad_password' });
    logged.add(b.name); logins++; ouvindoCaido.delete(b.name); // logar de novo "conserta" o ouvinte, igual no serviço de verdade
    const a = inbox.get(b.name) || []; inbox.set(b.name, a);
    return send(200, { status: 'open', name: 'Atendimento FB', email, cookie: !!cookie });
  }
  if (p[0] === 'logout') { logged.delete(b.name); return send(200, { ok: true }); }
  if (p[0] === 'send') {
    if (!logged.has(b.name)) return send(404, { error: 'A conta do Messenger não está conectada', code: 'not_logged' });
    if (!String(b.text || '').trim() && !b.media_b64) return send(400, { error: 'Mensagem vazia', code: 'error' });
    const m = { id: 'm' + ++id, thread: b.thread, text: b.text, at: Date.now(), media: b.media_b64 ? { mimetype: b.media_mimetype, nome: b.media_nome, bytes: b.media_b64.length } : null }; sent.push(m);
    const a = inbox.get(b.name) || []; a.push({ id: m.id, thread: b.thread, text: b.text, from_me: true, ts: m.at, author: 'Atendimento FB' }); inbox.set(b.name, a);
    return send(200, { id: m.id });
  }
  if (p[0] === 'inbox') {
    const name = u.searchParams.get('name') || '', since = +u.searchParams.get('since') || 0;
    if (!logged.has(name)) return send(404, { error: 'A conta do Messenger não está conectada', code: 'not_logged' });
    return send(200, (inbox.get(name) || []).filter(m => m.ts > since));
  }
  if (p[0] === 'me') {
    const name = u.searchParams.get('name') || '';
    if (!logged.has(name)) return send(404, { error: 'A conta do Messenger não está conectada', code: 'not_logged' });
    return send(200, { name: 'Atendimento FB', id: 'fb-123' });
  }
  if (p[0] === 'ouvindo') {
    const name = u.searchParams.get('name') || '';
    return send(200, { ouvindo: logged.has(name) && !ouvindoCaido.has(name), ultimo_evento: 0, quedas: 0 });
  }
  send(404, { error: 'msn: ' + u.pathname });
}).listen(PORT, () => console.log('mock-msn em :' + PORT));
