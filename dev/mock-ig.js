// Serviço Instagram SIMULADO (mesma API do ig/service.py), só para testar o ZapFlow sem conta real. Uso: node dev/mock-ig.js
// Controle: POST /mock/dm-in {account,username,text} | /mock/comment {media,username,text} | /mock/like {media,username} | /mock/sent | /mock/restart
import http from 'node:http';
const PORT = +process.env.MOCK_IG_PORT || 8090, KEY = process.env.MOCK_IG_KEY || 'ig-key';
const logged = new Set(), inbox = new Map(), sent = [], comments = [], likes = [];
const pkOf = u => /^\d+$/.test(u) ? u : String(1000 + [...u].reduce((a, c) => a + c.charCodeAt(0), 0));
const MEDIA = [{ pk: '9001', code: 'AAA', caption: 'Lançamento da coleção', like_count: 0, comment_count: 0, taken_at: Date.now() - 864e5 }, { pk: '9002', code: 'BBB', caption: 'Promo de outubro', like_count: 0, comment_count: 0, taken_at: Date.now() - 2 * 864e5 }, { pk: '9003', code: 'CCC', caption: 'Bastidores', like_count: 0, comment_count: 0, taken_at: Date.now() - 3 * 864e5 }];
let id = 0, FOLLOWERS = 230;
const fol = n => Array.from({ length: n }, (_, k) => ({ pk: String(5000 + k), username: 'seg' + String(k + 1).padStart(4, '0'), full_name: k % 3 ? 'Seguidor ' + (k + 1) : '', is_private: k % 5 === 0 }));
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname.split('/').filter(Boolean), send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  let b = {}; try { const c = []; for await (const x of req) c.push(x); b = JSON.parse(Buffer.concat(c).toString() || '{}'); } catch {}
  if (p[0] === 'mock') {
    if (p[1] === 'sent') return send(200, sent);
    if (p[1] === 'followers') { FOLLOWERS = +b.count; return send(200, { ok: true }); }
    if (p[1] === 'restart') { logged.clear(); return send(200, { ok: true }); }
    if (p[1] === 'dm-in') { const a = inbox.get(b.account) || []; a.push({ id: 'in' + ++id, thread_id: 't' + pkOf(b.username), user_id: pkOf(b.username), username: b.username, full_name: b.full_name || '', text: b.text, ts: Date.now(), from_me: false }); inbox.set(b.account, a); return send(200, { ok: true }); }
    if (p[1] === 'comment') { comments.push({ id: 'c' + ++id, media: b.media, user_id: pkOf(b.username), username: b.username, text: b.text, ts: Date.now() }); return send(200, { ok: true }); }
    if (p[1] === 'like') { likes.push({ media: b.media, user_id: pkOf(b.username), username: b.username, full_name: '' }); return send(200, { ok: true }); }
  }
  if (req.headers['x-api-key'] !== KEY) return send(401, { error: 'chave inválida' });
  if (p[0] === 'health') return send(200, { ok: true, accounts: logged.size });
  if (p[0] === 'login') {
    if (b.username === 'badpass' || b.password === 'errada') return send(401, { error: 'Usuário ou senha incorretos', code: 'bad_password' });
    if (b.username === 'user2fa' && b.code !== '123456') return send(200, { status: '2fa', message: 'Digite o código do app autenticador' });
    logged.add(b.name); return send(200, { status: 'open', user_id: pkOf(b.username), username: b.username, full_name: 'Conta ' + b.username });
  }
  if (p[0] === 'accounts') {
    const name = p[1], act = p[2]; if (!logged.has(name)) return send(404, { error: 'Conta não está logada no serviço', code: 'not_logged' });
    if (act === 'dm') {
      if (b.user === 'limited') return send(429, { error: 'Instagram pediu para aguardar (limite). Tente em alguns minutos.', code: 'rate_limited' });
      if (b.user === 'ghost') return send(502, { error: 'UserNotFound: usuário não encontrado', code: 'ig_error' });
      const m = { id: 'm' + ++id, account: name, user: b.user, user_id: pkOf(b.user), text: b.text, at: Date.now() }; sent.push(m);
      const a = inbox.get(name) || []; a.push({ id: m.id, thread_id: 't' + m.user_id, user_id: m.user_id, username: /^\d+$/.test(b.user) ? 'u' + b.user : b.user, full_name: '', text: b.text, ts: Date.now(), from_me: true }); inbox.set(name, a);
      return send(200, { id: m.id, thread_id: 't' + m.user_id, user_id: m.user_id });
    }
    if (act === 'inbox') return send(200, (inbox.get(name) || []).filter(m => m.ts > +u.searchParams.get('since')));
    if (act === 'me') return send(200, { username: name, followers: FOLLOWERS, following: 80, media: 12 });
    if (act === 'followers') { const all = fol(FOLLOWERS), cur = +u.searchParams.get('cursor') || 0, n = Math.min(200, +u.searchParams.get('amount') || 100); const users = all.slice(cur, cur + n); return send(200, { users, next: cur + n < all.length ? String(cur + n) : '' }); }
    if (act === 'media') return send(200, MEDIA);
    if (act === 'comments') return send(200, comments.filter(c => c.media === u.searchParams.get('media')));
    if (act === 'likers') return send(200, likes.filter(l => l.media === u.searchParams.get('media')));
    if (act === 'resolve') { const m = /\/p\/(\w+)/.exec(u.searchParams.get('url') || ''); const md = MEDIA.find(x => x.code === m?.[1]); return md ? send(200, { pk: md.pk }) : send(502, { error: 'Link inválido', code: 'ig_error' }); }
    if (act === 'logout') { logged.delete(name); return send(200, { ok: true }); }
  }
  send(404, { error: 'rota não encontrada' });
}).listen(PORT, () => console.log('mock-ig em :' + PORT));
