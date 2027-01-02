// Instagram (NÃO OFICIAL): fala com o serviço Python (ig/service.py), que usa a API privada do app.
// Contas, DM em massa (pelo worker), caixa de entrada e automações (comentário → DM, curtida → DM).
import crypto from 'node:crypto';
import { q, q1, run, tx, getS } from './db.js';
import { log, emit } from './bus.js';
import { enc, greeting, sleep, rand } from './util.js';
import { garantirPublico } from './rede.js';
import { currentCompanyId, forEachCompanyAsync } from './tenancy.js';

// Multi-empresa: ids de instância/job não são mais únicos globalmente — toda chave de Set/Map
// aqui embaixo usa a empresa atual junto, senão a conta #3 da empresa A compartilharia estado
// (login pendente, job de seguidores, etc.) com a conta #3 da empresa B.
const chave = id => `${currentCompanyId()}:${id}`;

export class IgError extends Error { constructor(m, status = 0, code = 'error') { super(m); this.status = status; this.code = code; } }

async function igx(method, path, body, timeout = 60000) {
  const base = String(getS('ig_url') || '').replace(/\/+$/, ''); if (!base) throw new IgError('Serviço do Instagram não configurado', 0, 'unreachable');
  let res;
  try { res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'x-api-key': getS('ig_key') }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new IgError(`Não foi possível falar com o serviço do Instagram em ${base} (${e.cause?.code || e.name || e.message})`, 0, 'unreachable'); }
  const text = await res.text(); let d; try { d = text ? JSON.parse(text) : {}; } catch { d = { error: text.slice(0, 200) }; }
  if (!res.ok) throw new IgError(d.error || `Serviço do Instagram respondeu ${res.status}`, res.status, d.code || (res.status === 401 ? 'bad_key' : 'error'));
  return d;
}

/* ---- senha guardada criptografada (AES-256-GCM) ---- */
const key = () => crypto.createHash('sha256').update(getS('secret_key')).digest();
export function encryptPass(p) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); const ct = Buffer.concat([c.update(String(p), 'utf8'), c.final()]); return [iv, c.getAuthTag(), ct].map(b => b.toString('base64')).join('.'); }
export function decryptPass(s) { try { const [iv, tag, ct] = String(s).split('.').map(x => Buffer.from(x, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString('utf8'); } catch { return ''; } }

const getInst = id => q1('SELECT * FROM instances WHERE id=?', id);
const manual = new Set();   // contas que precisam de ação humana (senha errada, 2FA, verificação)
const lastTry = new Map();

export async function loginAccount(inst, { password, code } = {}) {
  const pw = password ?? decryptPass(inst.ig_pass); if (!pw) throw new IgError('Senha não cadastrada. Informe a senha da conta.', 400, 'bad_password');
  if (inst.ig_proxy) await garantirPublico(inst.ig_proxy.replace(/^socks5h?:/i, 'http:')).catch(e => { throw new IgError('Proxy: ' + e.message, 400, 'error'); });
  let r;
  try { r = await igx('POST', '/login', { name: inst.name, username: inst.ig_user, password: pw, proxy: inst.ig_proxy || '', code: code || '' }, 120000); }
  catch (e) {
    if (e.code === 'bad_password') manual.add(chave(inst.id));
    run("UPDATE instances SET status='close', note=? WHERE id=?", e.message.slice(0, 200), inst.id); emit({ type: 'instance' }); throw e;
  }
  if (r.status === 'open') {
    manual.delete(chave(inst.id));
    run("UPDATE instances SET status='open', phone=?, profile_name=COALESCE(NULLIF(?,''),profile_name), note='', fails=0, ig_since=CASE WHEN ig_since=0 THEN ? ELSE ig_since END WHERE id=?", inst.ig_user, r.full_name || '', Date.now(), inst.id);
    log('info', 'conexão', `Instagram @${inst.ig_user} conectado`);
  } else { manual.add(chave(inst.id)); run("UPDATE instances SET status='connecting', note=? WHERE id=?", String(r.message || '').slice(0, 200), inst.id); }
  emit({ type: 'instance' }); return r;
}

/** Chama o serviço; se a sessão caiu, entra de novo com a senha guardada e repete uma vez. */
export async function acc(inst, method, path, body, timeout) {
  const p = `/accounts/${enc(inst.name)}${path}`;
  try { return await igx(method, p, body, timeout); }
  catch (e) {
    if (e.code !== 'not_logged') throw e;
    const r = await loginAccount(getInst(inst.id));
    if (r.status !== 'open') throw new IgError('A conta precisa de verificação no Instagram', 0, 'needs_verify');
    return igx(method, p, body, timeout);
  }
}
export const sendDM = (inst, user, text) => acc(inst, 'POST', '/dm', { user, text }, 90000);
export const logoutAccount = async inst => { try { await acc(inst, 'POST', '/logout', {}); } catch {} };
export const listMedia = (inst, n = 12) => acc(inst, 'GET', `/media?amount=${n}`);
export const resolveUrl = (inst, url) => acc(inst, 'GET', `/resolve?url=${enc(url)}`);
export const isConnErr = e => e instanceof IgError && ['unreachable', 'needs_verify', 'not_logged', 'bad_password', 'bad_key'].includes(e.code);
export const isLimitErr = e => e instanceof IgError && ['rate_limited', 'blocked'].includes(e.code);

/* ---- texto ---- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const matches = (kw, text) => { const ks = String(kw || '').split(',').map(norm).filter(Boolean); if (!ks.length) return true; const t = ' ' + norm(text) + ' '; return ks.some(k => t.includes(' ' + k + ' ') || t.includes(k)); };
export const handleOf = s => { const m = String(s || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:instagram\.com\/)?@?([a-z0-9._]{1,30})\/?(?:\?.*)?$/i); return m ? m[1].toLowerCase() : null; };
/** Em uma linha "Nome;@usuario" escolhe qual pedaço é o perfil: prefere @ ou link, depois o último que parece usuário. */
export function pickHandle(parts) {
  const ok = parts.map((x, i) => ({ x, i })).filter(t => handleOf(t.x) && !/\s/.test(t.x));
  return ok.find(t => /^@|instagram\.com/i.test(t.x)) || ok[ok.length - 1] || null;
}

/* ---- caixa de entrada ---- */
async function pullInbox(inst) {
  const msgs = await acc(inst, 'GET', `/inbox?since=${inst.ig_since || 0}`, undefined, 120000); let max = inst.ig_since || 0;
  const kws = getS('optout_keywords').split(',').map(norm).filter(Boolean);
  for (const m of msgs) {
    max = Math.max(max, m.ts); const name = m.username ? '@' + m.username : m.full_name || '';
    try { run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,?)', inst.id, m.user_id, name, m.from_me ? 'out' : 'in', m.text, 'ig:' + m.id, m.ts, m.from_me ? 1 : 0); } catch { continue; }
    if (m.from_me) continue;
    emit({ type: 'inbox' });
    if (kws.includes(norm(m.text))) {
      const u = (m.username || '').toLowerCase();
      const r = run("UPDATE contacts SET opted_out=1 WHERE lower(phone)=? AND list_id IN (SELECT id FROM lists WHERE channel='instagram')", u);
      run("UPDATE messages SET status='skipped', error='Contato pediu para sair' WHERE status='pending' AND (phone=? OR lower(handle)=?)", m.user_id, u);
      run("INSERT OR IGNORE INTO ig_seen(automation_id,user_id,ts) SELECT id,?,? FROM ig_automations", m.user_id, Date.now());
      log('info', 'descadastro', `@${m.username || m.user_id} pediu para sair (${r.changes} contato(s) marcados)`);
      const reply = getS('optout_reply').trim(); if (reply) { try { await sendDM(getInst(inst.id), m.user_id, reply); } catch {} }
      emit({ type: 'campaign' });
    } else log('info', 'inbox', `Resposta de ${name || m.user_id} via @${inst.ig_user}`);
  }
  if (max !== inst.ig_since) run('UPDATE instances SET ig_since=? WHERE id=?', max, inst.id);
}

/* ---- automações ---- */
const AUTO_MS = +process.env.IG_AUTO_MS || 100000, POLL_MS = +process.env.IG_POLL_MS || 40000;
const AUTO_CAMPAIGN = (a, inst, o) => run(`INSERT INTO campaigns(name,message,list_id,instance_ids,delay_min,delay_max,batch_size,batch_pause,window_start,window_end,validate_numbers,status,created_at,started_at,channel,kind)
  VALUES(?,?,NULL,?,?,?,?,?,?,?,0,?,?,?,'instagram','auto')`, `Automação: ${a}`, o.message, JSON.stringify([inst]), o.delay_min, o.delay_max, 8, 600, o.window_start, o.window_end, o.active ? 'running' : 'paused', Date.now(), Date.now()).id;
export function createAutomation(inst, o) {
  const cid = AUTO_CAMPAIGN(o.name, inst.id, o);
  const r = run(`INSERT INTO ig_automations(instance_id,type,name,media_pk,media_label,keyword,message,active,since_ts,campaign_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    inst.id, o.type, o.name, o.media_pk || null, o.media_label || '', o.keyword || '', o.message, o.active ? 1 : 0, Date.now(), cid, Date.now());
  return r.id;
}
function enqueue(a, user, ctxText) {
  const uid = String(user.user_id); if (!uid) return false;
  if (run('INSERT OR IGNORE INTO ig_seen(automation_id,user_id,ts) VALUES(?,?,?)', a.id, uid, Date.now()).changes === 0) return false;
  if (user.username && q1("SELECT 1 x FROM contacts WHERE lower(phone)=? AND opted_out=1 AND list_id IN (SELECT id FROM lists WHERE channel='instagram') LIMIT 1", user.username.toLowerCase())) return false;
  if (q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status='pending'", a.campaign_id).n >= 500) return false;
  run("INSERT INTO messages(campaign_id,phone,handle,name,status,text) VALUES(?,?,?,?,'pending',?)", a.campaign_id, uid, user.username || '', user.full_name || '', ctxText ? String(ctxText).slice(0, 200) : null);
  run('UPDATE ig_automations SET triggered=triggered+1 WHERE id=?', a.id);
  log('info', 'automação', `${a.type === 'comment' ? 'Comentário' : 'Curtida'} de @${user.username || uid} entrou na fila de “${a.name}”`); emit({ type: 'campaign' });
  return true;
}
async function runAutomations(inst) {
  for (const a of q('SELECT * FROM ig_automations WHERE instance_id=? AND active=1', inst.id)) {
    if (Date.now() - (a.last_run || 0) < AUTO_MS) continue;
    run('UPDATE ig_automations SET last_run=? WHERE id=?', Date.now(), a.id);
    const medias = a.media_pk ? [{ pk: a.media_pk }] : await listMedia(inst, 5);
    for (const md of medias) {
      if (a.type === 'comment') {
        for (const c of await acc(inst, 'GET', `/comments?media=${enc(md.pk)}&amount=60`)) {
          if (c.ts < a.since_ts || String(c.username).toLowerCase() === String(inst.ig_user).toLowerCase() || !matches(a.keyword, c.text)) continue;
          enqueue(a, { user_id: c.user_id, username: c.username }, c.text);
        }
      } else {
        const likers = await acc(inst, 'GET', `/likers?media=${enc(md.pk)}`, undefined, 90000);
        const first = run('INSERT OR IGNORE INTO ig_media_seen(automation_id,media_pk) VALUES(?,?)', a.id, md.pk).changes > 0;
        for (const u of likers) {
          if (String(u.username).toLowerCase() === String(inst.ig_user).toLowerCase()) continue;
          if (first) run('INSERT OR IGNORE INTO ig_seen(automation_id,user_id,ts) VALUES(?,?,?)', a.id, String(u.user_id), Date.now()); // quem já tinha curtido antes não recebe
          else enqueue(a, u);
        }
      }
    }
  }
}

/* ---- ciclo geral (todas as empresas, uma de cada vez) ---- */
let busy = false;
async function pollIgEmpresa() {
  for (const inst of q("SELECT * FROM instances WHERE channel='instagram' AND enabled=1")) {
    try {
      if (inst.status !== 'open') {
        if (inst.ig_pass && !manual.has(chave(inst.id)) && Date.now() - (lastTry.get(chave(inst.id)) || 0) > 10 * 60e3) { lastTry.set(chave(inst.id), Date.now()); await loginAccount(inst).catch(() => {}); }
        continue;
      }
      // conta pausada por rate-limit/bloqueio (next_at no futuro): não bater de novo no Instagram
      // antes da pausa acabar, senão o "pausado por 30 minutos" do catch abaixo não vale nada na
      // prática, porque esse loop roda a cada POLL_MS (~40s) (bug corrigido em dez/2026)
      if (inst.next_at > Date.now()) continue;
      await pullInbox(inst); await runAutomations(getInst(inst.id));
    } catch (e) {
      if (isLimitErr(e)) { run('UPDATE instances SET next_at=? WHERE id=?', Date.now() + 30 * 60e3, inst.id); log('warn', 'instagram', `@${inst.ig_user}: ${e.message} Pausado por 30 minutos.`); }
      else log('warn', 'instagram', `@${inst.ig_user}: ${e.message}`);
    }
  }
}
export async function pollIg() {
  if (busy) return; busy = true;
  try { await forEachCompanyAsync(pollIgEmpresa); } finally { busy = false; }
}

/* ---- importar seguidores da própria conta para uma lista ---- */
export const igMe = inst => acc(inst, 'GET', '/me');
const PAGE_MS = process.env.IG_PAGE_MS != null ? +process.env.IG_PAGE_MS : null;   // pausa entre páginas (ms); só os testes mudam
const jobsRunning = new Set(), jobsCancel = new Set();
const jobOf = id => q1('SELECT * FROM ig_jobs WHERE id=?', id);
export function startFollowJob(inst, { limit = 0, listId, skipSent = true }) {
  if (q1("SELECT id FROM ig_jobs WHERE instance_id=? AND status IN ('running','waiting')", inst.id)) throw new IgError('Já existe uma importação de seguidores em andamento nesta conta', 409, 'busy');
  const r = run('INSERT INTO ig_jobs(instance_id,list_id,limit_n,skip_sent,status,created_at) VALUES(?,?,?,?,?,?)', inst.id, listId, Math.max(0, Math.floor(+limit || 0)), skipSent ? 1 : 0, 'running', Date.now());
  log('info', 'instagram', `Importando seguidores de @${inst.ig_user} (${+limit ? 'até ' + limit : 'todos'})`); runFollowJob(r.id); return jobOf(r.id);
}
export const cancelFollowJob = id => { jobsCancel.add(chave(+id)); const j = jobOf(id); if (j && !jobsRunning.has(chave(+id)) && ['running', 'waiting', 'error'].includes(j.status)) finishJob(id, 'cancelled', 'Interrompida'); };
export function resumeFollowJob(id) { const j = jobOf(id); if (!j || !['error', 'cancelled'].includes(j.status) || jobsRunning.has(chave(+id))) return j; jobsCancel.delete(chave(+id)); run("UPDATE ig_jobs SET status='running', note='', finished_at=NULL WHERE id=?", id); runFollowJob(+id); return jobOf(id); }
function finishJob(id, status, note = '') { run('UPDATE ig_jobs SET status=?, note=?, finished_at=? WHERE id=?', status, note, Date.now(), id); jobsCancel.delete(chave(id)); emit({ type: 'campaign' }); const j = jobOf(id); if (j) log(status === 'error' ? 'error' : 'info', 'instagram', `Seguidores: ${status === 'done' ? 'concluído' : status === 'cancelled' ? 'interrompido' : 'erro'} — ${j.added} novos na lista, ${j.skipped} ignorados${note ? ' (' + note + ')' : ''}`); }
async function runFollowJob(id) {
  const k = chave(id);
  if (jobsRunning.has(k)) return; jobsRunning.add(k);
  try {
    let j = jobOf(id); const inst = getInst(j.instance_id); let retries = 0;
    for (;;) {
      if (jobsCancel.has(k)) return finishJob(id, 'cancelled', 'Interrompida');
      j = jobOf(id); if (!j) return;
      if (j.limit_n && j.found >= j.limit_n) return finishJob(id, 'done');
      const batch = j.limit_n ? Math.min(200, j.limit_n - j.found) : 200;
      let r;
      try { r = await acc(getInst(j.instance_id), 'GET', `/followers?amount=${batch}&cursor=${enc(j.cursor || '')}`, undefined, 240000); retries = 0; }
      catch (e) {
        if (isLimitErr(e) && retries < 3) { retries++; run("UPDATE ig_jobs SET status='waiting', note=? WHERE id=?", `O Instagram pediu para esperar. Tentando de novo em 10 minutos (${retries}/3)…`, id); emit({ type: 'campaign' }); log('warn', 'instagram', `Seguidores de @${inst.ig_user}: limite do Instagram, nova tentativa em 10 min`); await sleep(PAGE_MS != null ? Math.max(200, PAGE_MS) : 10 * 60e3); run("UPDATE ig_jobs SET status='running', note='' WHERE id=?", id); continue; }
        return finishJob(id, 'error', e.message);
      }
      let added = 0, skipped = 0, found = 0;
      const sentRows = j.skip_sent ? q("SELECT DISTINCT lower(COALESCE(NULLIF(handle,''),phone)) h FROM messages WHERE instance_id=? AND status IN ('sent','delivered','read')", j.instance_id) : []; const sent = new Set(sentRows.map(x => x.h));
      const optout = new Set(q("SELECT lower(phone) h FROM contacts WHERE opted_out=1 AND list_id IN (SELECT id FROM lists WHERE channel='instagram')").map(x => x.h));
      tx(() => { for (const u of r.users || []) {
        found++; const h = String(u.username || '').toLowerCase(); if (!h) { skipped++; continue; }
        if (sent.has(h) || optout.has(h) || h === String(inst.ig_user).toLowerCase()) { skipped++; continue; }
        const x = run('INSERT OR IGNORE INTO contacts(list_id,name,phone,vars,created_at) VALUES(?,?,?,?,?)', j.list_id, String(u.full_name || '').slice(0, 80), h, '{}', Date.now()); x.changes ? added++ : skipped++;
      } });
      run('UPDATE ig_jobs SET found=found+?, added=added+?, skipped=skipped+?, cursor=? WHERE id=?', found, added, skipped, r.next || '', id); emit({ type: 'campaign' });
      if (!r.next || !(r.users || []).length) return finishJob(id, 'done');
      await sleep(PAGE_MS != null ? PAGE_MS : rand(4000, 9000));
    }
  } catch (e) { finishJob(id, 'error', e.message); }
  finally { jobsRunning.delete(k); }
}
/** Retoma, ao ligar o servidor, as importações que estavam rodando — de cada empresa. */
function resumeFollowJobsEmpresa() { for (const j of q("SELECT id FROM ig_jobs WHERE status IN ('running','waiting')")) { jobsCancel.delete(chave(j.id)); run("UPDATE ig_jobs SET status='running' WHERE id=?", j.id); runFollowJob(j.id); } }
export const resumeFollowJobs = () => forEachCompanyAsync(resumeFollowJobsEmpresa);

export const startIg = () => { resumeFollowJobs(); setTimeout(() => pollIg().catch(() => {}), Math.min(5000, POLL_MS)); setInterval(() => pollIg().catch(() => {}), POLL_MS); };
export const clearManual = id => manual.delete(chave(id));
export { greeting };
