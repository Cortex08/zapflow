// ZapFlow — servidor (Node 22+, sem dependências). Painel + API + webhook da Evolution.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dns from 'node:dns';
import { q, q1, run, tx, getS, setS, numS, allS, checkPass, hashPass, signToken, verifyToken, initCompanyDatabase, pastaUploads, pastaAvatares, pastaMidia, arquivoDa, arquivoDaMidia, ehInfra, donaDoServidor, DATA_DIR } from './lib/db.js';
import { garantirPublico } from './lib/rede.js';
import { conferirEmpresas, conferirRestauracao, empresasComConexao } from './lib/integridade.js';
import { withCompany, currentCompanyId, getCompanyBySlug, getCompanyById, listCompanies, createCompany, registerInstanceOwner, unregisterInstanceOwner, instanceIndexOf, renameCompanySlug, DEFAULT_SLUG, DEFAULT_COMPANY_ID, forEachCompany, forEachCompanyAsync } from './lib/tenancy.js';
import { addClient, emit, log, logOnce } from './lib/bus.js';
import { evo, EvoError } from './lib/evo.js';
import { sleep, rand, enc, today, tzOffsetMs, normalizePhone, parseContacts } from './lib/util.js';
import { getInst, setWebhook, remoteState, refreshInstance, applyState, instView, allInstances, sendText, sendMedia, webhookUrl, vigiarSessao, avatarUrl } from './lib/instances.js';
import { handleWebhook } from './lib/webhook.js';
import { buscarHistorico, iniciarCompletarTudo, statusCompletarTudo } from './lib/historico.js';
import { importar as importarHistoricoArquivo } from './lib/importar_historico.js';
import * as presenca from './lib/presenca.js';
import { startWorker, materialize } from './lib/worker.js';
import { loginAccount, logoutAccount, sendDM, listMedia, resolveUrl, encryptPass, createAutomation, igMe, startFollowJob, cancelFollowJob, resumeFollowJob, startIg, clearManual, handleOf, pickHandle, IgError } from './lib/ig.js';
import { loginAccount as msnLogin, logoutAccount as msnLogout, meOf as msnMe, sendMessage as msnSend, encryptMsn, startMsn, clearManual as clearManualMsn, MsnError } from './lib/msn.js';
import { setupInfo, setupFile } from './lib/setup.js';
import * as ia from './lib/ia.js';
import * as at from './lib/atendimento.js';
import * as estudo from './lib/estudo.js';
import { testarWhisper, transcreverBuffer } from './lib/audio.js';
import { resultados } from './lib/resultados.js';
import { grupoConfig, testarGrupo, previa, MODELO_PADRAO, VARIAVEIS, exemplo } from './lib/grupo_visitas.js';
import { clienteConfig, confirmacaoVisita, MODELO_CLIENTE, VARIAVEIS_CLIENTE, textoPosVisita, MODELO_POSVISITA } from './lib/visita_cliente.js';
import { listarBackups, fazerBackup, arquivoBackup, agendarRestauracao, iniciarBackup, backupDirAtual } from './lib/backup.js';
import { statusRemoto } from './lib/remoto.js';
import { saudeTodos, avaliar, iniciarSaude, verificar as verificarSaude } from './lib/saude.js';
import { espacoDisco, vigiarDisco, iniciarDisco } from './lib/disco.js';
import { documentoLocacao, infoDocumentoLocacao, salvarDocumentoLocacao, limparDocumentoLocacao, PADRAO_LOCACAO } from './lib/locacao.js';
import { startJob, cancelJob, importLeads, testKey, recoverJobs, MapsError } from './lib/maps.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dir, 'public');
const PORT = +process.env.PORT || 3000;
const VERSION = '1.0.0';
// Domínio fixo do SaaS (meuzapflow.tech): o apex e "www" são a VITRINE PÚBLICA (landing +
// cadastro de empresa nova) — nunca o painel de nenhuma empresa, nem mesmo da "default"
// (bug corrigido em dez/2026: até então o apex abria direto no painel dela, então qualquer
// visitante da vitrine via a tela de login de verdade, com os usuários de verdade, só de
// clicar em "Entrar"). Cada empresa — "default" incluída, que ganhou um endereço de verdade
// na migração de lib/tenancy.js — só abre no PRÓPRIO subdomínio (<slug>.meuzapflow.tech).
const PANEL_DOMAIN = (process.env.PANEL_DOMAIN || 'meuzapflow.tech').toLowerCase();
const isApexPublico = hostHeader => { const h = String(hostHeader || '').split(':')[0].toLowerCase(); return h === PANEL_DOMAIN || h === 'www.' + PANEL_DOMAIN; };
function resolveTenant(hostHeader) {
  const host = String(hostHeader || '').split(':')[0].toLowerCase();
  if (isApexPublico(host)) return { ...getCompanyById(DEFAULT_COMPANY_ID), __apexPublico: true }; // só pra ter ALGUM contexto de empresa (ex.: POST /api/empresas) — nunca abre o painel dela
  if (!host || !host.endsWith('.' + PANEL_DOMAIN)) return getCompanyById(DEFAULT_COMPANY_ID); // acesso direto (sem Host de verdade — ex.: localhost em teste/dev): segue sendo o painel normal
  const slug = host.slice(0, -(('.' + PANEL_DOMAIN).length));
  return getCompanyBySlug(slug) || null; // subdomínio desconhecido: null (404), nunca cai no default — isolamento também vale pra "empresa não existe"
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };
const need = (v, m) => { if (!v) bad(m, 404); return v; };

/* ---------- roteador mínimo ---------- */
const routes = [];
const add = (method, p, h, o = {}) => { const keys = []; const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$'); routes.push({ method, re, keys, h, ...o }); };
const GET = (p, h, o) => add('GET', p, h, o), POST = (p, h, o) => add('POST', p, h, o), PUT = (p, h, o) => add('PUT', p, h, o), PATCH = (p, h, o) => add('PATCH', p, h, o), DEL = (p, h, o) => add('DELETE', p, h, o);

async function readBody(req, limit = 2e6) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) bad('Conteúdo grande demais', 413); chunks.push(c); }
  return Buffer.concat(chunks);
}
const json = (res, status, data) => { const b = JSON.stringify(data); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b); };

/* ---------- login com limite de tentativas ---------- */
const tries = new Map();
const throttled = ip => { const t = tries.get(ip); return t && t.n >= 10 && Date.now() - t.at < 15 * 60e3; };
const failTry = ip => { const t = tries.get(ip); tries.set(ip, { n: (t && Date.now() - t.at < 15 * 60e3 ? t.n : 0) + 1, at: Date.now() }); };

POST('/api/login', async ({ body, ip, remoto }) => {
  if (throttled(ip)) bad('Muitas tentativas. Aguarde 15 minutos.', 429);
  const u = q1('SELECT * FROM users WHERE username=?', String(body.username || '').trim().toLowerCase()) || q1('SELECT * FROM users WHERE username=?', String(body.username || '').trim());
  const pass = String(body.password || '');
  if (!u || !checkPass(pass, u.pass)) { failTry(ip); bad('Usuário ou senha incorretos', 401); }
  if (!u.ativo) bad('Este usuário foi desativado. Fale com o administrador.', 403);
  if (remoto && (pass.length < 8 || pass === 'admin123')) bad('Por segurança, para entrar de fora do escritório a senha precisa ter 8+ caracteres. Troque a senha no computador do escritório.', 403);
  // Restrição de acesso por IP (Configurações): admin nunca é bloqueado; atendente só entra
  // se o IP bater na lista liberada. Só dá pra saber o papel DEPOIS de validar a senha acima
  // — por isso o POST /api/login em si sempre passa pelo gate (ver bypassaRestricaoIp), e a
  // checagem final de verdade é aqui.
  if ((u.role || 'admin') !== 'admin' && getS('ip_restrito_on') === '1') {
    const lista = String(getS('ip_restrito_lista') || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    if (!lista.some(faixa => ipNaFaixa(ip, faixa))) bad('Acesso bloqueado: esse endereço não está liberado para esta empresa.', 403);
  }
  tries.delete(ip); run('UPDATE users SET last_login=? WHERE id=?', Date.now(), u.id);
  return { token: signToken(u.username), user: u.username, nome: u.nome || u.username, role: u.role || 'admin', avatar_url: u.avatar_url || '' };
}, { open: true });

// Cadastro de empresa nova (SaaS): dá o primeiro login (dono da empresa) e devolve o
// subdomínio dela (gerado sozinho a partir do nome). Fica aberto na raiz/apex do domínio —
// é lá que mora a landing page/cadastro, não dentro do painel de nenhuma empresa específica.
// Freio do cadastro: é público e cada empresa criada custa um banco e uma volta a mais em toda
// rotina de fundo. Sem limite, um robô criaria milhares em minutos e travaria o servidor.
const cadastros = new Map();
function freioCadastro(ip) {
  const t = Date.now(), vale = l => (l || []).filter(x => t - x < 24 * 3600e3);
  const doIp = vale(cadastros.get(ip)), todos = vale(cadastros.get('*'));
  if (doIp.length >= 5 || todos.length >= 60) bad('Muitos cadastros em pouco tempo. Tente de novo amanhã.', 429);
  if (cadastros.size > 5000) cadastros.clear();
  cadastros.set(ip, [...doIp, t]); cadastros.set('*', [...todos, t]);
}
POST('/api/empresas', ({ body, ip }) => {
  const name = String(body.empresa || '').trim(), email = String(body.email || '').trim().toLowerCase(), pass = String(body.senha || '');
  if (!name) bad('Informe o nome da empresa');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad('Informe um e-mail válido');
  if (pass.length < 8) bad('A senha precisa ter ao menos 8 caracteres');
  freioCadastro(ip);
  const c = createCompany({ name, email });
  initCompanyDatabase(c.id, { username: email, password: pass });
  const dominio = `${c.slug}.${PANEL_DOMAIN}`;
  return { ok: true, slug: c.slug, dominio, url: `https://${dominio}/` };
}, { open: true });
// antes isso sempre respondia {ok:true} sem checar nada de verdade — e o HEALTHCHECK do
// Dockerfile só olha o código HTTP (`wget ... || exit 1`), não o corpo da resposta, então nem
// bastaria devolver {ok:false} com status 200: o Docker continuaria achando o container
// saudável mesmo com o banco travado/inacessível (o que ajudou o incidente da chave da
// Evolution em dez/2026 a passar batido por mais tempo do que devia). Por isso agora, além de
// testar uma query real no SQLite, responde com status 500 quando falha.
GET('/api/health', () => {
  try { q1('SELECT 1 x'); } catch (e) { bad('banco de dados indisponível: ' + e.message, 500); }
  return { ok: true, version: VERSION };
}, { open: true });
GET('/api/me', ({ user, me }) => ({ user, nome: me.nome || user, role: me.role || 'admin', avatar_url: me.avatar_url || '' }));
// lista pública (sem login) para a telinha "quem está atendendo?" estilo Netflix, antes do
// usuário digitar usuário/senha — só o que pode aparecer num perfil, nada sensível.
GET('/api/perfis', () => q("SELECT username, nome, role, avatar_url FROM users WHERE ativo=1 ORDER BY role, nome, username"), { open: true });
POST('/api/password', ({ body, user }) => {
  const u = q1('SELECT * FROM users WHERE username=?', user);
  if (!checkPass(String(body.current || ''), u.pass)) bad('Senha atual incorreta');
  if (String(body.next || '').length < 8) bad('A nova senha precisa ter ao menos 8 caracteres');
  run('UPDATE users SET pass=?, token_v=COALESCE(token_v,0)+1 WHERE id=?', hashPass(body.next), u.id); return { ok: true, token: signToken(u.username) };
});
const AVATAR_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
POST('/api/me/avatar', async ({ req, user }) => {
  const ext = AVATAR_EXT[String(req.headers['content-type'] || '').split(';')[0].toLowerCase()];
  if (!ext) bad('Envie uma foto em JPG, PNG ou WEBP');
  const buf = await readBody(req, 4e6); if (!buf.length) bad('Foto vazia');
  for (const e of Object.values(AVATAR_EXT)) { const f = arquivoDa(pastaAvatares(), `${user}.${e}`); if (f) try { fs.unlinkSync(f); } catch {} }
  const url = `/avatars/${user}.${ext}`; fs.writeFileSync(path.join(pastaAvatares(), path.basename(`${user}.${ext}`)), buf);
  run('UPDATE users SET avatar_url=? WHERE username=?', url, user);
  return { avatar_url: url };
}, { raw: true });
POST('/api/me/avatar/remover', ({ user }) => {
  for (const e of Object.values(AVATAR_EXT)) { const f = arquivoDa(pastaAvatares(), `${user}.${e}`); if (f) try { fs.unlinkSync(f); } catch {} }
  run("UPDATE users SET avatar_url='' WHERE username=?", user); return { ok: true };
});

/* ---------- painel ---------- */
GET('/api/stats', () => {
  const ins = q("SELECT * FROM instances WHERE channel<>'simulado'"), views = ins.map(instView), off = tzOffsetMs(), now = Date.now();
  const idx = Math.floor((now + off) / 864e5);
  const rows = q(`SELECT CAST((COALESCE(sent_at,updated_at)+?)/86400000 AS INTEGER) d, status, COUNT(*) n FROM messages
                  WHERE status IN ('sent','delivered','read','failed') AND COALESCE(sent_at,updated_at)>=? GROUP BY d,status`, off, (idx - 7) * 864e5 - off);
  const sent7 = [];
  for (let k = 6; k >= 0; k--) {
    const d = idx - k; let sent = 0, failed = 0;
    for (const r of rows) if (r.d === d) r.status === 'failed' ? failed += r.n : sent += r.n;
    sent7.push({ date: new Date(d * 864e5).toISOString().slice(0, 10), sent, failed });
  }
  const c = Object.fromEntries(q('SELECT status,COUNT(*) n FROM messages GROUP BY status').map(r => [r.status, r.n]));
  const sentAll = (c.sent || 0) + (c.delivered || 0) + (c.read || 0) || 1;
  return {
    instances: { total: ins.length, open: ins.filter(i => i.status === 'open').length },
    contacts: q1('SELECT COUNT(*) n FROM contacts').n,
    campaigns: { running: q1("SELECT COUNT(*) n FROM campaigns WHERE status='running'").n, total: q1('SELECT COUNT(*) n FROM campaigns').n },
    sentToday: views.reduce((a, i) => a + i.sent_today, 0), dailyCapacity: ins.filter(i => i.status === 'open').reduce((a, i) => a + i.daily_limit, 0), sent7,
    deliveredRate: Math.round(((c.delivered || 0) + (c.read || 0)) * 100 / sentAll), readRate: Math.round((c.read || 0) * 100 / sentAll)
  };
});

/* ---------- instâncias ---------- */
GET('/api/instances', () => allInstances());
POST('/api/instances', async ({ body }) => {
  const label = String(body.label || '').trim().slice(0, 60) || 'Celular';
  const slug = label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cel';
  const name = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
  let d;
  try {
    d = await evo('POST', '/instance/create', {
      instanceName: name, qrcode: true, integration: 'WHATSAPP-BAILEYS', rejectCall: false, groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false,
      webhook: { url: webhookUrl(), byEvents: false, base64: false, headers: {}, events: ['QRCODE_UPDATED', 'CONNECTION_UPDATE', 'MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'SEND_MESSAGE'] }
    });
  } catch (e) { bad(e.message, 502); }
  const qr = d?.qrcode?.base64 || null;
  const r = run('INSERT INTO instances(name,label,status,qr,qr_at,daily_limit,sent_day,created_at) VALUES(?,?,?,?,?,?,?,?)', name, label, 'connecting', qr, qr ? Date.now() : 0, Math.max(1, +body.daily_limit || numS('daily_limit', 200)), today(), Date.now());
  registerInstanceOwner(name, currentCompanyId(), 'whatsapp');
  setWebhook(name); log('info', 'conexão', `Conexão “${label}” criada, aguardando leitura do QR`); emit({ type: 'instance' });
  return instView(getInst(r.id));
});
POST('/api/instances/sync', async () => {
  const d = await evo('GET', '/instance/fetchInstances').catch(e => bad(e.message, 502)); let imported = 0;
  for (const it of (Array.isArray(d) ? d : [])) {
    const name = it.name || it.instance?.instanceName; if (!name || q1('SELECT id FROM instances WHERE name=?', name)) continue;
    // A Evolution é uma só para todas as empresas e devolve as conexões de TODO MUNDO. Falha crítica
    // corrigida (01/jan/2027): isto importava o WhatsApp das outras empresas. Agora: nunca uma que
    // já é de alguém; e quem não é dono do servidor só traz de volta as que ele mesmo criou.
    const dono = instanceIndexOf(name);
    if (empresasComConexao(name).length || (dono != null && dono !== currentCompanyId() && getCompanyById(dono)) || (dono == null && !donaDoServidor())) continue;
    const r = run('INSERT INTO instances(name,label,status,daily_limit,sent_day,created_at) VALUES(?,?,?,?,?,?)', name, name, 'connecting', numS('daily_limit', 200), today(), Date.now());
    registerInstanceOwner(name, currentCompanyId(), 'whatsapp');
    await applyState(getInst(r.id), it.connectionStatus || it.instance?.status); setWebhook(name); imported++;
  }
  if (imported) { log('info', 'conexão', `${imported} instância(s) importada(s) da Evolution`); emit({ type: 'instance' }); }
  return { imported };
});
GET('/api/instances/:id/qr', async ({ params, query }) => {
  let i = need(getInst(params.id), 'Conexão não encontrada');
  let state = null; try { state = await remoteState(i.name); } catch (e) { if (e.status === 404) bad('A conexão não existe mais na Evolution. Exclua e crie de novo.', 404); }
  if (state === 'open') { i = await applyState(i, 'open'); return { status: 'open', phone: i.phone }; }
  const number = String(query.number || '').replace(/\D/g, '');
  if (!number && i.qr && Date.now() - i.qr_at < 25000) return { status: 'connecting', qr: i.qr };
  let d; try { d = await evo('GET', `/instance/connect/${enc(i.name)}${number ? '?number=' + number : ''}`, undefined, 40000); } catch (e) { bad(e.message, 502); }
  if (d?.base64) run('UPDATE instances SET qr=?, qr_at=? WHERE id=?', d.base64, Date.now(), i.id);
  return { status: 'connecting', qr: d?.base64 || i.qr || null, pairingCode: d?.pairingCode || null };
});
PATCH('/api/instances/:id', ({ params, body }) => {
  const i = need(getInst(params.id), 'Conexão não encontrada');
  run('UPDATE instances SET label=?, daily_limit=?, enabled=? WHERE id=?', String(body.label ?? i.label).trim().slice(0, 60) || i.label, Math.max(1, +(body.daily_limit ?? i.daily_limit)), body.enabled === undefined ? i.enabled : (body.enabled ? 1 : 0), i.id);
  emit({ type: 'instance' }); return instView(getInst(i.id));
});
POST('/api/instances/:id/logout', async ({ params }) => {
  const i = need(getInst(params.id), 'Conexão não encontrada');
  if (i.channel === 'instagram') { await logoutAccount(i); run("UPDATE instances SET status='close', note='Desconectada' WHERE id=?", i.id); log('info', 'conexão', `@${i.ig_user} desconectado`); emit({ type: 'instance' }); return { ok: true }; }
  if ((i.channel || '') === 'messenger') { await msnLogout(i); run("UPDATE instances SET status='close', note='Sessão encerrada' WHERE id=?", i.id); log('info', 'conexão', `${i.msn_email || i.label} desconectado`); emit({ type: 'instance' }); return { ok: true }; }
  try { await evo('DELETE', '/instance/logout/' + enc(i.name)); } catch (e) { if (e.status !== 404 && e.status !== 400) bad(e.message, 502); }
  run("UPDATE instances SET status='connecting', phone=NULL, qr=NULL, qr_at=0 WHERE id=?", i.id);
  log('info', 'conexão', `${i.label} desconectado`); emit({ type: 'instance' }); return { ok: true };
});
DEL('/api/instances/:id', async ({ params }) => {
  const i = need(getInst(params.id), 'Conexão não encontrada');
  if (i.channel === 'instagram') { await logoutAccount(i); run("DELETE FROM campaigns WHERE kind='auto' AND id IN (SELECT campaign_id FROM ig_automations WHERE instance_id=?)", i.id); run('DELETE FROM instances WHERE id=?', i.id); unregisterInstanceOwner(i.name); log('info', 'conexão', `Conta @${i.ig_user} excluída`); emit({ type: 'instance' }); return { ok: true }; }
  try { await evo('DELETE', '/instance/logout/' + enc(i.name)); } catch {}
  try { await evo('DELETE', '/instance/delete/' + enc(i.name)); } catch {}
  run('DELETE FROM instances WHERE id=?', i.id); unregisterInstanceOwner(i.name); log('info', 'conexão', `Conexão “${i.label}” excluída`); emit({ type: 'instance' }); return { ok: true };
});

/* ---------- downloads embutidos (instalação) ---------- */
GET('/api/setup', () => ({ files: setupInfo(), version: VERSION }));
GET('/api/setup/:name', ({ res, params }) => {
  const f = need(setupFile(params.name), 'Arquivo não encontrado');
  res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.buf.length, 'Content-Disposition': `attachment; filename="${f.file}"`, 'Cache-Control': 'no-store' }); res.end(f.buf); return RAW;
});

/* ---------- grupos de cada chip (WhatsApp) ---------- */
// Multi-empresa: id de instância não é mais único globalmente — sem a empresa na chave, a
// instância #1 da empresa B via (e o envio a grupos de uma bloqueava/reportava o da outra) os
// grupos em cache da instância #1 da empresa A. Vazamento real de dado (nomes de grupo, JIDs,
// donos) corrigido com a mesma chave composta usada no resto do código.
const groupCache = new Map(); // "empresa:instance_id" -> { at, rows }
const groupKey = id => `${currentCompanyId()}:${id}`;
const waInst = id => { const i = need(getInst(id), 'Conexão não encontrada'); if ((i.channel || 'whatsapp') !== 'whatsapp') bad('Grupos existem só no WhatsApp'); if (i.status !== 'open') bad('Esse número não está conectado'); return i; };
async function fetchGroups(i, force) {
  const ck = groupKey(i.id);
  const c = groupCache.get(ck); if (c && !force && Date.now() - c.at < 60e3) return c.rows;
  let d; try { d = await evo('GET', '/group/fetchAllGroups/' + enc(i.name) + '?getParticipants=false', undefined, 60000); } catch (e) { bad(e.message, 502); }
  const rows = (Array.isArray(d) ? d : []).map(g => ({ jid: g.id, name: g.subject || '(sem nome)', size: g.size ?? g.participants?.length ?? 0, owner: String(g.owner || g.subjectOwner || '').split('@')[0], created: g.creation ? (g.creation < 1e12 ? g.creation * 1000 : g.creation) : null, announce: !!g.announce, desc: String(g.desc || '').slice(0, 200) })).filter(g => g.jid && String(g.jid).endsWith('@g.us')).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  groupCache.set(ck, { at: Date.now(), rows }); return rows;
}
GET('/api/instances/:id/groups', async ({ params, query }) => { const i = waInst(params.id); const rows = await fetchGroups(i, query.refresh === '1'); return { rows, total: rows.length, members: rows.reduce((a, g) => a + (g.size || 0), 0) }; });
async function groupMembers(i, jid) {
  let d; try { d = await evo('GET', '/group/participants/' + enc(i.name) + '?groupJid=' + encodeURIComponent(jid), undefined, 60000); } catch (e) { bad(e.message, 502); }
  return (d?.participants || (Array.isArray(d) ? d : [])).map(p => { const raw = p.phoneNumber || p.id || ''; const ok = String(raw).endsWith('@s.whatsapp.net') || /^\d+$/.test(String(raw)); return { phone: ok ? String(raw).split('@')[0].replace(/\D/g, '') : '', name: p.name || p.pushName || '', admin: !!p.admin }; });
}
POST('/api/instances/:id/groups/import', async ({ params, body }) => {
  const i = waInst(params.id); const jids = [...new Set((body.jids || []).map(String))].slice(0, 100); if (!jids.length) bad('Escolha ao menos um grupo');
  let lid = +body.list_id; if (!lid) { const n = String(body.list_name || '').trim(); if (!n) bad('Informe o nome da lista'); lid = run('INSERT INTO lists(name,created_at,channel) VALUES(?,?,?)', n.slice(0, 80), Date.now(), 'whatsapp').id; } else need(q1("SELECT id FROM lists WHERE id=? AND COALESCE(channel,'whatsapp')='whatsapp'", lid), 'Lista não encontrada');
  const me = String(i.phone || ''); let added = 0, duplicates = 0, skipped = 0;
  for (const jid of jids) {
    const mem = await groupMembers(i, jid);
    tx(() => { for (const m of mem) {
      const ph = m.phone && normalizePhone(m.phone); if (!ph || ph === me || (body.only_admins && !m.admin)) { skipped++; continue; }
      const r = run('INSERT OR IGNORE INTO contacts(list_id,name,phone,vars,created_at) VALUES(?,?,?,?,?)', lid, String(m.name).slice(0, 80), ph, '{}', Date.now()); r.changes ? added++ : duplicates++;
    } });
  }
  log('info', 'contatos', `Membros de ${jids.length} grupo(s) de ${i.label}: ${added} novos, ${duplicates} repetidos, ${skipped} ignorados`); return { added, duplicates, skipped, list_id: lid };
});
let groupSending = new Set();
POST('/api/instances/:id/groups/send', async ({ params, body }) => {
  const i = waInst(params.id); const text = String(body.text || '').trim(); if (!text) bad('Escreva a mensagem');
  const jids = [...new Set((body.jids || []).map(String).filter(j => j.endsWith('@g.us')))].slice(0, 30); if (!jids.length) bad('Escolha ao menos um grupo');
  const sk = groupKey(i.id);
  if (groupSending.has(sk)) bad('Já há um envio a grupos em andamento neste número', 409);
  const names = new Map((groupCache.get(sk)?.rows || []).map(g => [g.jid, g.name])); groupSending.add(sk);
  (async () => { let ok = 0, fail = 0;
    for (let k = 0; k < jids.length; k++) {
      try { await sendText(i.name, jids[k], text, rand(1200, 2500)); ok++; log('info', 'grupos', `${i.label} → ${names.get(jids[k]) || jids[k]}: enviada`); }
      catch (e) { fail++; log('warn', 'grupos', `${i.label} → ${names.get(jids[k]) || jids[k]}: ${e.message}`); }
      if (k < jids.length - 1) await sleep(rand(4000, 9000));
    }
    log('info', 'grupos', `Envio a grupos (${i.label}) terminou: ${ok} enviadas, ${fail} falhas`); groupSending.delete(sk);
  })();
  return { started: true, total: jids.length };
});

/* ---------- listas e contatos ---------- */
const lview = l => ({ ...l, ...q1('SELECT COUNT(*) total, COALESCE(SUM(opted_out),0) optout, COALESCE(SUM(valid=0),0) invalid FROM contacts WHERE list_id=?', l.id) });
GET('/api/lists', () => q('SELECT * FROM lists ORDER BY id DESC').map(lview));
POST('/api/lists', ({ body }) => { const n = String(body.name || '').trim(); if (!n) bad('Informe o nome da lista'); const ch = body.channel === 'instagram' ? 'instagram' : 'whatsapp'; return lview(q1('SELECT * FROM lists WHERE id=?', run('INSERT INTO lists(name,created_at,channel) VALUES(?,?,?)', n.slice(0, 80), Date.now(), ch).id)); });
DEL('/api/lists/:id', ({ params }) => { run('DELETE FROM lists WHERE id=?', params.id); return { ok: true }; });
GET('/api/lists/:id/contacts', ({ params, query }) => {
  const per = 50, page = Math.max(1, +query.page || 1), like = `%${String(query.q || '').toLowerCase()}%`;
  const where = 'list_id=? AND (lower(name) LIKE ? OR phone LIKE ?)';
  const rows = q(`SELECT * FROM contacts WHERE ${where} ORDER BY id LIMIT ? OFFSET ?`, params.id, like, like, per, (page - 1) * per).map(c => ({ ...c, vars: JSON.parse(c.vars || '{}') }));
  return { rows, total: q1(`SELECT COUNT(*) n FROM contacts WHERE ${where}`, params.id, like, like).n, per };
});
POST('/api/lists/:id/import', ({ params, body }) => {
  const lst = need(q1('SELECT id,channel FROM lists WHERE id=?', params.id), 'Lista não encontrada');
  if (lst.channel === 'instagram') {
    let added = 0, duplicates = 0, invalid = 0;
    tx(() => { for (const ln of String(body.text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)) {
      const parts = ln.split(/[;\t|,]/).map(x => x.trim().replace(/^"|"$/g, '')); if (parts.every(x => /^(usuario|usuário|user|username|perfil|instagram|nome|name)$/i.test(x))) continue; // cabeçalho
      const pk = pickHandle(parts), hi = pk ? pk.i : -1; const h = pk ? handleOf(pk.x) : null; if (!h) { invalid++; continue; }
      const name = parts.find((x, i) => i !== hi && x) || '';
      const r = run('INSERT OR IGNORE INTO contacts(list_id,name,phone,vars,created_at) VALUES(?,?,?,?,?)', params.id, name.slice(0, 80), h, '{}', Date.now()); r.changes ? added++ : duplicates++;
    } });
    log('info', 'contatos', `Importação (Instagram): ${added} novos, ${duplicates} repetidos, ${invalid} inválidos`); return { added, duplicates, invalid };
  }
  const items = parseContacts(body.text); let added = 0, duplicates = 0, invalid = 0;
  tx(() => { for (const it of items) {
    const phone = it.phone ? normalizePhone(it.phone) : null; if (!phone) { invalid++; continue; }
    const r = run('INSERT OR IGNORE INTO contacts(list_id,name,phone,vars,created_at) VALUES(?,?,?,?,?)', params.id, String(it.name || '').slice(0, 80), phone, JSON.stringify(it.vars || {}), Date.now());
    r.changes ? added++ : duplicates++;
  } });
  log('info', 'contatos', `Importação: ${added} novos, ${duplicates} repetidos, ${invalid} inválidos`); return { added, duplicates, invalid };
});
const validating = new Set();
function startValidation(lid, inst) {
  if (validating.has(lid)) bad('Esta lista já está sendo validada');
  const list = q('SELECT id,phone FROM contacts WHERE list_id=? AND valid IS NULL', lid); validating.add(lid);
  (async () => {
    let ok = 0, no = 0;
    try {
      for (let k = 0; k < list.length; k += 40) {
        const chunk = list.slice(k, k + 40);
        const r = await evo('POST', `/chat/whatsappNumbers/${enc(inst.name)}`, { numbers: chunk.map(c => c.phone) }, 60000);
        for (const c of chunk) {
          const it = (Array.isArray(r) ? r : []).find(x => String(x.number).replace(/\D/g, '') === c.phone);
          if (!it) continue; run('UPDATE contacts SET valid=? WHERE id=?', it.exists ? 1 : 0, c.id); it.exists ? ok++ : no++;
          const real = it.exists && it.jid ? String(it.jid).split('@')[0] : null;
          if (real && real !== c.phone) { try { run('UPDATE contacts SET phone=? WHERE id=?', real, c.id); } catch {} }
        }
        await sleep(1500);
      }
      log('info', 'contatos', `Validação concluída: ${ok} com WhatsApp, ${no} sem`);
    } catch (e) { log('error', 'contatos', 'Validação interrompida: ' + e.message); } finally { validating.delete(lid); emit({ type: 'campaign' }); }
  })();
  return { started: true, total: list.length };
}
POST('/api/lists/:id/validate', ({ params, body }) => {
  if (q1('SELECT channel FROM lists WHERE id=?', params.id)?.channel === 'instagram') bad('Listas do Instagram não precisam de validação: perfis inexistentes são marcados no primeiro envio.');
  const inst = need(getInst(body.instance_id), 'Conexão não encontrada'); if (inst.status !== 'open') bad('A conexão escolhida está offline');
  return startValidation(+params.id, inst);
});
PATCH('/api/contacts/:id', ({ params, body }) => { run('UPDATE contacts SET opted_out=? WHERE id=?', body.opted_out ? 1 : 0, params.id); return { ok: true }; });
DEL('/api/contacts/:id', ({ params }) => { run('DELETE FROM contacts WHERE id=?', params.id); return { ok: true }; });

/* ---------- modelos ---------- */
GET('/api/templates', () => q('SELECT * FROM templates ORDER BY id DESC'));
POST('/api/templates', ({ body }) => { if (!body.name || !body.body) bad('Preencha nome e mensagem'); return q1('SELECT * FROM templates WHERE id=?', run('INSERT INTO templates(name,body,created_at) VALUES(?,?,?)', String(body.name).slice(0, 80), String(body.body), Date.now()).id); });
PUT('/api/templates/:id', ({ params, body }) => { run('UPDATE templates SET name=?, body=? WHERE id=?', String(body.name).slice(0, 80), String(body.body), params.id); return { ok: true }; });
DEL('/api/templates/:id', ({ params }) => { run('DELETE FROM templates WHERE id=?', params.id); return { ok: true }; });

/* ---------- campanhas ---------- */
function cview(c, detail) {
  const m = Object.fromEntries(q('SELECT status,COUNT(*) n FROM messages WHERE campaign_id=? GROUP BY status', c.id).map(r => [r.status, r.n]));
  const total = c.status === 'draft' ? q1('SELECT COUNT(*) n FROM contacts WHERE list_id=? AND opted_out=0 AND (valid IS NULL OR valid=1)', c.list_id).n : Object.entries(m).reduce((a, [k, n]) => a + (k === 'skipped' ? 0 : n), 0);
  const o = { ...c, instance_ids: JSON.parse(c.instance_ids || '[]'), list_name: q1('SELECT name FROM lists WHERE id=?', c.list_id)?.name || '(lista excluída)', total, sent: (m.sent || 0) + (m.delivered || 0) + (m.read || 0), delivered: (m.delivered || 0) + (m.read || 0), read: m.read || 0, failed: m.failed || 0 };
  if (detail) o.instances = o.instance_ids.map(id => { const i = getInst(id); return i ? { label: i.label, status: i.status, sent: q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND instance_id=? AND status IN ('sent','delivered','read')", c.id, id).n } : null; }).filter(Boolean);
  return o;
}
const getCamp = id => need(q1('SELECT * FROM campaigns WHERE id=?', id), 'Campanha não encontrada');
GET('/api/campaigns', () => q("SELECT * FROM campaigns WHERE COALESCE(kind,'normal')='normal' ORDER BY id DESC").map(c => cview(c)));
GET('/api/campaigns/:id', ({ params }) => cview(getCamp(params.id), true));
POST('/api/campaigns', ({ body }) => {
  const name = String(body.name || '').trim(); if (!name) bad('Dê um nome à campanha');
  if (!String(body.message || '').trim() && !body.media_url) bad('Escreva a mensagem');
  const lst = need(q1('SELECT id,channel FROM lists WHERE id=?', body.list_id), 'Lista não encontrada'); const ch = lst.channel || 'whatsapp';
  const ids = (Array.isArray(body.instance_ids) ? body.instance_ids : []).map(Number).filter(id => getInst(id)); if (!ids.length) bad('Escolha ao menos um número');
  if (ids.some(id => (getInst(id).channel || 'whatsapp') !== ch)) bad(ch === 'instagram' ? 'Essa lista é do Instagram: escolha só contas do Instagram' : 'Essa lista é do WhatsApp: escolha só números de WhatsApp');
  if (ch === 'instagram' && body.media_url) bad('No Instagram o disparo é só de texto por enquanto');
  let dmin = Math.max(1, +body.delay_min || 15), dmax = Math.max(1, +body.delay_max || 40); if (dmin > dmax) [dmin, dmax] = [dmax, dmin];
  const r = run(`INSERT INTO campaigns(name,message,media_url,media_type,media_name,media_mimetype,list_id,instance_ids,delay_min,delay_max,batch_size,batch_pause,window_start,window_end,validate_numbers,status,scheduled_at,created_at,channel)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, name.slice(0, 100), String(body.message || ''), body.media_url || null, body.media_type || null, body.media_name || null, body.media_mimetype || null, +body.list_id, JSON.stringify(ids), dmin, dmax,
    Math.max(0, +body.batch_size || 0), Math.max(0, +body.batch_pause || 0), Math.min(23, Math.max(0, +body.window_start || 0)), Math.min(24, Math.max(0, body.window_end === undefined ? 24 : +body.window_end)), (body.validate_numbers && ch === 'whatsapp') ? 1 : 0, 'draft', body.scheduled_at ? +body.scheduled_at : null, Date.now(), ch);
  const c = q1('SELECT * FROM campaigns WHERE id=?', r.id);
  if (body.start) startCampaign(c);
  return cview(q1('SELECT * FROM campaigns WHERE id=?', r.id));
});
function startCampaign(c) {
  const n = materialize(c); if (!n) { run("UPDATE campaigns SET status='draft' WHERE id=?", c.id); bad('A lista não tem contatos aptos (todos saíram, sem WhatsApp ou lista vazia)'); }
  const later = c.scheduled_at && c.scheduled_at > Date.now() + 5000;
  run('UPDATE campaigns SET status=?, started_at=?, finished_at=NULL, note=? WHERE id=?', later ? 'scheduled' : 'running', later ? null : Date.now(), '', c.id);
  log('info', 'campanha', `Campanha “${c.name}” ${later ? 'agendada' : 'iniciada'} para ${n} contatos`); emit({ type: 'campaign' });
}
POST('/api/campaigns/:id/:action', ({ params }) => {
  const c = getCamp(params.id), a = params.action;
  if (a === 'start') { if (c.status !== 'draft') bad('Só rascunhos podem ser iniciados'); startCampaign(c); }
  else if (a === 'pause') { run("UPDATE campaigns SET status='paused' WHERE id=? AND status IN ('running','scheduled')", c.id); log('info', 'campanha', `Campanha “${c.name}” pausada`); }
  else if (a === 'resume') { run("UPDATE campaigns SET status='running', note='' WHERE id=? AND status='paused'", c.id); log('info', 'campanha', `Campanha “${c.name}” retomada`); }
  else if (a === 'cancel') { run("UPDATE campaigns SET status='cancelled', finished_at=?, note='' WHERE id=?", Date.now(), c.id); run("UPDATE messages SET status='skipped', error='Campanha cancelada' WHERE campaign_id=? AND status='pending'", c.id); log('info', 'campanha', `Campanha “${c.name}” cancelada`); }
  else if (a === 'retry') {
    const r = run("UPDATE messages SET status='pending', error=NULL, instance_id=NULL WHERE campaign_id=? AND status='failed'", c.id);
    if (r.changes && ['done', 'cancelled'].includes(c.status)) run("UPDATE campaigns SET status='running', finished_at=NULL WHERE id=?", c.id);
    emit({ type: 'campaign' }); return { requeued: r.changes };
  } else bad('Ação inválida', 404);
  emit({ type: 'campaign' }); return { ok: true };
});
DEL('/api/campaigns/:id', ({ params }) => { run('DELETE FROM campaigns WHERE id=?', params.id); emit({ type: 'campaign' }); return { ok: true }; });
GET('/api/campaigns/:id/messages', ({ params, query }) => {
  const per = 50, page = Math.max(1, +query.page || 1), f = { pending: "('pending','sending')", sent: "('sent','delivered','read')", failed: "('failed')" }[query.status];
  const w = `campaign_id=?${f ? ' AND m.status IN ' + f : ''}`;
  return { rows: q(`SELECT m.id,m.name,m.phone,m.handle,m.status,m.error,m.sent_at,i.label instance_label FROM messages m LEFT JOIN instances i ON i.id=m.instance_id WHERE ${w.replace('campaign_id', 'm.campaign_id')} ORDER BY m.id LIMIT ? OFFSET ?`, params.id, per, (page - 1) * per), total: q1(`SELECT COUNT(*) n FROM messages m WHERE ${w.replace('campaign_id', 'm.campaign_id')}`, params.id).n, per };
});


GET('/api/resultados', ({ query }) => resultados(query.dias));
/* ---------- grupo de visitas ---------- */
const gview = () => ({ ...grupoConfig(), site_url: getS('site_url'), modelo_padrao: MODELO_PADRAO, variaveis: VARIAVEIS, previa: previa() });
GET('/api/visitas-grupo', () => gview());
PUT('/api/visitas-grupo', ({ body }) => {
  if (body.instancia !== undefined) { if (body.instancia && !getInst(body.instancia)) bad('Número não encontrado'); setS('visitas_grupo_instancia', String(+body.instancia || '')); }
  if (body.jid !== undefined) { const j = String(body.jid || ''); if (j && !/^[\d-]+@g\.us$/.test(j)) bad('Grupo inválido'); setS('visitas_grupo_jid', j); setS('visitas_grupo_nome', String(body.nome || '').slice(0, 100)); }
  if (body.modelo !== undefined) setS('visitas_grupo_modelo', String(body.modelo).trim() === MODELO_PADRAO ? '' : String(body.modelo).slice(0, 2000));
  if (body.ativo !== undefined) setS('visitas_grupo_ativo', body.ativo ? '1' : '0');
  if (body.cancelar !== undefined) setS('visitas_grupo_cancelar', body.cancelar ? '1' : '0');
  if (body.site_url !== undefined) { const u = String(body.site_url).trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//.test(u)) bad('O endereço do site precisa começar com https://'); setS('site_url', u); }
  if (grupoConfig().ativo && !grupoConfig().jid) bad('Escolha o grupo antes de ligar');
  return gview();
});
POST('/api/visitas-grupo/previa', ({ body }) => ({ texto: previa(body.modelo) }));
POST('/api/visitas-grupo/testar', async ({ body }) => { try { return await testarGrupo(body.modelo); } catch (e) { bad(e.message, 502); } });
GET('/api/saude', () => ({ chips: saudeTodos(), auto_pausar: getS('saude_auto_pausar') !== '0' }));
GET('/api/sistema/disco', () => espacoDisco());
PUT('/api/saude/config', ({ body }) => { setS('saude_auto_pausar', body.auto_pausar ? '1' : '0'); return { ok: true }; });
POST('/api/saude/:id/aquecer', ({ params, body }) => { const i = need(getInst(params.id), 'Número não encontrado');
  run('UPDATE instances SET aquecer=?, aquecer_desde=? WHERE id=?', body.ativo ? 1 : 0, body.ativo ? Date.now() : 0, i.id);
  log('info', 'saude', `${i.label}: aquecimento ${body.ativo ? 'ligado (14 dias, limite em rampa)' : 'desligado'}`); return avaliar(getInst(i.id)); });
POST('/api/saude/:id/liberar', ({ params }) => { const i = need(getInst(params.id), 'Número não encontrado'); run('UPDATE instances SET enabled=1, auto_pausado=0 WHERE id=?', i.id); log('info', 'saude', `${i.label} liberado de novo para campanhas`); return avaliar(getInst(i.id)); });
POST('/api/saude/:id/limite', ({ params, body }) => { const i = need(getInst(params.id), 'Número não encontrado'); const n = Math.round(+body.limite); if (!(n >= 5 && n <= 2000)) bad('Limite entre 5 e 2000'); run('UPDATE instances SET daily_limit=? WHERE id=?', n, i.id); return avaliar(getInst(i.id)); });

/* ---------- sistema: backup e acesso remoto ---------- */
GET('/api/sistema/backups', () => { const dir = backupDirAtual(); return { pasta: dir === '/backups' ? 'pasta "backups" dentro da pasta do ZapFlow, no computador' : dir, lista: listarBackups() }; });
POST('/api/sistema/backups', () => fazerBackup(true));
GET('/api/sistema/backups/:nome', ({ res, params }) => {
  const f = need(arquivoBackup(params.nome), 'Backup não encontrado'); const st = fs.statSync(f);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename="${params.nome}"`, 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res); return RAW;
});
POST('/api/sistema/restaurar', async ({ req, remoto }) => {
  if (remoto) bad('Por segurança, restaure o backup no computador do escritório.', 403);
  const buf = await readBody(req, 500e6); try { fazerBackup(true); } catch {} try { agendarRestauracao(buf); conferirRestauracao(); } catch (e) { bad(e.message); }
  return { ok: true };
}, { raw: true });
GET('/api/sistema/remoto', ({ remoto }) => statusRemoto().then(r => ({ ...r, voce_esta_fora: !!remoto })));

/* ---------- equipe (usuários) ---------- */
const uview = u => ({ id: u.id, username: u.username, nome: u.nome || '', role: u.role || 'admin', ativo: !!u.ativo, last_login: u.last_login || 0, created_at: u.created_at, avatar_url: u.avatar_url || '', instances: JSON.parse(u.instances || '[]') });
// conexões que esse usuário pode ver/atender — null = sem restrição (vê tudo, caso do admin
// e de quem não tiver nenhuma marcada). Usado pra filtrar fila/conversas de quem só cuida
// de um número específico (ex.: cada atendente com o "zap" dela).
const instsPermitidas = me => { if ((me.role || 'admin') === 'admin') return null; const a = JSON.parse(me.instances || '[]'); return a.length ? new Set(a.map(Number)) : null; };
// mesma busca de sempre (getInst), mas barra na hora quem não tem acesso àquele número —
// pra quem só cuida de uma conexão não conseguir nem ver/mexer na conversa de outra, mesmo
// digitando a URL/ID na mão.
function getInstAcesso(iid, me) {
  const i = need(getInst(iid), 'Conexão não encontrada');
  const permitidas = instsPermitidas(me);
  if (permitidas && !permitidas.has(i.id)) bad('Você não tem acesso a essa conexão', 403);
  return i;
}
const admins = () => q1("SELECT COUNT(*) n FROM users WHERE COALESCE(role,'admin')='admin' AND ativo=1").n;
const okUser = s => /^[a-z0-9._-]{3,30}$/.test(s);
GET('/api/equipe', () => q('SELECT id, username, nome, role FROM users WHERE ativo=1 ORDER BY nome, username').map(u => ({ username: u.username, nome: u.nome || u.username, role: u.role || 'admin' })), { team: true });
// a própria pessoa avisa "ainda estou aqui, nessa tela" — a cada troca de tela e a cada
// ciclo de atualização automática (de 15 em 15s), pra um admin ver quem está online agora.
POST('/api/presenca', ({ body, user }) => { presenca.marcar(user, String(body.pagina || '')); return { ok: true }; }, { team: true });
GET('/api/equipe/presenca', () => presenca.listar());
GET('/api/users', () => q('SELECT * FROM users ORDER BY ativo DESC, role, nome, username').map(uview));
POST('/api/users', ({ body }) => {
  const username = String(body.username || '').trim().toLowerCase(); if (!okUser(username)) bad('Usuário: 3 a 30 letras minúsculas, números, ponto, traço ou _ (sem espaço)');
  if (q1('SELECT id FROM users WHERE username=?', username)) bad('Já existe um usuário com esse nome');
  const pass = String(body.password || ''); if (pass.length < 8) bad('A senha precisa ter ao menos 8 caracteres');
  const role = body.role === 'admin' ? 'admin' : 'atendente';
  const id = run('INSERT INTO users(username,pass,created_at,role,nome,ativo) VALUES(?,?,?,?,?,1)', username, hashPass(pass), Date.now(), role, String(body.nome || '').trim().slice(0, 60)).id;
  log('info', 'equipe', `Usuário ${username} (${role}) criado`); return uview(q1('SELECT * FROM users WHERE id=?', id));
});
PATCH('/api/users/:id', ({ params, body, user }) => {
  const u = need(q1('SELECT * FROM users WHERE id=?', params.id), 'Usuário não encontrado'); const self = u.username === user;
  const role = body.role === undefined ? u.role : (body.role === 'admin' ? 'admin' : 'atendente');
  const ativo = body.ativo === undefined ? u.ativo : (body.ativo ? 1 : 0);
  if ((u.role || 'admin') === 'admin' && u.ativo && (role !== 'admin' || !ativo) && admins() <= 1) bad('Precisa sobrar pelo menos um administrador ativo');
  if (self && !ativo) bad('Você não pode desativar a si mesmo');
  let bump = (role !== u.role || ativo !== u.ativo) ? 1 : 0;
  if (body.password) { if (String(body.password).length < 8) bad('A senha precisa ter ao menos 8 caracteres'); run('UPDATE users SET pass=? WHERE id=?', hashPass(String(body.password)), u.id); bump = 1; }
  const instances = body.instances === undefined ? undefined : JSON.stringify([...new Set((Array.isArray(body.instances) ? body.instances : []).map(Number).filter(Number.isFinite))]);
  if (instances !== undefined) run('UPDATE users SET instances=? WHERE id=?', instances, u.id);
  run('UPDATE users SET role=?, ativo=?, nome=?, token_v=COALESCE(token_v,0)+? WHERE id=?', role, ativo, body.nome === undefined ? u.nome : String(body.nome).trim().slice(0, 60), bump, u.id);
  return uview(q1('SELECT * FROM users WHERE id=?', u.id));
});
DEL('/api/users/:id', ({ params, user }) => {
  const u = need(q1('SELECT * FROM users WHERE id=?', params.id), 'Usuário não encontrado');
  if (u.username === user) bad('Você não pode excluir a si mesmo');
  if ((u.role || 'admin') === 'admin' && u.ativo && admins() <= 1) bad('Precisa sobrar pelo menos um administrador ativo');
  run('DELETE FROM users WHERE id=?', u.id); log('info', 'equipe', `Usuário ${u.username} excluído`); return { ok: true };
});

/* ---------- conversas ---------- */
// base sem LIMIT: a lista normal (Conversas) corta nas 200 mais recentes por desempenho,
// mas uma busca (Ctrl+K, ou ?q=) tem que achar conversa antiga também — nunca dá pra cortar
// por data e procurar por nome/telefone ao mesmo tempo, senão a conversa some da busca.
const CONVERSAS_SQL = (filtroIns = '') => `
  SELECT b.instance_id, ins.label instance_label, ins.channel channel, b.phone, b.last_ts, b.unread,
    (SELECT text FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone ORDER BY ts DESC,id DESC LIMIT 1) last_text,
    (SELECT direction FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone ORDER BY ts DESC,id DESC LIMIT 1) last_dir,
    COALESCE((SELECT name FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone AND name<>'' ORDER BY ts DESC LIMIT 1),(SELECT name FROM contacts c WHERE substr(c.phone,-8)=substr(b.phone,-8) AND name<>'' LIMIT 1),'') name
  FROM (SELECT instance_id, phone, MAX(ts) last_ts, SUM(CASE WHEN direction='in' AND read=0 THEN 1 ELSE 0 END) unread, SUM(direction='in') ins_n FROM inbox GROUP BY instance_id, phone HAVING ins_n>0) b
  JOIN instances ins ON ins.id=b.instance_id AND ins.channel<>'simulado' ${filtroIns} ORDER BY b.last_ts DESC`;
GET('/api/conversations', ({ me, query }) => {
  const permitidas = instsPermitidas(me);
  // o LIMIT 200 tem que vir DEPOIS de restringir por instância permitida, não antes: filtrando
  // só depois do LIMIT, um atendente restrito a uma conexão menos movimentada podia ver a tela
  // de Conversas vazia mesmo tendo mensagem de verdade sem resposta — as 200 mais recentes do
  // sistema inteiro já estavam todas tomadas por outras conexões antes do filtro rodar
  // (bug corrigido em dez/2026)
  const filtroIns = permitidas ? `AND b.instance_id IN (${[...permitidas].join(',')})` : '';
  const termo = String(query.q || '').trim();
  if (!termo) return q(CONVERSAS_SQL(filtroIns) + ' LIMIT 200');
  const termoMin = termo.toLowerCase(), digitos = termo.replace(/\D/g, '');
  return q(CONVERSAS_SQL(filtroIns))
    .filter(r => (r.name || '').toLowerCase().includes(termoMin) || (digitos.length >= 3 && r.phone.includes(digitos)))
    .slice(0, 30);
});
GET('/api/conversations/:iid/:phone', ({ params, query, me }) => {
  const i = getInstAcesso(params.iid, me);
  // "antes": rolar pra cima pra buscar mensagens MAIS ANTIGAS que essa (cursor por id, que
  // já é a ordem de inserção — ts sozinho empata entre mensagens importadas do mesmo segundo).
  // Sem "antes": a tela inicial (as 400 MAIS RECENTES) — antes eram as 400 primeiras — numa
  // conversa comprida (ou depois de puxar o histórico antigo) as de HOJE ficavam de fora.
  const antesId = +query.antes_id || null;
  const msgs = antesId
    ? q('SELECT * FROM (SELECT id,direction dir,text,ts,ts_envio,media_id,media_url,media_tipo,media_nome,ack FROM inbox WHERE instance_id=? AND phone=? AND id<? ORDER BY ts DESC,id DESC LIMIT 200) ORDER BY ts,id', i.id, params.phone, antesId)
    : q('SELECT * FROM (SELECT id,direction dir,text,ts,ts_envio,media_id,media_url,media_tipo,media_nome,ack FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 400) ORDER BY ts,id', i.id, params.phone);
  if (!antesId) { run("UPDATE inbox SET read=1 WHERE instance_id=? AND phone=?", i.id, params.phone); emit({ type: 'inbox' }); }
  const name = q1("SELECT name FROM inbox WHERE instance_id=? AND phone=? AND name<>'' ORDER BY ts DESC LIMIT 1", i.id, params.phone)?.name || q1("SELECT name FROM contacts WHERE substr(phone,-8)=? AND name<>'' LIMIT 1", params.phone.slice(-8))?.name || '';
  const acabou = !!antesId && !q1('SELECT 1 FROM inbox WHERE instance_id=? AND phone=? AND id<?', i.id, params.phone, Math.min(...(msgs.length ? msgs.map(m => m.id) : [antesId])));
  return { name, instance_label: i.label, channel: i.channel || 'whatsapp', messages: msgs, fim: antesId ? acabou : undefined };
});
GET('/api/avatar/:iid/:phone', async ({ params, me }) => ({ url: await avatarUrl(getInstAcesso(params.iid, me), params.phone) }));
const ANEXO_TIPOS = ['image', 'video', 'audio', 'document'];
function anexoDoCorpo(body) {
  const a = body && body.anexo; if (!a || !a.url) return null;
  return { url: String(a.url), tipo: ANEXO_TIPOS.includes(a.tipo) ? a.tipo : 'document', mimetype: String(a.mimetype || '').slice(0, 120), nome: String(a.nome || 'arquivo').replace(/[^\w.\- ()]+/g, '_').slice(0, 90) || 'arquivo' };
}
// assinatura automática: só nas respostas digitadas por uma PESSOA de verdade pelo painel
// (sendReply só é chamado dali e do botão "Finalizar" — a IA e a mensagem automática do
// Messenger têm seus próprios envios, em outro arquivo, e nunca passam por aqui), nunca no
// simulador (treino, não é o cliente de verdade) e nunca sem o autor ser um usuário conhecido.
function assinar(text, autor, canal) {
  if (!text || !autor || canal === 'simulado' || getS('assinatura_on') !== '1') return text;
  const nome = (q1('SELECT nome FROM users WHERE username=?', autor)?.nome || autor).trim(); if (!nome) return text;
  const linha = String(getS('assinatura_texto') || '— {nome}').replace('{nome}', nome).trim(); if (!linha) return text;
  return `${text}\n\n${linha}`;
}
async function sendReply(i, phone, text, autor = '', anexo = null) {
  if (i.status !== 'open') bad('Esse número está desconectado');
  const canal = i.channel || 'whatsapp';
  text = assinar(text, autor, canal);
  if (anexo && canal === 'instagram') bad('Foto, áudio e arquivo ainda não podem ser enviados pelo Instagram — esse canal só manda texto.');
  const cols = 'instance_id,phone,name,direction,text,external_id,ts,read,autor,media_url,media_tipo,media_nome';
  const vals = (ext) => [i.id, phone, '', 'out', text, ext, Date.now(), 1, autor, anexo?.url || null, anexo?.tipo || '', anexo?.nome || ''];
  if (i.channel === 'simulado') {   // conversa de treino: não existe Evolution de verdade para mandar nada
    run(`INSERT INTO inbox(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals(null));
    return;
  }
  if (canal === 'messenger') {
    let r; try { r = await msnSend(i, phone, text, anexo); } catch (e) { bad(e.message, 502); }
    try { run(`INSERT INTO inbox(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals((r && r.id) ? 'msn:' + r.id : null)); } catch {}
    return;
  }
  if (i.channel === 'instagram') {
    let r; try { r = await sendDM(i, phone, text); } catch (e) { bad(e.message, 502); }
    try { run(`INSERT INTO inbox(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals('ig:' + r.id)); } catch {}
    return;
  }
  if (anexo) {
    let ext; try { ext = await sendMedia(i.name, phone, { media_url: anexo.url, media_type: anexo.tipo, media_mimetype: anexo.mimetype, media_name: anexo.nome }, text, 1200); } catch (e) { bad(e.message, 502); }
    try { run(`INSERT INTO inbox(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals(ext)); } catch { if (ext) run('UPDATE inbox SET autor=? WHERE external_id=?', autor, ext); }
    return;
  }
  let ext; try { ext = await sendText(i.name, phone, text, 800); } catch (e) { bad(e.message, 502); }
  // a Evolution às vezes ecoa a mensagem (send.message) antes daqui: nesse caso só marca o autor
  try { run(`INSERT INTO inbox(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals(ext)); }
  catch { if (ext) run('UPDATE inbox SET autor=? WHERE external_id=?', autor, ext); }
}
POST('/api/conversations/:iid/:phone', async ({ params, body, user, me }) => {
  const i = getInstAcesso(params.iid, me); const text = String(body.text || '').trim();
  const anexo = anexoDoCorpo(body); if (!text && !anexo) bad('Escreva a mensagem ou anexe um arquivo');
  // se tinha uma sugestão da IA pendente para essa conversa, registra se foi usada como veio
  // ou editada antes de mandar — é o que alimenta o painel de atendimento (só o admin vê).
  const sug = q1("SELECT id, texto FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente' ORDER BY id DESC LIMIT 1", i.id, params.phone);
  if (sug && text) run("UPDATE ia_sugestoes SET status=?, texto=?, quem=? WHERE id=?", text === sug.texto.trim() ? 'aprovada' : 'editada', text, user, sug.id);
  await sendReply(i, params.phone, text, user, anexo);
  at.assumir(i.id, params.phone, user);   // quem responde pelo painel assume o atendimento (a IA sai de cena)
  if (i.channel === 'simulado') simuladorContinuar(i, params.phone).catch(e => log('warn', 'simulador', e.message));
  emit({ type: 'inbox' }); return { ok: true };
});

/* ---------- simulador de atendimento (admin treina com a mesma tela, mas o "cliente"
   é outra IA) — rotas fora de /api/atendimento/* e /api/conversations/* de propósito,
   para não entrar nas rotas liberadas para atendente (fica só para admin) ---------- */
const SIMULADOR_MAX_MSGS = 60;
function getOuCriarSimulador() {
  let i = q1("SELECT * FROM instances WHERE channel='simulado' LIMIT 1");
  if (!i) { const r = run("INSERT INTO instances(name,label,status,channel,enabled,created_at) VALUES(?,?,?,?,?,?)", 'simulador-treino', 'Simulador de atendimento', 'open', 'simulado', 1, Date.now()); i = getInst(r.id); }
  else if (i.status !== 'open') { run("UPDATE instances SET status='open' WHERE id=?", i.id); i = getInst(i.id); }
  return i;
}
// depois que o admin manda a mensagem, o "cliente" simulado demora um pouco para
// responder (como alguém digitando de verdade) e então dispara a próxima fala, que
// entra pelo MESMO caminho de uma mensagem real (dispara a sugestão da Estela de novo).
async function simuladorContinuar(inst, phone) {
  await sleep(1400 + Math.random() * 3600);
  const i2 = getInst(inst.id); if (!i2 || i2.status !== 'open') return;
  if (at.detalhe(inst.id, phone).status === 'finalizado') return;   // admin encerrou: a simulação para aqui
  const total = q1('SELECT COUNT(*) n FROM inbox WHERE instance_id=? AND phone=?', inst.id, phone)?.n || 0;
  if (total >= SIMULADOR_MAX_MSGS) { log('info', 'simulador', `Simulação com ${phone} parou em ${total} mensagens (limite de teste) — clique em "Simular cliente" para começar outra`); return; }
  let texto; try { texto = await ia.simuladorProximaFala(inst.id, phone); } catch (e) { log('warn', 'simulador', `Não consegui gerar a fala do cliente simulado: ${e.message}`); return; }
  if (!texto) return;
  run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,0)', inst.id, phone, 'Cliente (simulado)', 'in', texto, null, Date.now());
  emit({ type: 'inbox' }); at.onInbound(inst, phone); ia.onInbound(inst, phone, 'Cliente (simulado)', texto);
}
// cenários disponíveis pro botão "Simular cliente" (a pessoa escolhe antes de começar)
GET('/api/simulador/cenarios', () => ia.SIMULADOR_CENARIOS.map(({ id, nome }) => ({ id, nome })));
POST('/api/simulador/iniciar', async ({ body }) => {
  const i = getOuCriarSimulador();
  const cenarioId = ia.SIMULADOR_CENARIOS.some(c => c.id === body.cenario) ? body.cenario : ia.SIMULADOR_CENARIOS[0].id;
  const phone = '55119' + String(Date.now()).slice(-8);   // conversa nova a cada simulação, nunca mistura com outra
  let texto; try { texto = await ia.simuladorIniciar(cenarioId, i.id, phone); } catch (e) { bad('Não consegui gerar a primeira mensagem do cliente simulado: ' + e.message, 502); }
  run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,0)', i.id, phone, 'Cliente (simulado)', 'in', texto || 'Oi, vi o anúncio de um imóvel, ainda está disponível?', null, Date.now());
  emit({ type: 'inbox' }); at.onInbound(i, phone); ia.onInbound(i, phone, 'Cliente (simulado)', texto);
  log('info', 'simulador', `Nova simulação de atendimento iniciada (${cenarioId})`);
  return { iid: i.id, phone };
});

/* ---------- atendimento ---------- */
GET('/api/atendimento', ({ query, me }) => at.listar(['fila', 'atendendo', 'ia', 'finalizados', 'todas'].includes(query.aba) ? query.aba : 'fila', instsPermitidas(me)));
GET('/api/atendimento/contagem', ({ me }) => at.contagem(instsPermitidas(me)));
GET('/api/atendimento/tags', () => at.todasTags());
// painel do atendimento — só admin (caminho fora de /api/atendimento/* de propósito, para
// não entrar nas rotas liberadas para atendente em TEAM_RULES)
GET('/api/equipe/metricas', ({ query }) => at.metricas(Math.min(90, Math.max(1, +query.dias || 30))));
// "Completar histórico de todas as conversas": igual o botão de 1 conversa só, só que pra
// todas de uma vez (sem {team:true} → só admin, igual o resto das rotas de manutenção).
// Sem corpo: começa um job em segundo plano (ou devolve o que já está rodando) — a tela vai
// consultando o GET abaixo pra mostrar o progresso, porque isso pode levar minutos. Precisa
// vir ANTES de /api/atendimento/:iid/:phone logo abaixo: senão "historico" seria lido como
// se fosse um :iid (a primeira rota que bate é que ganha).
POST('/api/atendimento/historico/completar-tudo', () => iniciarCompletarTudo());
GET('/api/atendimento/historico/completar-tudo', () => statusCompletarTudo() || {});
GET('/api/atendimento/:iid/:phone', ({ params, me }) => { getInstAcesso(params.iid, me); return at.detalhe(+params.iid, params.phone); });
POST('/api/atendimento/:iid/:phone/assumir', ({ params, user, body, me }) => { getInstAcesso(params.iid, me); at.assumir(+params.iid, params.phone, user, !!body.forcar); return at.detalhe(+params.iid, params.phone); });
POST('/api/atendimento/:iid/:phone/finalizar', async ({ params, body, user, me }) => {
  const i = getInstAcesso(params.iid, me); const msg = String(body.mensagem || '').trim();
  if (msg) await sendReply(i, params.phone, msg, user);
  await at.finalizar(i.id, params.phone, user); log('info', 'atendimento', `Atendimento de ${params.phone} finalizado`); return { ok: true };
});
POST('/api/atendimento/:iid/:phone/transferir', ({ params, body, user, me }) => { getInstAcesso(params.iid, me);
  const para = need(q1('SELECT username FROM users WHERE username=? AND ativo=1', String(body.para || '')), 'Atendente não encontrado').username;
  at.transferir(+params.iid, params.phone, para, user); return at.detalhe(+params.iid, params.phone); });
POST('/api/atendimento/:iid/:phone/devolver-ia', ({ params, user, me }) => { getInstAcesso(params.iid, me); at.devolverIa(+params.iid, params.phone, user); return at.detalhe(+params.iid, params.phone); });
// puxa da Evolution o histórico antigo dessa conversa (de antes do número estar no ZapFlow).
// só existe pra WhatsApp de verdade — Instagram e Messenger não passam pela Evolution, então
// nem tenta (sem essa trava, seria uma chamada certeira pro erro a cada abertura de conversa).
// botão "Forçar sugestão" — a IA analisa a conversa inteira de novo, na hora, e cria uma
// sugestão pro atendente revisar (nunca manda sozinha, mesmo com a IA em modo Automático).
POST('/api/atendimento/:iid/:phone/sugestao', ({ params, me }) => {
  const i = getInstAcesso(params.iid, me);
  return iaWrap(() => ia.forcarSugestao(i.id, params.phone));
});
// "Perguntar à IA": chat da equipe com a IA sobre essa conversa (só consulta — não manda nada)
POST('/api/atendimento/:iid/:phone/assistente', ({ params, body, me, user }) => {
  const i = getInstAcesso(params.iid, me);
  const ms = Array.isArray(body.mensagens) ? body.mensagens : [], ult = ms[ms.length - 1];
  if (!ult || ult.role === 'assistant' || !String(ult.content || '').trim()) bad('Escreva sua pergunta');
  return iaWrap(() => ia.assistente(i.id, params.phone, ms, me?.nome || user || ''));
});
POST('/api/atendimento/:iid/:phone/historico', async ({ params, query, me }) => {
  const i = getInstAcesso(params.iid, me);
  if ((i.channel || 'whatsapp') !== 'whatsapp') return { encontradas: 0, novas: 0, indisponivel: true };
  const r = await buscarHistorico(i, params.phone, { forcar: query.forcar === '1' });
  if (r.novas) emit({ type: 'inbox' });
  return r;
});
// Importar histórico de ANTES do número ter sido conectado aqui, a partir do .txt que o
// WhatsApp exporta (a Evolution não sincroniza isso sozinha — ver lib/importar_historico.js).
POST('/api/atendimento/:iid/:phone/importar-historico', async ({ req, params, query, me }) => {
  const i = getInstAcesso(params.iid, me);
  const buf = await readBody(req, 20e6); if (!buf.length) bad('Arquivo vazio');
  const nome = String(query.nome || q1("SELECT name FROM inbox WHERE instance_id=? AND phone=? AND name<>'' ORDER BY ts DESC LIMIT 1", i.id, params.phone)?.name || '').trim();
  const r = importarHistoricoArquivo(i.id, params.phone, buf.toString('utf8'), nome);
  if (r.erro) bad(r.erro, 422);
  if (r.novas) emit({ type: 'inbox' });
  return r;
}, { raw: true });
// Libera todas as conversas de uma vez: um humano assumindo uma conversa deixava a IA muda
// por 30 dias (e quase ninguém clicava em "Finalizar"), então a IA parava de responder.
POST('/api/atendimento/devolver-ia-todas', ({ user, me }) => {
  // "devolver todas pra IA" não podia devolver conversa de conexão que o atendente restrito
  // nem tem acesso — um atendente de uma só conexão estava conseguindo mexer no atendimento de
  // números de outras equipes/clientes com um único clique (bug corrigido em dez/2026)
  const permitidas = instsPermitidas(me);
  let rows = q("SELECT instance_id,phone FROM atendimentos WHERE status='em_atendimento'");
  if (permitidas) rows = rows.filter(r => permitidas.has(+r.instance_id));
  for (const r of rows) at.devolverIa(r.instance_id, r.phone, user || 'admin');
  if (rows.length) log('info', 'atendimento', `${rows.length} conversa(s) devolvidas à IA`);
  emit({ type: 'atendimento' }); emit({ type: 'ia' });
  return { ok: true, total: rows.length };
});
PUT('/api/atendimento/:iid/:phone', ({ params, body, me }) => { getInstAcesso(params.iid, me); at.anotar(+params.iid, params.phone, body); return at.detalhe(+params.iid, params.phone); });
POST('/api/send', async ({ body, user }) => {
  const nums = [...new Set(String(body.numbers || '').split(/[\n,;]+/).map(s => normalizePhone(s)).filter(Boolean))].slice(0, 50);
  if (!nums.length) bad('Nenhum número válido'); const text = String(body.text || '').trim(); if (!text) bad('Escreva a mensagem');
  let pool = q("SELECT * FROM instances WHERE status='open' AND enabled=1 AND COALESCE(channel,'whatsapp')='whatsapp'"); if (body.instance_id) pool = pool.filter(i => i.id === +body.instance_id);
  if (!pool.length) bad('Nenhum número conectado disponível'); const results = [];
  for (let k = 0; k < nums.length; k++) {
    const inst = pool[k % pool.length];
    try { const ext = await sendText(inst.name, nums[k], text, rand(800, 1600)); try { run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,'envio rápido')", inst.id, nums[k], '', 'out', text, ext, Date.now()); } catch {} results.push({ phone: nums[k], ok: true, instance: inst.label }); }
    catch (e) { results.push({ phone: nums[k], ok: false, error: e.message }); }
    if (k < nums.length - 1) await sleep(rand(700, 1500));
  }
  log('info', 'envio', `Envio rápido: ${results.filter(r => r.ok).length}/${results.length} enviadas`); return { results };
});

/* ---------- IA (atendente local com Ollama) ---------- */
const iaWrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof ia.IaError) bad(e.message, 502); throw e; } };
const iaView = () => { const s = allS(), o = {}; for (const k of ia.IA_KEYS) o[k] = s[k] ?? ''; const t = s.crm_token || ''; o.crm_token_set = !!t; o.crm_token_hint = t ? '••••' + t.slice(-4) : '';
  const k = s.ia_api_key || ''; o.ia_api_key_set = !!k; o.ia_api_key_hint = k ? '••••' + k.slice(-4) : ''; o.resumo = ia.resumoIa(); o.motor = ia.statusMotor(); o.dona_do_servidor = donaDoServidor(); return o; };
GET('/api/ia', () => iaView());
// "Estudo": a IA aprende com as conversas dos atendentes (lib/estudo.js)
GET('/api/ia/estudo', () => estudo.info());
POST('/api/ia/estudo/agora', () => iaWrap(async () => estudo.comecar('manual')));
PUT('/api/ia/estudo', ({ body }) => estudo.salvarTexto(body.texto));
POST('/api/ia/estudo/versao/:id', ({ params }) => iaWrap(async () => estudo.voltarVersao(+params.id)));
PUT('/api/ia', async ({ body }) => {
  for (const k of ['crm_url', 'ia_api_url']) if (body[k]) await garantirPublico(body[k]).catch(e => bad(e.message));
  for (const k of ia.IA_KEYS) if (body[k] !== undefined && (!ehInfra(k) || donaDoServidor())) {
    let v = String(body[k]).trim();
    if (k === 'ia_enabled') v = body[k] === true || v === '1' || v === 'true' ? '1' : '0';
    if (k === 'ia_mode') v = v === 'auto' ? 'auto' : 'copiloto';
    if (['ia_pausa_horas', 'ia_debounce', 'ia_max_respostas'].includes(k) && !/^\d+$/.test(v)) bad(`Valor inválido em ${k}`);
    if (['ollama_url', 'crm_url', 'whisper_url', 'ia_api_url'].includes(k) && v && !/^https?:\/\//.test(v)) bad('Endereço precisa começar com http:// ou https://');
    if (k === 'ia_provedor') v = v === 'nuvem' ? 'nuvem' : 'local';
    if (k === 'ia_so_nuvem') v = body[k] === true || v === '1' || v === 'true' ? '1' : '0';
    if (k === 'ia_pausa_horas' && +v < 1) v = '1';
    if (k === 'audio_transcrever') v = body[k] === true || v === '1' || v === 'true' ? '1' : '0';
    setS(k, v.slice(0, k === 'ia_instrucoes' ? 4000 : k === 'ia_prompt_custom' ? 12000 : 500));
  }
  if (body.crm_token) setS('crm_token', String(body.crm_token).trim());
  if (body.ia_api_key) setS('ia_api_key', String(body.ia_api_key).trim());
  if (body.ia_api_key_apagar) setS('ia_api_key', '');
  emit({ type: 'ia' });
  if (['ollama_model', 'ia_enabled', 'ia_instrucoes', 'ia_nome', 'ia_empresa', 'ia_agendar', 'ia_provedor'].some(k => body[k] !== undefined) && getS('ia_enabled') === '1') setTimeout(() => ia.aquecer(), 1500);
  return iaView();
});
GET('/api/ia/ollama', () => iaWrap(() => ia.ollamaStatus()));
GET('/api/ia/prompt', () => iaWrap(async () => await ia.previewPrompt()));
GET('/api/ia/locacao', () => ({ ...infoDocumentoLocacao(), padrao: PADRAO_LOCACAO }));
PUT('/api/ia/locacao', ({ body }) => { setS('ia_locacao_doc', String(body.texto || '').slice(0, 20000)); log('info', 'ia', 'Documento de locação atualizado no painel'); emit({ type: 'ia' }); return infoDocumentoLocacao(); });
POST('/api/ia/locacao/limpar', () => { const r = limparDocumentoLocacao(); emit({ type: 'ia' }); return r; });
POST('/api/ia/locacao/pdf', async ({ req }) => {
  const nome = decodeURIComponent(String(req.headers['x-filename'] || 'documento.pdf'));
  const buf = await readBody(req, 15e6);
  const r = salvarDocumentoLocacao(buf, nome);
  emit({ type: 'ia' });
  return r;
}, { raw: true });
POST('/api/ia/ollama/pull', ({ body }) => { soDonaDoServidor(); const n = String(body.model || getS('ollama_model')).trim(); if (!/^[\w.:/-]{2,80}$/.test(n)) bad('Nome de modelo inválido'); ia.pullModel(n); return { ok: true }; });
POST('/api/ia/crm/test', () => iaWrap(async () => { const r = await ia.testCrm(); await ia.conhecimento(true); return { ...r, ...ia.conhecimentoInfo() }; }));
POST('/api/ia/nuvem/test', () => iaWrap(() => ia.testarNuvem()));
POST('/api/ia/local/test', () => iaWrap(() => ia.testarLocal()));
GET('/api/ia/motor', () => ia.statusMotor());
POST('/api/ia/whisper/test', async () => { const r = await testarWhisper(); if (!r.ok) bad(r.erro || 'Whisper não respondeu', 502); return r; });
/* ---------- SIMULADOR: conversa de teste com anexo (foto, áudio, arquivo) ----------
   O simulador conversa com a IA de verdade (CRM real), mas nada sai no WhatsApp.
   Com anexo, o caminho é o mesmo do WhatsApp: a FOTO vai para a visão da IA, o ÁUDIO
   para o Whisper e o ARQUIVO entra como documento — assim o teste vale como teste. */
const anexoDe = body => {
  const a = body && body.anexo;
  if (!a || !a.base64) return null;
  const tipo = ['foto', 'audio', 'arquivo'].includes(String(a.tipo)) ? String(a.tipo) : 'arquivo';
  const mime = String(a.mimetype || '').slice(0, 100);
  const nome = String(a.nome || 'anexo').replace(/[^\w.\- ()]+/g, '_').slice(0, 90) || 'anexo';
  let buf; try { buf = Buffer.from(String(a.base64).replace(/^data:[^,]+,/, ''), 'base64'); } catch { buf = Buffer.alloc(0); }
  if (!buf.length) bad('Anexo vazio');
  if (buf.length > 12.5e6) bad('Arquivo grande demais (máx. 12 MB)');
  return { tipo, mime, nome, buf };
};
POST('/api/ia/simular', async ({ req }) => iaWrap(async () => {
  // rota "raw": a foto vai em base64 dentro do JSON e pode passar de 2 MB
  let body; try { body = JSON.parse((await readBody(req, 25e6)).toString() || '{}'); } catch { bad('JSON inválido'); }
  const hist = (Array.isArray(body.messages) ? body.messages : []).slice(-24).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 2000) })).filter(m => m.content);
  const an = anexoDe(body);
  if (!hist.length || (hist[hist.length - 1].role !== 'user' && !an)) bad('Escreva uma mensagem');
  let media = null, textoAnexo = '';
  if (an) {
    const ext = an.tipo === 'foto' ? (/\.png$/i.test(an.nome) ? 'png' : /webp/i.test(an.mime) ? 'webp' : 'jpg')
      : an.tipo === 'audio' ? (/mp4|m4a/i.test(an.mime) ? 'm4a' : /mpeg|mp3/i.test(an.mime) ? 'mp3' : 'ogg')
      : (path.extname(an.nome).replace(/[^.\w]/g, '') || 'bin').slice(0, 6);
    const arq = path.join(pastaMidia(), `sim-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`);
    fs.writeFileSync(arq, an.buf);
    const r = run('INSERT INTO media(instance_id,phone,path,mimetype,origem,ts,visto,external_id) VALUES(?,?,?,?,?,?,0,?)',
      null, '5500000000000', arq, an.mime || 'application/octet-stream', 'simulador', Date.now(), null);
    media = { id: r.id, path: arq, mimetype: an.mime };
    if (an.tipo === 'audio') {
      let t = null;
      try { t = await transcreverBuffer(an.buf, an.mime); } catch (e) { log('warn', 'ia', `Whisper não transcreveu o áudio do simulador: ${e.message}`); }
      textoAnexo = t ? '🎤 ' + t : '[áudio]';
    } else if (an.tipo === 'arquivo') {
      textoAnexo = '[documento]';
    } else {
      textoAnexo = '[imagem]';
    }
    // a última mensagem do cliente é a que leva o anexo (como no WhatsApp)
    const ultimoUser = [...hist].reverse().find(m => m.role === 'user');
    const digitado = ultimoUser ? String(ultimoUser.content || '').trim() : '';
    const vazia = !digitado || /^\[(imagem|áudio|audio|documento)\]$/i.test(digitado);
    if (!ultimoUser) hist.push({ role: 'user', content: textoAnexo });
    else if (an.tipo === 'audio') ultimoUser.content = (vazia ? '' : digitado + ' ') + textoAnexo;  // o áudio entra junto do texto
    else if (vazia) ultimoUser.content = textoAnexo;
  }
  const t0 = Date.now();
  // só a FOTO entra no fluxo da visão (no WhatsApp é a mesma coisa: áudio e documento
  // não são "olhados", o áudio é transcrito e o documento é avisado que não abre)
  // agenda: true (padrão) = a visita é marcada DE VERDADE na agenda do CRM (dá para apagar no painel)
  const simAgenda = body.agenda !== false;
  const SIM = '5500000000000';
  const r = await ia.pensar(hist, { phone: SIM, iid: 0, name: String(body.name || ''), fotos: [], handoff: null, simulacao: true, simAgenda, media: an && an.tipo === 'foto' ? media : null });
  // a visita marcada no CRM fica na memória do simulador (lembrete, "até amanhã", "tô chegando")
  const v = r.visitaConfirmada;
  if (simAgenda && v && v.visita_id) { try { ia.registrarVisitaLocal(0, SIM, v, v.cliente || 'Teste (simulador)'); } catch (e) { log('warn', 'ia', `Simulador: não guardei a visita: ${e.message}`); } }
  if (simAgenda && r.cancelada) ia.simCancelada(SIM, r.canceladaId);
  if (r.chegada) { try { run('UPDATE ia_visitas SET chegou=? WHERE id=?', Date.now(), r.chegada.id); } catch {} }
  return { ...r, ms: Date.now() - t0, anexo: media ? { id: media.id, tipo: an.tipo, nome: an.nome, texto: textoAnexo } : null, visitas: ia.simVisitas() };
}), { raw: true });
GET('/api/ia/simular/visitas', () => ia.simVisitas());
POST('/api/ia/simular/visitas/:id/apagar', ({ params }) => iaWrap(async () => ({ ...(await ia.simApagarVisita(params.id)), visitas: ia.simVisitas() })));
POST('/api/ia/simular/visitas/:id/lembrete', ({ params, body }) => iaWrap(async () => ia.simLembrete(params.id, body.tipo)));
/* ---------- visitas: o que o CLIENTE recebe (confirmação, local, chegada, lembretes) ---------- */
const VC_KEYS = { local: 'visita_cli_local', chegada: 'visita_cli_chegada', lembrete: 'visita_cli_lembrete', vespera: 'visita_cli_vespera', condicoes: 'visita_cli_condicoes', posVisita: 'visita_cli_posvisita' };
const vcPrevia = modelo => confirmacaoVisita({ ...exemplo(), titulo: 'casa 4 cômodos', inicio: new Intl.DateTimeFormat('en-CA', { timeZone: getS('timezone') || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400e3)) + ' 10:00' }, modelo);
const vcPreviaPos = modeloPos => textoPosVisita({ ...exemplo(), titulo: 'casa 4 cômodos' }, modeloPos);
const vcView = () => ({ ...clienteConfig(), modelo_padrao: MODELO_CLIENTE, variaveis: VARIAVEIS_CLIENTE, previa: vcPrevia(),
  modelo_pos_padrao: MODELO_POSVISITA, previa_pos: vcPreviaPos(),
  condicoes: getS('visita_cli_condicoes') !== '0', condicoes_texto: getS('visita_cli_condicoes_texto') || '',
  // a mensagem automática (do documento de locação), com um aluguel de exemplo de R$ 1.100
  condicoes_auto: ia.condicoesTexto(1100, { automatico: true }) });
GET('/api/visitas-cliente', () => vcView());
PUT('/api/visitas-cliente', ({ body }) => {
  for (const [k, s] of Object.entries(VC_KEYS)) if (body[k] !== undefined) setS(s, body[k] ? '1' : '0');
  if (body.hora_vespera !== undefined) { const h = String(body.hora_vespera); if (!/^\d{2}:\d{2}$/.test(h)) bad('Hora da véspera inválida (use 18:00)'); setS('visita_cli_hora_vespera', h); }
  if (body.horas_antes !== undefined) { const n = Number(body.horas_antes); if (!(n >= 0 && n <= 12)) bad('Horas antes: de 0 a 12'); setS('visita_cli_horas_antes', String(n)); }
  if (body.horas_pos !== undefined) { const n = Number(body.horas_pos); if (!(n >= 1 && n <= 72)) bad('Horas depois da visita: de 1 a 72'); setS('visita_cli_horas_pos', String(n)); }
  if (body.condicoes_texto !== undefined) setS('visita_cli_condicoes_texto', String(body.condicoes_texto || '').trim().slice(0, 1500));
  if (body.modelo !== undefined) setS('visita_cli_modelo', String(body.modelo).trim() === MODELO_CLIENTE ? '' : String(body.modelo).slice(0, 2000));
  if (body.modelo_pos !== undefined) setS('visita_cli_modelo_pos', String(body.modelo_pos).trim() === MODELO_POSVISITA ? '' : String(body.modelo_pos).slice(0, 2000));
  return vcView();
});
POST('/api/visitas-cliente/previa', ({ body }) => ({ texto: vcPrevia(String(body.modelo || '') || undefined) }));
POST('/api/visitas-cliente/previa-pos', ({ body }) => ({ texto: vcPreviaPos(String(body.modelo || '') || undefined) }));
/* Limpa o que o simulador acumulou: apaga do disco as fotos/arquivos de teste e os
   registros deles, para o computador não encher com as pruebas. */
POST('/api/ia/simular/limpar', () => {
  const ms = q("SELECT id, path FROM media WHERE origem='simulador'");
  let n = 0;
  for (const m of ms) { try { const f = arquivoDaMidia(m); if (f) fs.unlinkSync(f); } catch {} n++; }
  try { run("DELETE FROM media WHERE origem='simulador'"); } catch {}
  log('info', 'ia', `Simulador limpo: ${n} arquivo(s) de teste apagado(s)`);
  return { ok: true, apagados: n };
});
/* Mostra a foto que o cliente mandou (a imagem fica no disco, o painel só precisa do arquivo) */
GET('/api/media/:id', ({ params, res }) => {
  const m = q1('SELECT * FROM media WHERE id=?', +params.id);
  // o caminho vem do banco, e o banco pode ter sido "restaurado" de um arquivo enviado: só vale o
  // NOME do arquivo, dentro da pasta de mídia desta empresa (arquivoDaMidia)
  const f = arquivoDaMidia(m); if (!f) bad('Foto não encontrada', 404);
  const mime = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+(;.*)?|video\/[\w.+-]+)$/i.test(m.mimetype || '') ? m.mimetype : 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=600' });
  fs.createReadStream(f).pipe(res); return RAW;
});
/* Transcreve sob pedido o áudio que o cliente mandou (botão "Transcrever áudio" no painel).
   Se já tinha transcrito automaticamente (Whisper configurado), devolve o texto que já
   existe em vez de gastar o Whisper de novo. */
POST('/api/media/:id/transcrever', async ({ params }) => {
  const m = q1('SELECT * FROM media WHERE id=?', +params.id);
  const f = arquivoDaMidia(m); if (!f) bad('Áudio não encontrado', 404);
  if (!/^audio\//i.test(m.mimetype || '')) bad('Isso não é um áudio');
  const linha = q1("SELECT text FROM inbox WHERE media_id=? AND direction='in'", m.id);
  if (linha && /^🎤\s*/.test(linha.text || '')) return { texto: linha.text.replace(/^🎤\s*/, '').trim() };
  if (!getS('whisper_url')) bad('Transcrição de áudio não está configurada (defina o endereço do Whisper nas Configurações)');
  let texto; try { texto = await transcreverBuffer(fs.readFileSync(f), m.mimetype); } catch (e) { bad('Não consegui falar com o Whisper: ' + e.message, 502); }
  if (!texto) bad('Não consegui entender o que foi dito nesse áudio');
  try { run("UPDATE inbox SET text=? WHERE media_id=? AND direction='in'", '🎤 ' + texto, m.id); emit({ type: 'inbox' }); } catch {}
  return { texto };
});
// estas 5 rotas de IA (listas e estado por conversa) ficavam sem filtro nenhum de acesso —
// um atendente restrito a um número conseguia ver/pausar/retomar a IA de QUALQUER outro número
// só sabendo o iid/phone (ou vendo tudo na lista), mesmo não tendo acesso àquela conexão. As de
// aprovar/descartar sugestão já tinham o filtro (via sugAcesso); faltava nas outras (bug
// corrigido em dez/2026).
const filtraPermitidas = (rows, me) => { const p = instsPermitidas(me); return p ? rows.filter(r => p.has(+r.instance_id)) : rows; };
GET('/api/ia/sugestoes', ({ me }) => filtraPermitidas(ia.sugestoes(), me));
// atendente só mexe em sugestão de número a que tem acesso (antes dava pra aprovar/descartar
// a de qualquer número sabendo o id)
const sugAcesso = (id, me) => { const s = q1('SELECT instance_id FROM ia_sugestoes WHERE id=?', id); if (s) getInstAcesso(s.instance_id, me); };
POST('/api/ia/sugestoes/:id/aprovar', ({ params, body, user, me }) => { sugAcesso(+params.id, me); return iaWrap(() => ia.aprovar(+params.id, body.texto, user)); });
POST('/api/ia/sugestoes/:id/descartar', ({ params, me }) => { sugAcesso(+params.id, me); return ia.descartar(+params.id); });
GET('/api/ia/conversas', ({ me }) => filtraPermitidas(ia.conversasIa(), me));
GET('/api/ia/conversas/:iid/:phone', ({ params, me }) => { getInstAcesso(+params.iid, me); return ia.iaState(+params.iid, params.phone); });
POST('/api/ia/conversas/:iid/:phone/pausar', ({ params, body, me }) => { getInstAcesso(+params.iid, me); ia.pausar(+params.iid, params.phone, Math.min(720, Math.max(1, +body.horas || 24))); return ia.iaState(+params.iid, params.phone); });
POST('/api/ia/conversas/:iid/:phone/retomar', ({ params, me }) => { getInstAcesso(+params.iid, me); ia.retomar(+params.iid, params.phone, true); return ia.iaState(+params.iid, params.phone); });

/* ---------- Instagram (não oficial) ---------- */
const igInst = id => { const i = need(getInst(id), 'Conta não encontrada'); if (i.channel !== 'instagram') bad('Essa conexão não é do Instagram', 400); return i; };
const igWrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof IgError) bad(e.message, e.code === 'bad_password' ? 401 : e.code === 'busy' ? 409 : 502); throw e; } };
GET('/api/ig/health', async () => igWrap(async () => { const r = await fetch(String(getS('ig_url')).replace(/\/+$/, '') + '/health', { headers: { 'x-api-key': getS('ig_key') }, signal: AbortSignal.timeout(8000) }).catch(e => bad(`Não foi possível alcançar o serviço do Instagram (${e.cause?.code || e.message})`, 502)); if (r.status === 401) bad('Chave do serviço do Instagram (IG_API_KEY) não confere', 502); const d = await r.json().catch(() => ({})); return { ok: !!d.ok, accounts: d.accounts || 0 }; }));
POST('/api/ig/accounts', async ({ body }) => igWrap(async () => {
  const username = handleOf(body.username); const pass = String(body.password || ''); if (!username) bad('Informe o usuário do Instagram'); if (!pass) bad('Informe a senha');
  if (q1('SELECT id FROM instances WHERE channel=? AND ig_user=?', 'instagram', username)) bad('Essa conta já está cadastrada');
  const proxy = String(body.proxy || '').trim(); if (proxy && !/^(https?|socks5h?):\/\//i.test(proxy)) bad('Proxy deve começar com http://, https:// ou socks5://');
  const name = `ig-${username.replace(/[^a-z0-9]/g, '')}-${crypto.randomBytes(2).toString('hex')}`; const label = String(body.label || '').trim().slice(0, 60) || '@' + username;
  const r = run("INSERT INTO instances(name,label,status,daily_limit,sent_day,created_at,channel,ig_user,ig_pass,ig_proxy) VALUES(?,?,?,?,?,?,'instagram',?,?,?)", name, label, 'connecting', Math.max(1, +body.daily_limit || 40), today(), Date.now(), username, encryptPass(pass), proxy || null);
  registerInstanceOwner(name, currentCompanyId(), 'instagram');
  const i = getInst(r.id); let login; try { login = await loginAccount(i, { password: pass, code: body.code }); } catch (e) { login = { status: 'error', message: e.message }; }
  emit({ type: 'instance' }); return { account: instView(getInst(r.id)), login };
}));
POST('/api/ig/accounts/:id/login', async ({ params, body }) => igWrap(async () => {
  const i = igInst(params.id); clearManual(i.id); if (body.password) run('UPDATE instances SET ig_pass=? WHERE id=?', encryptPass(String(body.password)), i.id);
  const login = await loginAccount(getInst(i.id), { password: body.password || undefined, code: body.code }); return { account: instView(getInst(i.id)), login };
}));
GET('/api/ig/accounts/:id/media', async ({ params }) => igWrap(async () => { const i = igInst(params.id); if (i.status !== 'open') bad('A conta está desconectada'); return await listMedia(i, 12); }));
const autoView = a => ({ ...a, active: !!a.active, instance_label: getInst(a.instance_id)?.label || '', ig_user: getInst(a.instance_id)?.ig_user || '', pending: q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status IN ('pending','sending')", a.campaign_id).n, sent: q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status IN ('sent','delivered','read')", a.campaign_id).n, failed: q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status='failed'", a.campaign_id).n });
GET('/api/ig/accounts/:id/me', async ({ params }) => igWrap(async () => { const i = igInst(params.id); if (i.status !== 'open') bad('A conta está desconectada'); const m = await igMe(i); return { ...m, username: i.ig_user, daily_limit: i.daily_limit }; }));

/* ---------- Messenger (NÃO OFICIAL, API privada do Facebook) ---------- */
const msnInst = id => { const i = need(getInst(id), 'Conta não encontrada'); if ((i.channel || '') !== 'messenger') bad('Essa conexão não é do Messenger', 400); return i; };
const msnWrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof MsnError) bad(e.message, e.status || 502); throw e; } };
GET('/api/msn/health', async () => msnWrap(async () => { const r = await fetch(String(getS('msn_url')).replace(/\/+$/, '') + '/health', { headers: { 'x-api-key': getS('msn_key') }, signal: AbortSignal.timeout(8000) }).catch(e => bad(`Não foi possível alcançar o serviço do Messenger (${e.cause?.code || e.message})`, 502)); if (r.status === 401) bad('Chave do serviço do Messenger (MSN_API_KEY) não confere', 502); const d = await r.json().catch(() => ({})); return { ok: !!d.ok, accounts: d.accounts || 0 }; }));
POST('/api/msn/accounts', async ({ body }) => msnWrap(async () => {
  const email = String(body.email || '').trim(); const pass = String(body.password || ''); const cookie = String(body.cookie || '').trim();
  if (!email && !cookie) bad('Informe o e-mail da conta ou o cookie da sessão');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad('E-mail inválido');
  if (q1('SELECT id FROM instances WHERE channel=? AND msn_email=?', 'messenger', email)) bad('Essa conta já está cadastrada');
  const proxy = String(body.proxy || '').trim(); if (proxy && !/^(https?|socks5h?):\/\//i.test(proxy)) bad('Proxy deve começar com http://, https:// ou socks5://');
  const name = `msn-${(email || 'conta').replace(/[^a-z0-9]/g, '').slice(0, 20) || 'conta'}-${crypto.randomBytes(2).toString('hex')}`;
  const label = String(body.label || '').trim().slice(0, 60) || email || 'Messenger';
  const r = run("INSERT INTO instances(name,label,status,daily_limit,sent_day,created_at,channel,msn_email,msn_pass,msn_cookie,msn_proxy) VALUES(?,?,?,?,?,?,'messenger',?,?,?,?)",
    name, label, 'connecting', Math.max(1, +body.daily_limit || 40), today(), Date.now(), email || null, pass ? encryptMsn(pass) : null, cookie ? encryptMsn(cookie) : null, proxy || null);
  registerInstanceOwner(name, currentCompanyId(), 'messenger');
  const i = getInst(r.id); let login; try { login = await msnLogin(i, { password: pass || undefined, cookie: cookie || undefined }); } catch (e) { login = { status: 'error', message: e.message }; }
  emit({ type: 'instance' }); return { account: instView(getInst(r.id)), login };
}));
POST('/api/msn/accounts/:id/login', async ({ params, body }) => msnWrap(async () => {
  const i = msnInst(params.id); clearManualMsn(i.id);
  if (body.password) run('UPDATE instances SET msn_pass=? WHERE id=?', encryptMsn(String(body.password)), i.id);
  if (body.cookie) run('UPDATE instances SET msn_cookie=? WHERE id=?', encryptMsn(String(body.cookie)), i.id);
  const login = await msnLogin(getInst(i.id), { password: body.password || undefined, cookie: body.cookie || undefined });
  return { account: instView(getInst(i.id)), login };
}));
POST('/api/msn/accounts/:id/logout', async ({ params }) => msnWrap(async () => { const i = msnInst(params.id); await msnLogout(i); run("UPDATE instances SET status='close', note='Sessão encerrada' WHERE id=?", i.id); emit({ type: 'instance' }); return { ok: true }; }));
GET('/api/msn/accounts/:id/me', async ({ params }) => msnWrap(async () => { const i = msnInst(params.id); if (i.status !== 'open') bad('A conta está desconectada'); const m = await msnMe(i); return { ...m, email: i.msn_email }; }));
// mensagem automática do painel do Messenger (não passa pela IA/Atendimento — ver lib/msn.js)
const msnAutoView = () => ({ on: getS('msn_auto_on') === '1', message: getS('msn_auto_msg') || '', hours: numS('msn_auto_horas', 12) });
GET('/api/msn/auto', () => msnAutoView());
PUT('/api/msn/auto', ({ body }) => {
  const msg = String(body.message || '').trim().slice(0, 2000);
  // antes "0 || 12" fazia "0 hora" (responder sempre, sem esperar) virar 12 por engano — agora só cai em 12 quando vier vazio/inválido mesmo
  const horas = Math.max(0, Math.min(168, Number.isFinite(+body.hours) ? +body.hours : 12));
  if (body.on && !msg) bad('Escreva a mensagem automática antes de ativar');
  setS('msn_auto_on', body.on ? '1' : '0'); setS('msn_auto_msg', msg); setS('msn_auto_horas', String(horas));
  return msnAutoView();
});
const fjView = j => ({ ...j, ig_user: getInst(j.instance_id)?.ig_user || '', list_name: q1('SELECT name FROM lists WHERE id=?', j.list_id)?.name || '' });
GET('/api/ig/follow-jobs', () => q('SELECT * FROM ig_jobs ORDER BY id DESC LIMIT 20').map(fjView));
GET('/api/ig/follow-jobs/:id', ({ params }) => fjView(need(q1('SELECT * FROM ig_jobs WHERE id=?', params.id), 'Importação não encontrada')));
POST('/api/ig/accounts/:id/followers', async ({ params, body }) => igWrap(async () => {
  const i = igInst(params.id); if (i.status !== 'open') bad('A conta está desconectada. Entre de novo antes de importar.');
  if (q1("SELECT id FROM ig_jobs WHERE instance_id=? AND status IN ('running','waiting')", i.id)) bad('Já existe uma importação de seguidores em andamento nesta conta', 409);
  let lid = +body.list_id;
  if (!lid) { const n = String(body.list_name || '').trim(); if (!n) bad('Escolha uma lista ou dê um nome para a nova'); lid = run('INSERT INTO lists(name,created_at,channel) VALUES(?,?,?)', n.slice(0, 80), Date.now(), 'instagram').id; }
  else need(q1("SELECT id FROM lists WHERE id=? AND channel='instagram'", lid), 'Lista do Instagram não encontrada');
  return fjView(startFollowJob(i, { limit: Math.min(100000, Math.max(0, Math.floor(+body.limit || 0))), listId: lid, skipSent: body.skip_sent !== false }));
}));
POST('/api/ig/follow-jobs/:id/cancel', ({ params }) => { need(q1('SELECT id FROM ig_jobs WHERE id=?', params.id), 'Importação não encontrada'); cancelFollowJob(params.id); return { ok: true }; });
POST('/api/ig/follow-jobs/:id/resume', ({ params }) => { need(q1('SELECT id FROM ig_jobs WHERE id=?', params.id), 'Importação não encontrada'); return fjView(resumeFollowJob(+params.id)); });
GET('/api/ig/automations', () => q('SELECT * FROM ig_automations ORDER BY id DESC').map(autoView));
POST('/api/ig/automations', async ({ body }) => igWrap(async () => {
  const i = igInst(body.instance_id); const type = body.type === 'like' ? 'like' : 'comment'; const message = String(body.message || '').trim(); if (!message) bad('Escreva a mensagem que será enviada');
  let pk = null, label = 'Últimas 5 publicações';
  if (body.media_url) { if (i.status !== 'open') bad('Conecte a conta para escolher uma publicação'); pk = (await resolveUrl(i, String(body.media_url).trim())).pk; label = String(body.media_url).trim().slice(0, 120); }
  else if (body.media_pk) { pk = String(body.media_pk); label = String(body.media_label || ('Publicação ' + pk)).slice(0, 120); }
  const MIND = +process.env.IG_MIN_DELAY || 20; let dmin = Math.max(MIND, +body.delay_min || 40), dmax = Math.max(MIND, +body.delay_max || 120); if (dmin > dmax) [dmin, dmax] = [dmax, dmin];
  const name = String(body.name || '').trim().slice(0, 80) || (type === 'comment' ? 'Comentário → DM' : 'Curtida → DM');
  const id = createAutomation(i, { type, name, media_pk: pk, media_label: label, keyword: type === 'comment' ? String(body.keyword || '').trim().slice(0, 200) : '', message, active: body.active !== false, delay_min: dmin, delay_max: dmax, window_start: Math.min(23, Math.max(0, +(body.window_start ?? 8))), window_end: Math.min(24, Math.max(1, +(body.window_end ?? 22))) });
  log('info', 'automação', `Automação “${name}” criada para @${i.ig_user}`); emit({ type: 'campaign' }); return autoView(q1('SELECT * FROM ig_automations WHERE id=?', id));
}));
PATCH('/api/ig/automations/:id', ({ params, body }) => {
  const a = need(q1('SELECT * FROM ig_automations WHERE id=?', params.id), 'Automação não encontrada');
  const active = body.active === undefined ? a.active : (body.active ? 1 : 0), message = body.message === undefined ? a.message : String(body.message).trim(), kw = body.keyword === undefined ? a.keyword : String(body.keyword).trim().slice(0, 200);
  if (!message) bad('A mensagem não pode ficar vazia');
  run('UPDATE ig_automations SET active=?, message=?, keyword=?, name=? WHERE id=?', active, message, kw, body.name === undefined ? a.name : String(body.name).trim().slice(0, 80), a.id);
  run("UPDATE campaigns SET message=?, status=CASE WHEN ?=1 THEN 'running' ELSE 'paused' END WHERE id=?", message, active, a.campaign_id);
  emit({ type: 'campaign' }); return autoView(q1('SELECT * FROM ig_automations WHERE id=?', a.id));
});
DEL('/api/ig/automations/:id', ({ params }) => { const a = need(q1('SELECT * FROM ig_automations WHERE id=?', params.id), 'Automação não encontrada'); run('DELETE FROM campaigns WHERE id=?', a.campaign_id); run('DELETE FROM ig_automations WHERE id=?', a.id); emit({ type: 'campaign' }); return { ok: true }; });
GET('/api/ig/automations/:id/messages', ({ params, query }) => { const a = need(q1('SELECT * FROM ig_automations WHERE id=?', params.id), 'Automação não encontrada'); return q(`SELECT m.id, m.handle, m.name, m.status, m.error, m.sent_at, m.text FROM messages m WHERE m.campaign_id=? ORDER BY m.id DESC LIMIT ?`, a.campaign_id, Math.min(200, +query.limit || 50)); });

/* ---------- logs, configurações, upload ---------- */
GET('/api/logs', ({ query }) => q('SELECT * FROM logs ORDER BY id DESC LIMIT ?', Math.min(500, +query.limit || 100)));
const soDonaDoServidor = () => { if (!donaDoServidor()) bad('Isso é configurado por quem administra o servidor.', 403); };
const settingsView = () => { const s = allS(), k = s.evolution_key || '', g = s.google_maps_key || ''; const empresa = getCompanyById(currentCompanyId()); const o = { ...s, evolution_key_set: !!k, evolution_key_hint: k ? '••••' + k.slice(-4) : '', google_maps_key_set: !!g, google_maps_key_hint: g ? '••••' + g.slice(-4) : '', webhook_url: webhookUrl().replace(/k=.*/, 'k=' + s.webhook_secret), meu_slug: empresa.slug, meu_dominio: `${empresa.slug}.${PANEL_DOMAIN}`, dona_do_servidor: donaDoServidor() }; o.ig_key_set = !!s.ig_key; o.msn_key_set = !!s.msn_key; delete o.ig_key; delete o.msn_key; delete o.secret_key; delete o.evolution_key; delete o.google_maps_key; delete o.jwt_secret; delete o.webhook_secret; delete o.crm_token; for (const k of Object.keys(o)) if (/^(ia_|ollama_|crm_)/.test(k)) delete o[k]; return o; };
GET('/api/settings', ({ req }) => ({ ...settingsView(), ip_atual: clientIp(req) }));
const SET_KEYS = ['ig_url', 'msn_url', 'evolution_url', 'public_url', 'default_country', 'timezone', 'optout_keywords', 'optout_reply', 'delay_min', 'delay_max', 'batch_size', 'batch_pause', 'daily_limit', 'window_start', 'window_end', 'assinatura_texto', 'fora_horario_msg', 'pesquisa_msg', 'pesquisa_agradecimento'];
// Cada linha: um IPv4 sozinho (200.150.10.5) ou faixa CIDR (200.150.10.0/24); IPv6 também passa
// (bate só por igualdade exata, sem faixa — ver ipNaFaixa).
const IP_OK = /^((\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?|[0-9a-fA-F:]+)$/;
PUT('/api/settings', async ({ body }) => {
  const before = getS('evolution_url') + getS('public_url') + getS('evolution_key');
  for (const k of SET_KEYS) if (body[k] !== undefined && (!ehInfra(k) || donaDoServidor())) { const v = String(body[k]).trim(); if (/^(delay|batch|daily|window)/.test(k) && !/^\d+$/.test(v)) bad(`Valor inválido em ${k}`); setS(k, v); }
  if (body.assinatura_on !== undefined) setS('assinatura_on', body.assinatura_on ? '1' : '0');
  if (body.ip_restrito_lista !== undefined) {
    const linhas = String(body.ip_restrito_lista).split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    for (const l of linhas) if (!IP_OK.test(l)) bad(`IP ou faixa inválida: "${l}" (use algo como 200.150.10.5 ou 200.150.10.0/24)`);
    setS('ip_restrito_lista', linhas.join('\n'));
  }
  if (body.ip_restrito_on !== undefined) {
    if (body.ip_restrito_on && !String(getS('ip_restrito_lista') || (body.ip_restrito_lista || '')).trim()) bad('Adicione ao menos um IP liberado antes de ligar a restrição (senão ninguém consegue mais entrar, nem você).');
    setS('ip_restrito_on', body.ip_restrito_on ? '1' : '0');
  }
  if (body.sla_alerta_min !== undefined) setS('sla_alerta_min', String(Math.max(1, Math.min(180, +body.sla_alerta_min || 15))));
  if (body.distribuicao_on !== undefined) setS('distribuicao_on', body.distribuicao_on ? '1' : '0');
  if (body.fora_horario_on !== undefined) setS('fora_horario_on', body.fora_horario_on ? '1' : '0');
  // Number.isFinite (não "+valor || padrão"): "0h" é uma hora de verdade, não pode virar o padrão por engano (mesmo erro que já corrigimos no "0 horas" do Messenger)
  if (body.horario_aten_inicio !== undefined) setS('horario_aten_inicio', String(Math.max(0, Math.min(23, Number.isFinite(+body.horario_aten_inicio) ? +body.horario_aten_inicio : 8))));
  if (body.horario_aten_fim !== undefined) setS('horario_aten_fim', String(Math.max(1, Math.min(24, Number.isFinite(+body.horario_aten_fim) ? +body.horario_aten_fim : 20))));
  if (body.fora_horario_cooldown_h !== undefined) setS('fora_horario_cooldown_h', String(Math.max(1, Math.min(72, Number.isFinite(+body.fora_horario_cooldown_h) ? +body.fora_horario_cooldown_h : 6))));
  if (body.pesquisa_on !== undefined) setS('pesquisa_on', body.pesquisa_on ? '1' : '0');
  if (body.evolution_key && donaDoServidor()) setS('evolution_key', String(body.evolution_key).trim());
  if (body.ig_key && donaDoServidor()) setS('ig_key', String(body.ig_key).trim());
  if (body.msn_key && donaDoServidor()) setS('msn_key', String(body.msn_key).trim());
  if (body.google_maps_key) setS('google_maps_key', String(body.google_maps_key).trim());
  if (before !== getS('evolution_url') + getS('public_url') + getS('evolution_key')) for (const i of q('SELECT name FROM instances')) setWebhook(i.name);
  return settingsView();
});
POST('/api/settings/test', async ({ body }) => {
  soDonaDoServidor();   // mandava a chave da Evolution para o endereço que viesse no pedido
  const url = String(body.evolution_url || getS('evolution_url')).replace(/\/+$/, ''), key = body.evolution_key || getS('evolution_key');
  let version = ''; try { const r = await fetch(url + '/', { signal: AbortSignal.timeout(10000) }); version = (await r.json())?.version || ''; } catch (e) { bad(`Não foi possível alcançar ${url} (${e.cause?.code || e.message})`, 502); }
  try { const d = await evo('GET', '/instance/fetchInstances', undefined, 15000, { url, key }); return { version, instances: Array.isArray(d) ? d.length : 0 }; } catch (e) { bad(e.message, 502); }
});
// Troca o endereço (subdomínio) da própria empresa — ex.: a "default" veio com um endereço
// gerado a partir do nome dela, e pode trocar por outro aqui se quiser.
PUT('/api/settings/dominio', ({ body }) => {
  const desejado = String(body.slug || '').trim(); if (!desejado) bad('Informe o novo endereço');
  try { renameCompanySlug(currentCompanyId(), desejado); } catch (e) { bad(e.message); }
  return settingsView();
});
const EXT = { jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', mp4: 'video', mov: 'video', webm: 'video', weba: 'audio', mp3: 'audio', ogg: 'audio', opus: 'audio', m4a: 'audio', wav: 'audio', pdf: 'document', doc: 'document', docx: 'document', xls: 'document', xlsx: 'document', csv: 'document', txt: 'document', zip: 'document' };
POST('/api/upload', async ({ req }) => {
  const name = path.basename(decodeURIComponent(String(req.headers['x-filename'] || 'arquivo'))).replace(/[^\w.\- ]+/g, '_').slice(-80) || 'arquivo';
  const ext = name.split('.').pop().toLowerCase(); if (!EXT[ext]) bad('Tipo de arquivo não permitido');
  const buf = await readBody(req, 64e6); if (!buf.length) bad('Arquivo vazio');
  const file = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`; fs.writeFileSync(path.join(pastaUploads(), file), buf);
  return { url: '/uploads/' + file, type: EXT[ext], name, mimetype: String(req.headers['content-type'] || 'application/octet-stream').split(';')[0] };
}, { raw: true });

/* ---------- buscar empresas (Google Maps) ---------- */
POST('/api/settings/test-maps', async ({ body }) => {
  try { await testKey(String(body.google_maps_key || getS('google_maps_key')).trim()); return { ok: true }; } catch (e) { bad(e.message, 502); }
});
POST('/api/maps/search', ({ body }) => {
  if (!getS('google_maps_key')) bad('Cadastre a chave do Google Maps em Configurações antes de buscar.');
  const query = String(body.query || '').trim().slice(0, 100), location = String(body.location || '').trim().slice(0, 120);
  if (!query) bad('Informe o tipo de empresa (ex.: papelarias)'); if (!location) bad('Informe a cidade (ex.: Campinas, SP)');
  const limit = Math.min(5000, Math.max(0, Math.floor(+body.limit || 0))), maxReq = Math.min(1000, Math.max(5, Math.floor(+body.max_requests || 120)));
  const r = run('INSERT INTO maps_jobs(query,location,limit_n,only_phone,status,max_requests,created_at) VALUES(?,?,?,?,?,?,?)', query, location, limit, body.only_phone === false ? 0 : 1, 'running', maxReq, Date.now());
  log('info', 'maps', `Busca iniciada: “${query}” em ${location} (${limit || 'todos'})`); startJob(r.id); return q1('SELECT * FROM maps_jobs WHERE id=?', r.id);
});
GET('/api/maps/jobs', () => q('SELECT * FROM maps_jobs ORDER BY id DESC LIMIT 50'));
GET('/api/maps/jobs/:id', ({ params }) => ({ job: need(q1('SELECT * FROM maps_jobs WHERE id=?', params.id), 'Busca não encontrada'), leads: q('SELECT * FROM maps_leads WHERE job_id=? ORDER BY mobile DESC, id LIMIT 5000', params.id) }));
POST('/api/maps/jobs/:id/cancel', ({ params }) => { cancelJob(params.id); return { ok: true }; });
DEL('/api/maps/jobs/:id', ({ params }) => { cancelJob(params.id); run('DELETE FROM maps_jobs WHERE id=?', params.id); emit({ type: 'maps' }); return { ok: true }; });
POST('/api/maps/jobs/:id/import', ({ params, body }) => {
  need(q1('SELECT id FROM maps_jobs WHERE id=?', params.id), 'Busca não encontrada'); let listId = +body.list_id;
  if (!listId) { const n = String(body.new_list_name || '').trim(); if (!n) bad('Escolha uma lista ou dê um nome para a nova'); listId = run('INSERT INTO lists(name,created_at) VALUES(?,?)', n.slice(0, 80), Date.now()).id; }
  else need(q1('SELECT id FROM lists WHERE id=?', listId), 'Lista não encontrada');
  const r = importLeads(+params.id, { listId, ids: Array.isArray(body.ids) ? body.ids : null }); let validation = null;
  if (body.validate && r.added) { const inst = q("SELECT * FROM instances WHERE status='open' AND enabled=1 LIMIT 1")[0]; validation = inst ? startValidation(listId, inst) : { started: false, reason: 'Nenhum número conectado para validar' }; }
  log('info', 'maps', `${r.added} empresas importadas para a lista #${listId}`); return { ...r, list_id: listId, validation };
});
GET('/api/events', ({ res, req }) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n'); addClient(res); return RAW;
});
const RAW = Symbol('raw');
// o que um atendente (não-admin) pode usar
const TEAM_RULES = [[/^\/api\/(me(\/avatar(\/remover)?)?|password|events|perfis)$/, 'ANY'], [/^\/api\/atendimento(\/|$)/, 'ANY'], [/^\/api\/conversations(\/|$)/, 'ANY'],
  [/^\/api\/ia\/(sugestoes|conversas)(\/|$)/, 'ANY'], [/^\/api\/templates$/, 'GET'], [/^\/api\/ia\/nome$/, 'GET'], [/^\/api\/avatar(\/|$)/, 'GET']];
const TEAM_OK = (m, p) => TEAM_RULES.some(([re, mm]) => re.test(p) && (mm === 'ANY' || mm === m));
GET('/api/ia/nome', () => ({ nome: getS('ia_nome') || 'Estela' }));

/* ---------- servidor HTTP ---------- */
const MIME = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', json: 'application/json',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', weba: 'audio/webm', pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain', zip: 'application/zip' };
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" };

// IP de quem fez a requisição. O zapflow nunca recebe conexão direta de fora: ou passa pelo
// nginx-proxy (acesso normal, pelo domínio) — que grava o IP de verdade em X-Forwarded-For,
// sempre no ÚLTIMO endereço da lista (um cliente mal-intencionado pode inventar um X-Forwarded-For
// próprio, mas o nginx-proxy sempre ACRESCENTA o IP real dele no final, por isso pegamos o
// último, nunca o primeiro) — ou pelo túnel de acesso remoto opcional (Cloudflare), que manda o
// IP de verdade em Cf-Connecting-Ip. Sem nenhum dos dois (ex.: rodando sem Docker, local), cai
// pro endereço do socket mesmo.
// Cf-Connecting-Ip só pode ser confiado quando a conexão chegou de verdade pelo container do
// túnel (zapflow_tunnel) — senão qualquer um de fora, batendo direto no domínio público (sem
// passar pelo Cloudflare de verdade), inventa esse cabeçalho na mão com o IP do escritório e
// fura a restrição de IP inteira, inclusive a liberação de admin. A porta do zapflow só é
// alcançável de dentro da rede do Docker (127.0.0.1 + os dois containers de entrada), então o
// IP que o socket mostra (req.socket.remoteAddress) nunca pode ser forjado por quem está de
// fora — só confiamos no cabeçalho se esse IP bater com o do container do túnel agora mesmo.
let tunnelIps = new Set();
function atualizarIpsTunel() {
  dns.resolve4('zapflow_tunnel', (err, addrs) => { if (!err && addrs && addrs.length) tunnelIps = new Set(addrs); });
}
atualizarIpsTunel();
setInterval(atualizarIpsTunel, 30000).unref();

function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (cf) {
    const peer = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (tunnelIps.has(peer)) return String(cf).trim();
    // cabeçalho presente mas quem conectou não foi o container do túnel: ignora (forjado)
  }
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  if (xff.length) return xff[xff.length - 1];
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
/* Restrição de acesso por IP (por empresa, opcional — Configurações). Só aceita IPv4 (sozinho ou
   em faixa CIDR, tipo 200.150.10.0/24); outra coisa (IPv6, por exemplo) só bate por igualdade
   exata — sem suporte a faixa CIDR em IPv6 por enquanto. */
function ipNaFaixa(ip, faixa) {
  ip = String(ip || '').replace(/^::ffff:/, ''); faixa = String(faixa || '').trim();
  if (!ip || !faixa) return false;
  if (!faixa.includes('/')) return ip === faixa;
  const [base, bitsStr] = faixa.split('/'); const bits = +bitsStr;
  const a = base.split('.').map(Number), b = ip.split('.').map(Number);
  if (a.length !== 4 || b.length !== 4 || a.some(Number.isNaN) || b.some(Number.isNaN) || !(bits >= 0 && bits <= 32)) return false;
  const toInt = o => ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
  return (toInt(a) & mask) === (toInt(b) & mask);
}
// Endereços que continuam acessíveis mesmo com a restrição de IP ligada, pra todo mundo —
// não dependem de saber quem é admin ou atendente (isso só dá pra saber depois do login):
// a Evolution (webhook) chama sempre pela rede interna do Docker, nunca do IP do escritório;
// o cadastro de empresa nova é público, por definição; a landing pública (marketing, domínio
// principal) não é "o painel" de ninguém; e a casca do app (telinha "quem está atendendo?" +
// o próprio login) precisa carregar pra QUALQUER UM poder tentar entrar — é só depois do
// login que a gente sabe se quem chegou é admin (sem trava nenhuma) ou atendente (preso ao
// IP: ver a checagem de papel logo abaixo, e o próprio POST /api/login, que faz a checagem
// final depois de validar a senha).
const CASCA_DO_APP = new Set(['/', '/app.css', '/app.js', '/qr.js', '/demo.js']);
const bypassaRestricaoIp = (p, method, apexPublico) => (p === '/webhook/evolution' && method === 'POST') || (p === '/api/empresas' && method === 'POST') || (apexPublico && (p === '/' || p === '/landing.js'))
  || (!apexPublico && CASCA_DO_APP.has(p) && (method === 'GET' || method === 'HEAD')) || (p === '/api/perfis' && method === 'GET') || (p === '/api/login' && method === 'POST') || (p.startsWith('/avatars/') && (method === 'GET' || method === 'HEAD'));
// Pro resto (qualquer outra rota autenticada, inclusive /uploads/): resolve o papel de quem tá
// mandando a requisição a partir do token — admin nunca é bloqueado por IP, de lugar nenhum;
// atendente só passa se o IP bater na lista liberada (igual antes). Sem token válido nenhum
// (ninguém logado ainda, ou token velho/inválido), trata como se não fosse admin.
function ehAdminPeloToken(req, url) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('token');
  if (!tok) return false;
  const username = verifyToken(tok);
  if (!username) return false;
  const u = q1("SELECT role FROM users WHERE username=? AND ativo=1", username);
  return !!u && (u.role || 'admin') === 'admin';
}

async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://x'); const p = url.pathname;
  const cf = req.headers['cf-connecting-ip']; const remoto = !!cf;               // veio pelo acesso remoto (Cloudflare Tunnel)
  const ip = clientIp(req);
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  try {
    if (p === '/webhook/evolution' && req.method === 'POST') {
      // A Evolution sempre chama esse endereço pelo nome interno do Docker (não por um
      // subdomínio de empresa), então a empresa "atual" já resolvida pelo Host não serve aqui
      // — tem que descobrir de qual empresa é a CONEXÃO (campo "instance" do corpo) e trocar
      // de contexto pra ela antes de checar a chave e processar o evento.
      const body = JSON.parse((await readBody(req, 30e6)).toString() || '{}');
      const rawName = body.instance || body.instanceName || body.data?.instance || body.data?.instanceName;
      const name = typeof rawName === 'string' ? rawName : rawName?.instanceName;
      let companyId = name ? instanceIndexOf(name) : null;
      // Falha grave corrigida (30/dez/2026): enquanto a empresa "default" virava fantasma a
      // cada reinício (ver tenancy.js, commit 2e6da5e), toda conexão criada nesse meio tempo
      // ficou registrada no instance_index apontando pra uma dessas fantasmas — empresa que
      // existe (não é null), mas está vazia, sem a conexão de verdade nela. A checagem antiga
      // só confirmava "existe == null?" e, se não fosse null, confiava cegamente; nunca
      // confirmava que a conexão realmente está lá. Resultado: TODO evento da Evolution (menor
      // ou maior, inclusive mensagem recebida de verdade) ia pra empresa fantasma errada,
      // handleWebhook não achava a conexão lá dentro e descartava o evento, pra sempre, em
      // silêncio — mesmo com o índice "preenchido". Agora sempre confere se a conexão está
      // mesmo na empresa que o índice aponta; se não estiver (índice velho) ou não tiver índice
      // nenhum, procura em TODAS as empresas qual é a dona de verdade e já conserta o índice
      // sozinha — sem precisar reiniciar nada nem mexer a mão no banco.
      if (name && companyId != null && !withCompany(companyId, () => q1('SELECT 1 FROM instances WHERE name=?', name))) companyId = null;
      if (name && companyId == null) {
        for (const c of listCompanies()) {
          if (c.status !== 'ativa') continue;
          if (withCompany(c.id, () => q1('SELECT 1 FROM instances WHERE name=?', name))) { companyId = c.id; break; }
        }
        if (companyId != null) {
          registerInstanceOwner(name, companyId, 'whatsapp');
          log('info', 'webhook', `Conexão "${name}" estava com o índice de empresa desatualizado — corrigido sozinho.`);
        }
      }
      // Sem nome de conexão, ou conexão de nenhuma empresa conhecida: não dá pra saber a chave
      // certa pra conferir. Em vez de aceitar de qualquer jeito (o que deixaria essa rota aberta
      // pra qualquer um sem chave nenhuma), confere pela chave da empresa "default" — é o mesmo
      // comportamento de antes do multi-empresa existir, só que como um fallback.
      withCompany(companyId ?? DEFAULT_COMPANY_ID, () => {
        const k = url.searchParams.get('k') || '', real = getS('webhook_secret');
        if (k.length !== real.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(real))) {
          // Falha grave corrigida (30/dez/2026): a única tentativa de regravar o webhook (6s
          // depois do boot, uma vez só) podia perder a corrida se a Evolution ainda não tivesse
          // terminado de subir naquele momento — e aí ficava recusando TODA mensagem recebida
          // (silenciosamente, sem erro nenhum pro dono) até o próximo reinício dar sorte na
          // corrida. Agora, toda vez que a chave não bate, já tenta regravar o webhook certo
          // sozinha (em segundo plano, sem atrasar a resposta) — se a Evolution estiver no ar,
          // a PRÓXIMA mensagem já chega certinha, sem precisar reiniciar nada manualmente.
          if (name) setWebhook(name).catch(() => {});
          logOnce('wh401', 'warn', 'webhook', 'Webhook recusado: a chave não confere. A Evolution está mandando para um endereço/chave antigo — regravando sozinha agora.');
          return json(res, 401, { error: 'unauthorized' });
        }
        if (companyId == null) {
          if (name) logOnce('inst:' + name, 'warn', 'webhook', `Chegou evento de uma conexão que o ZapFlow não conhece: "${name}"`);
          res.writeHead(200).end('ok'); return;
        }
        res.writeHead(200).end('ok');
        handleWebhook(body).catch(e => log('error', 'webhook', e.message));
      });
      return;
    }
    // foto de perfil: diferente do /uploads (conversa, privado), essa é servida SEM login —
    // precisa aparecer na telinha "quem está atendendo?" antes da pessoa entrar.
    if (p.startsWith('/avatars/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const f = arquivoDa(pastaAvatares(), decodeURIComponent(p.slice('/avatars/'.length)));
      if (!f) return json(res, 404, { error: 'Não encontrado' });
      res.writeHead(200, { 'Content-Type': MIME[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' });
      if (req.method === 'HEAD') return res.end(); fs.createReadStream(f).pipe(res); return;
    }
    // arquivo enviado pela equipe/IA (foto, áudio, documento) — guardado na pasta de uploads da empresa, fora da pasta pública,
    // e servido aqui só pra quem está logado (mesmo esquema do /api/media/:id, token na querystring porque é
    // usado em <img>/<audio>/<a>, que não mandam cabeçalho Authorization).
    if (p.startsWith('/uploads/') && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!verifyToken(url.searchParams.get('token') || '')) return json(res, 401, { error: 'Não autorizado' });
      const f = arquivoDa(pastaUploads(), decodeURIComponent(p.slice('/uploads/'.length)));
      if (!f) return json(res, 404, { error: 'Arquivo não encontrado' });
      res.writeHead(200, { 'Content-Type': MIME[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' });
      if (req.method === 'HEAD') return res.end(); fs.createReadStream(f).pipe(res); return;
    }
    if (p.startsWith('/api/')) {
      const r = routes.find(r => r.method === req.method && r.re.test(p));
      if (!r) return json(res, 404, { error: 'Rota não encontrada' });
      const m = p.match(r.re), params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let user = null;
      let me = null;
      if (!r.open) {
        const t = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('token'); user = verifyToken(t); if (!user) return json(res, 401, { error: 'Não autorizado' });
        me = q1('SELECT id, username, nome, role, avatar_url, instances FROM users WHERE username=?', user);
        if ((me.role || 'admin') !== 'admin' && !r.team && !TEAM_OK(req.method, p)) return json(res, 403, { error: 'Seu usuário não tem acesso a essa área' });
      }
      const body = (!r.raw && ['POST', 'PUT', 'PATCH'].includes(req.method)) ? (() => { return readBody(req).then(b => { try { return b.length ? JSON.parse(b.toString()) : {}; } catch { bad('JSON inválido'); } }); })() : {};
      const out = await r.h({ req, res, params, query: Object.fromEntries(url.searchParams), body: await body, user, me, ip, remoto });
      if (out === RAW) return; return json(res, 200, out ?? { ok: true });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método não permitido' });
    // Landing page de vendas só na raiz do domínio PRINCIPAL (meuzapflow.tech); o subdomínio
    // de cada empresa (<slug>.meuzapflow.tech) abre direto no painel/app (dez/2026).
    if (p === '/' && isApexPublico(req.headers.host)) { const l = path.join(PUBLIC, 'landing.html'); res.writeHead(200, { 'Content-Type': MIME.html, 'Cache-Control': 'no-cache' }); fs.createReadStream(l).pipe(res); return; }
    let f = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : p));
    if (!f.startsWith(PUBLIC) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[f.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    log('error', 'http', `${req.method} ${p}: ${e.stack || e.message}`); json(res, 500, { error: 'Erro interno: ' + e.message });
  }
}

const server = http.createServer((req, res) => {
  // Falha corrigida (01/jan/2027): um pedido com endereço inválido ("GET //") lançava erro aqui,
  // fora de qualquer try, e derrubava o sistema de TODAS as empresas. Nem precisava de login.
  let url; try { url = new URL(req.url, 'http://x'); decodeURIComponent(url.pathname); } catch { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end('{"error":"Endereço inválido"}'); }
  const company = resolveTenant(req.headers.host);
  if (!company) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'Empresa não encontrada' })); }
  if (company.status !== 'ativa') { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'Esta empresa está desativada' })); }
  // Vitrine pública (apex/www): só a landing, o script dela e o cadastro de empresa nova —
  // nada de painel, de ninguém, nem da "default". Qualquer outro caminho aqui é 404 na hora,
  // antes mesmo de entrar no contexto da empresa (não dá nem pra tentar "adivinhar" rota).
  // O script precisa estar liberado porque o CSP (abaixo, em HEADERS) bloqueia <script> inline
  // — sem isso o navegador baixa a landing mas não consegue nem carregar o JS dos modais.
  if (company.__apexPublico) {
    const liberado = (url.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) || (url.pathname === '/landing.js' && (req.method === 'GET' || req.method === 'HEAD')) || (url.pathname === '/api/empresas' && req.method === 'POST');
    if (!liberado) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'Página não encontrada. Para entrar, acesse o endereço da sua empresa (ex.: suaempresa.meuzapflow.tech).' })); }
  }
  withCompany(company.id, () => {
    // Restrição de acesso por IP (opcional, por empresa — Configurações). Fica de fora daqui
    // (não entra nem na tela de login) tudo que não for um dos endereços sempre liberados, E
    // quem não for admin (admin nunca é bloqueado, de lugar nenhum — só atendente fica preso
    // ao IP liberado).
    if (getS('ip_restrito_on') === '1') {
      if (!bypassaRestricaoIp(url.pathname, req.method, !!company.__apexPublico) && !ehAdminPeloToken(req, url)) {
        const ip = clientIp(req);
        const lista = String(getS('ip_restrito_lista') || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
        if (!lista.some(faixa => ipNaFaixa(ip, faixa))) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: 'Acesso bloqueado: esse endereço não está liberado para esta empresa.' }));
        }
      }
    }
    handleRequest(req, res);
  });
});

/* ---------- rotinas de fundo (todas por empresa — ver lib/tenancy.js:forEachCompany) ---------- */
async function pollEmpresa() { for (const i of q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp'")) { await refreshInstance(i); } }
async function poll() { await forEachCompanyAsync(pollEmpresa); }
conferirEmpresas();
server.listen(PORT, () => {
  console.log(`\n  ZapFlow ${VERSION} no ar → http://localhost:${PORT}\n  Evolution: ${getS('evolution_url')}   Dados: ${DATA_DIR}\n`);
  recoverJobs(); startWorker(); startIg(); startMsn(); iniciarSaude(); iniciarDisco(); iniciarBackup(); setTimeout(() => poll().catch(() => {}), 4000); setInterval(() => poll().catch(() => {}), 30000);
  // Re-registra o webhook de todas as conexões, de cada empresa. Se o banco do ZapFlow foi
  // restaurado (a chave muda), se o endereço público mudou ou se a instância foi recriada na
  // Evolution, o webhook gravado deixa de valer — e aí as mensagens recebidas param de chegar sem
  // nenhum aviso em lugar nenhum.
  // Falha grave corrigida (30/dez/2026): UMA tentativa só, 6s depois do boot, podia perder a
  // corrida se a Evolution ainda estivesse subindo nesse momento (acontece de vez em quando,
  // sobretudo logo depois de um deploy) — e aí ficava com o webhook desatualizado até alguém
  // notar que as mensagens pararam de chegar. Repete em vários instantes (idempotente: regravar
  // de novo não tem efeito colateral) até cobrir uma subida lenta da Evolution. Some com isso a
  // regravação automática que agora acontece assim que uma chave errada é recusada (ver
  // /webhook/evolution acima) — as duas juntas cobrem tanto o boot quanto qualquer falha depois.
  const regravarWebhooks = () => forEachCompany(() => { for (const i of q("SELECT name FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp'")) setWebhook(i.name); });
  for (const ms of [6000, 15000, 30000, 60000]) setTimeout(regravarWebhooks, ms);
  // Vigia da sessão do WhatsApp: se a conexão cair 3x em uma hora, o problema é a sessão "zombie"
  // do Baileys (as mensagens param de chegar, mas o painel continua dizendo "conectado").
  // O vigia reinicia a sessão para abrir um socket novo — uma vez pra cada empresa.
  setInterval(() => forEachCompanyAsync(() => vigiarSessao().catch(() => {})), 5 * 60e3);
});
process.on('unhandledRejection', e => log('error', 'processo', String(e?.stack || e)));
// Um erro solto não pode derrubar o atendimento de todas as empresas. Registra e segue; se virar
// enxurrada é porque o processo não está bem, aí sim sai e o Docker sobe um novo.
let erros = [];
process.on('uncaughtException', e => {
  const t = Date.now(); erros = [...erros.filter(x => t - x < 60e3), t];
  try { log('error', 'processo', 'Erro não tratado: ' + String(e?.stack || e)); } catch { console.error(e); }
  if (erros.length > 30 || ['EADDRINUSE', 'EACCES', 'ERR_SERVER_ALREADY_LISTEN'].includes(e?.code)) process.exit(1);
});
process.on('SIGTERM', () => { server.close(); process.exit(0); });
