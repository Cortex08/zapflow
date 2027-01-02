// Messenger (NÃO OFICIAL): fala com o serviço Python (msn/service.py), que usa a API
// privada do Facebook. Contas, caixa de entrada e mensagem automática (painel do
// Messenger) — AQUI NÃO VAI PRA IA NEM PRO ATENDIMENTO (pedido de 16/12: quem escreve pela
// página deve receber só a mensagem automática configurada no painel, sem cair na fila de
// atendimento/IA como o WhatsApp — por isso este arquivo não chama mais onInbound de ia.js).
import { q, q1, run, getS, numS, pastaUploads } from './db.js';
import { log, emit } from './bus.js';
import { enc } from './util.js';
import { garantirPublico } from './rede.js';
import { currentCompanyId, forEachCompanyAsync } from './tenancy.js';
import fs from 'node:fs';
import path from 'node:path';

// Multi-empresa: ids de instância não são mais únicos globalmente — toda chave de Set/Map
// aqui embaixo usa a empresa atual junto (ver mesma nota em lib/ig.js).
const chave = id => `${currentCompanyId()}:${id}`;

// anexo (foto/áudio/arquivo) é sempre um arquivo nosso em /uploads — manda em base64 pro
// serviço Python, que sobe pro Facebook (igual o ZapFlow já faz com a Evolution/WhatsApp).
const mediaCache = new Map();
function mediaB64(url) {
  if (!url || !url.startsWith('/uploads/')) return null;
  const file = path.join(pastaUploads(), path.basename(url));
  if (!mediaCache.has(file)) { if (mediaCache.size > 8) mediaCache.clear(); try { mediaCache.set(file, fs.readFileSync(file).toString('base64')); } catch { return null; } }
  return mediaCache.get(file);
}

export class MsnError extends Error { constructor(m, status = 0, code = 'error') { super(m); this.status = status; this.code = code; } }

async function msx(method, path, body, timeout = 60000) {
  const base = String(getS('msn_url') || '').replace(/\/+$/, ''); if (!base) throw new MsnError('Serviço do Messenger não configurado', 0, 'unreachable');
  let res;
  try { res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'x-api-key': getS('msn_key') }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new MsnError(`Não foi possível falar com o serviço do Messenger em ${base} (${e.cause?.code || e.name || e.message})`, 0, 'unreachable'); }
  const text = await res.text(); let d; try { d = text ? JSON.parse(text) : {}; } catch { d = { error: text.slice(0, 200) }; }
  if (!res.ok) throw new MsnError(d.error || `Serviço do Messenger respondeu ${res.status}`, res.status, d.code || (res.status === 401 ? 'bad_key' : 'error'));
  return d;
}

/* ---- senha/cookie guardados criptografados (AES-256-GCM, igual o Instagram) ---- */
import crypto from 'node:crypto';
const key = () => crypto.createHash('sha256').update(getS('secret_key')).digest();
export function encryptMsn(p) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); const ct = Buffer.concat([c.update(String(p), 'utf8'), c.final()]); return [iv, c.getAuthTag(), ct].map(b => b.toString('base64')).join('.'); }
export function decryptMsn(s) { try { const [iv, tag, ct] = String(s).split('.').map(x => Buffer.from(x, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString('utf8'); } catch { return ''; } }

const getInst = id => q1('SELECT * FROM instances WHERE id=?', id);
const manual = new Set();     // contas que precisam de ação humana (senha/cookie vencido)
const lastTry = new Map();

export async function loginAccount(inst, { password, cookie } = {}) {
  const pw = password ?? (inst.msn_pass ? decryptMsn(inst.msn_pass) : '');
  const ck = cookie ?? (inst.msn_cookie ? decryptMsn(inst.msn_cookie) : '');
  if (!pw && !ck) throw new MsnError('Informe o e-mail com a senha ou o cookie da sessão', 400, 'bad_password');
  if (inst.msn_proxy) await garantirPublico(inst.msn_proxy.replace(/^socks5h?:/i, 'http:')).catch(e => { throw new MsnError('Proxy: ' + e.message, 400, 'error'); });
  let r;
  try {
    r = await msx('POST', '/login', { name: inst.name, email: inst.msn_email || '', password: pw, cookie: ck, proxy: inst.msn_proxy || '' }, 120000);
  } catch (e) {
    if (e.code === 'bad_password' || e.code === 'challenge') manual.add(chave(inst.id));
    run("UPDATE instances SET status='close', note=? WHERE id=?", e.message.slice(0, 200), inst.id); emit({ type: 'instance' }); throw e;
  }
  if (r.status === 'open') {
    manual.delete(chave(inst.id));
    // msn_since=0 na primeira conexão (nunca conectou antes): tem que virar "agora", não um valor
    // qualquer de época zero, senão o próximo pullInbox() busca TODO o histórico de mensagens da
    // página — e se a mensagem automática estiver ligada, dispara pra cada contato antigo de uma vez
    // (mesmo esquema já usado certo pelo Instagram em ig.js). Bug corrigido em dez/2026.
    run("UPDATE instances SET status='open', phone=COALESCE(NULLIF(phone,''),?), profile_name=COALESCE(NULLIF(?,''),profile_name), note='', fails=0, msn_since=CASE WHEN msn_since=0 THEN ? ELSE msn_since END WHERE id=?",
      inst.msn_email || '', r.name || '', Date.now(), inst.id);
    log('info', 'conexão', `Messenger ${inst.msn_email || inst.label} conectado`);
  } else { manual.add(chave(inst.id)); run("UPDATE instances SET status='connecting', note=? WHERE id=?", String(r.message || '').slice(0, 200), inst.id); }
  emit({ type: 'instance' }); return r;
}

/** Chama o serviço; se a sessão caiu, entra de novo com o que está guardado e repete uma vez. */
export async function acc(inst, method, path, body, timeout) {
  try { return await msx(method, path, body, timeout); }
  catch (e) {
    if (e.code !== 'not_logged') throw e;
    const r = await loginAccount(getInst(inst.id));
    if (r.status !== 'open') throw new MsnError('A conta do Messenger precisa de novo login (senha ou cookie)', 0, 'needs_verify');
    return msx(method, path, body, timeout);
  }
}
export const sendMessage = (inst, thread, text, anexo) => {
  const b64 = anexo ? mediaB64(anexo.url) : null;
  return acc(inst, 'POST', '/send', { name: inst.name, thread, text, media_b64: b64 || undefined, media_mimetype: b64 ? anexo.mimetype : undefined, media_nome: b64 ? anexo.nome : undefined }, 90000);
};
export const logoutAccount = async inst => { try { await msx('POST', '/logout', { name: inst.name }); } catch {} };
export const meOf = inst => acc(inst, 'GET', `/me?name=${enc(inst.name)}`, undefined, 30000);
export const isConnErr = e => e instanceof MsnError && ['unreachable', 'needs_verify', 'not_logged', 'bad_password', 'bad_key', 'challenge'].includes(e.code);

/* ---- mensagem automática (painel do Messenger) ----
   Configurada em Settings: msn_auto_on ('1'/''), msn_auto_msg (texto) e msn_auto_horas
   (depois de quanto tempo pode mandar de novo pra mesma pessoa — evita ficar repetindo a
   cada mensagem nova de quem já recebeu). */
async function talvezResponderAuto(inst, thread, nome) {
  if (getS('msn_auto_on') !== '1') return;
  const msg = String(getS('msn_auto_msg') || '').trim(); if (!msg) return;
  const horas = Math.max(0, numS('msn_auto_horas', 12)); // numS (não +valor||12): "0 horas" (responder sempre) não pode virar 12 por engano
  const r = q1('SELECT last_ts FROM msn_auto_sent WHERE instance_id=? AND phone=?', inst.id, thread);
  if (r && Date.now() - r.last_ts < horas * 3600e3) return;
  try {
    const ext = await sendMessage(inst, thread, msg);
    run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,?)',
      inst.id, thread, '', 'out', msg, (ext && ext.id) ? 'msn:' + ext.id : null, Date.now(), 'mensagem automática');
    run('INSERT INTO msn_auto_sent(instance_id,phone,last_ts) VALUES(?,?,?) ON CONFLICT(instance_id,phone) DO UPDATE SET last_ts=excluded.last_ts', inst.id, thread, Date.now());
    emit({ type: 'inbox' });
    log('info', 'messenger', `Mensagem automática enviada para ${nome || thread}`);
  } catch (e) { log('warn', 'messenger', `Não consegui mandar a mensagem automática para ${nome || thread}: ${e.message}`); }
}

/* ---- caixa de entrada ---- */
async function pullInbox(inst) {
  const msgs = await acc(inst, 'GET', `/inbox?name=${enc(inst.name)}&since=${inst.msn_since || 0}`, undefined, 120000);
  let max = inst.msn_since || 0;
  for (const m of msgs) {
    max = Math.max(max, m.ts || 0);
    const nome = m.author || '';
    try { run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,?)', inst.id, m.thread, nome, m.from_me ? 'out' : 'in', m.text, 'msn:' + m.id, m.ts || Date.now(), m.from_me ? 1 : 0); }
    catch { continue; }
    if (m.from_me) continue;
    emit({ type: 'inbox' });
    log('info', 'inbox', `Mensagem de ${nome || m.thread} via Messenger`);
    await talvezResponderAuto(inst, m.thread, nome);
  }
  if (max !== inst.msn_since) run('UPDATE instances SET msn_since=? WHERE id=?', max, inst.id);
}

/* ---- o ouvinte do serviço Python caiu sem avisar (queda de rede, o Facebook fechando a
   conexão) e ninguém reconectou: a conta continua "aberta" aqui, só que nenhuma mensagem
   nova chega mais — foi exatamente isso que fez uma mensagem sumir sem aparecer no painel.
   O serviço agora tenta reconectar sozinho (com pausa crescente), mas por garantia o
   ZapFlow também confere de tempos em tempos e força um login novo se perceber que o
   ouvinte está mesmo parado, sem precisar que alguém mexa na conta manualmente. */
const OUVINTE_CHECK_MS = +process.env.MSN_OUVINTE_CHECK_MS || 3 * 60e3; // 3min; menor só em teste
const lastCheckOuvinte = new Map();
async function garantirOuvinte(inst) {
  const ultima = lastCheckOuvinte.get(chave(inst.id)) || 0;
  if (Date.now() - ultima < OUVINTE_CHECK_MS) return; // dá tempo do próprio serviço se recuperar sozinho antes de forçar
  lastCheckOuvinte.set(chave(inst.id), Date.now());
  try {
    const st = await acc(inst, 'GET', `/ouvindo?name=${enc(inst.name)}`, undefined, 15000);
    if (!st.ouvindo) {
      log('warn', 'messenger', `O ouvinte de mensagens do Messenger caiu para ${inst.msn_email || inst.label} — reconectando sozinho.`);
      await loginAccount(inst).catch(() => {});
    }
  } catch {} // se nem der pra perguntar, deixa pro próximo ciclo normal de pullInbox tentar e tratar o erro
}

/* ---- ciclo (todas as empresas, uma de cada vez) ---- */
let busy = false;
async function pollMsnEmpresa() {
  for (const inst of q("SELECT * FROM instances WHERE channel='messenger' AND enabled=1")) {
    try {
      if (inst.status !== 'open') {
        if (!manual.has(chave(inst.id)) && (inst.msn_pass || inst.msn_cookie) && Date.now() - (lastTry.get(chave(inst.id)) || 0) > 15 * 60e3) {
          lastTry.set(chave(inst.id), Date.now()); await loginAccount(inst).catch(() => {});
        }
        continue;
      }
      await garantirOuvinte(inst);
      await pullInbox(inst);
    } catch (e) {
      if (isConnErr(e)) { manual.add(chave(inst.id)); run("UPDATE instances SET status='close', note=? WHERE id=?", e.message.slice(0, 200), inst.id); emit({ type: 'instance' }); }
      else log('warn', 'messenger', `${inst.msn_email || inst.label}: ${e.message}`);
    }
  }
}
export async function pollMsn() {
  if (busy) return; busy = true;
  try { await forEachCompanyAsync(pollMsnEmpresa); } finally { busy = false; }
}
const POLL_MS = +process.env.MSN_POLL_MS || 25000;
export const startMsn = () => { setTimeout(() => pollMsn().catch(() => {}), 8000); setInterval(() => pollMsn().catch(() => {}), POLL_MS); };
export const clearManual = id => manual.delete(chave(id));
