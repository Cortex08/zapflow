// Operações sobre conexões (instâncias) da Evolution + envio de mensagens.
import fs from 'node:fs';
import path from 'node:path';
import { q, q1, run, getS, pastaUploads, registerSchema } from './db.js';
import { garantirPublico } from './rede.js';
import { evo, EvoError } from './evo.js';
import { log, emit } from './bus.js';
import { enc, today, altPhoneNine } from './util.js';
import { db } from './db.js';
import { currentCompanyId } from './tenancy.js';
const chipEv = (iid, tipo) => { try { db.prepare('INSERT INTO chip_eventos(instance_id,tipo,ts) VALUES(?,?,?)').run(iid, tipo, Date.now()); if (tipo === 'conectou') db.prepare('UPDATE instances SET primeira_conexao=? WHERE id=? AND COALESCE(primeira_conexao,0)=0').run(Date.now(), iid); } catch {} };

export const EVENTS = ['QRCODE_UPDATED', 'CONNECTION_UPDATE', 'MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'SEND_MESSAGE', 'LABELS_EDIT', 'LABELS_ASSOCIATION', 'PRESENCE_UPDATE'];
export const webhookUrl = () => `${getS('public_url').replace(/\/+$/, '')}/webhook/evolution?k=${getS('webhook_secret')}`;
export const getInst = id => q1('SELECT * FROM instances WHERE id=?', id);

export async function setWebhook(name) {
  try { await evo('POST', '/webhook/set/' + enc(name), { webhook: { enabled: true, url: webhookUrl(), byEvents: false, base64: false, headers: {}, events: EVENTS } }); }
  catch (e) { log('warn', 'conexão', `Não consegui registrar o webhook de ${name}: ${e.message}`); }
}
export async function remoteState(name) {
  const d = await evo('GET', '/instance/connectionState/' + enc(name), undefined, 15000);
  return d?.instance?.state ?? d?.state ?? null;
}
export async function profileOf(name) {
  try {
    const d = await evo('GET', '/instance/fetchInstances?instanceName=' + enc(name), undefined, 15000);
    const it = Array.isArray(d) ? d[0] : d; if (!it) return {};
    const owner = it.ownerJid || it.instance?.owner || it.owner || '';
    return { phone: String(owner).split('@')[0].replace(/\D/g, '') || null, profile_name: it.profileName || it.instance?.profileName || null };
  } catch { return {}; }
}

/* ---- foto de perfil do contato (avatar na Fila/Conversas) ----
   guarda em cache por 24h pra não ficar batendo na Evolution a cada render da lista;
   null também é cacheado (contato sem foto / privado), senão a gente tentaria de novo sempre */
registerSchema(raw => raw.exec(`CREATE TABLE IF NOT EXISTS avatares(instance_id INTEGER NOT NULL, phone TEXT NOT NULL, url TEXT, ts INTEGER DEFAULT 0, PRIMARY KEY(instance_id, phone))`));
const AVATAR_TTL = 24 * 3600e3;
export async function avatarUrl(inst, phone) {
  const cache = q1('SELECT url, ts FROM avatares WHERE instance_id=? AND phone=?', inst.id, phone);
  if (cache && Date.now() - cache.ts < AVATAR_TTL) return cache.url;
  let url = null;
  if ((inst.channel || 'whatsapp') === 'whatsapp') {
    try { const d = await evo('POST', '/chat/fetchProfilePictureUrl/' + enc(inst.name), { number: phone }, 10000); url = d?.profilePictureUrl || null; }
    catch { url = cache?.url ?? null; } // Evolution fora do ar: mantém o que já tinha (se tinha) em vez de apagar
  }
  run('INSERT INTO avatares(instance_id,phone,url,ts) VALUES(?,?,?,?) ON CONFLICT(instance_id,phone) DO UPDATE SET url=excluded.url, ts=excluded.ts', inst.id, phone, url, Date.now());
  return url;
}

/** Aplica o estado informado pela Evolution ('open' | 'connecting' | 'close'). */
export async function applyState(inst, state) {
  if (!state) return inst;
  if (state === 'open') {
    if (inst.status !== 'open' || !inst.phone) {
      const p = await profileOf(inst.name);
      run("UPDATE instances SET status='open', phone=COALESCE(?,phone), profile_name=COALESCE(?,profile_name), qr=NULL, fails=0 WHERE id=?", p.phone ?? null, p.profile_name ?? null, inst.id);
      log('info', 'conexão', `${inst.label} conectado${p.phone ? ' (' + p.phone + ')' : ''}`); chipEv(inst.id, 'conectou'); emit({ type: 'instance' });
    }
  } else {
    const next = inst.phone ? 'close' : 'connecting';
    if (inst.status !== next) {
      run('UPDATE instances SET status=? WHERE id=?', next, inst.id);
      if (inst.status === 'open') { log('warn', 'conexão', `${inst.label} desconectou`); chipEv(inst.id, 'desconectou'); contarQueda(inst.name); }
      emit({ type: 'instance' });
    }
  }
  return getInst(inst.id);
}
// erros que não são "a instância não existe mais" (ex.: 401 com apikey errada, timeout,
// Evolution fora do ar) ficavam completamente mudos aqui — nem log, nem mudança de status —
// então quando a chave da Evolution ficou errada (incidente de dez/2026), o ZapFlow continuou
// mostrando a conexão como "aberta" sem avisar ninguém, e só foi notado horas depois quando
// alguém percebeu que as mensagens pararam de chegar. Agora loga (e evita spam repetindo o
// aviso a cada ciclo) sempre que falhar por um motivo diferente de 404.
// Multi-empresa: id de instância não é único globalmente — sem a empresa na chave, a janela
// de "não repetir esse aviso" de uma empresa calava por engano o aviso de outra empresa com
// o mesmo id local.
const ultimoAvisoErro = new Map();
export async function refreshInstance(inst) {
  const chave = `${currentCompanyId()}:${inst.id}`;
  try { return await applyState(inst, await remoteState(inst.name)); }
  catch (e) {
    if (e instanceof EvoError && e.status === 404 && inst.status !== 'close') { run("UPDATE instances SET status='close' WHERE id=?", inst.id); log('warn', 'conexão', `${inst.label} não existe mais na Evolution`); emit({ type: 'instance' }); }
    else if (!(e instanceof EvoError && e.status === 404)) {
      const ultima = ultimoAvisoErro.get(chave) || 0;
      if (Date.now() - ultima > 15 * 60e3) { ultimoAvisoErro.set(chave, Date.now()); log('warn', 'conexão', `Não consegui checar o status de ${inst.label} na Evolution: ${e.message}`); }
    }
    return getInst(inst.id);
  }
}

/* ---- vigia da sessão do WhatsApp ----
   A sessão do Baileys às vezes vira "zombie": a Evolution continua dizendo que está
   conectada, mas as mensagens não chegam (bug conhecido do Baileys/Evolution). O WhatsApp
   vai guardando tudo e o ZapFlow recebe tudo de uma vez, dezenas de minutos depois.
   O vigia conta as quedas e, quando a sessão está instável, reinicia a instância para
   abrir um socket novo. */
// por número: antes era uma contagem só pra todos — com 2+ chips, o vigia reiniciava o
// PRIMEIRO número conectado, mesmo que quem estivesse caindo fosse outro (derrubava o bom).
// O nome da instância já tem um sufixo aleatório (único na prática), mas /api/instances/sync
// importa nomes que já existem na Evolution, então a empresa entra na chave por segurança —
// mesmo risco baixo, mesmo preço zero pra evitar.
const quedas = new Map(), ultimoRestart = new Map();
const quedaKey = nome => `${currentCompanyId()}:${nome}`;
export function contarQueda(nome = '') { const k = quedaKey(nome); const l = quedas.get(k) || []; l.push(Date.now()); quedas.set(k, l); }
export function quedaRecente(nome = '') {
  const t = Date.now(), janela = 60 * 60e3, k = quedaKey(nome);
  const l = (quedas.get(k) || []).filter(x => t - x < janela);   // só conta as quedas da última hora
  quedas.set(k, l);
  return l.length >= 3;
}
async function reiniciarSessao(nome) {
  const base = String(getS('evolution_url')).replace(/\/+$/, ''), key = getS('evolution_key');
  for (const p of ['/instance/restart/', '/instance/reconnect/']) {
    try {
      const r = await fetch(base + p + enc(nome), { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(25000) });
      if (r.ok) return p;
    } catch {}
  }
  return null;
}
export async function vigiarSessao() {
  const insts = q("SELECT name,label,status FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp'");
  for (const i of insts) {
    if (i.status !== 'open') continue;
    if (!quedaRecente(i.name)) continue;
    const k = quedaKey(i.name);
    if (Date.now() - (ultimoRestart.get(k) || 0) < 30 * 60e3) continue;     // não fica reiniciando em loop
    ultimoRestart.set(k, Date.now());
    const p = await reiniciarSessao(i.name);
    if (p) { log('warn', 'conexão', `Sessão de ${i.label} reiniciada (${p}) — a conexão do WhatsApp estava caindo demais`); quedas.delete(k); }
    else log('warn', 'conexão', `A conexão de ${i.label} está caindo muito e não consegui reiniciar a sessão sozinha — rode: docker compose restart evolution`);
  }
}

/* ---- envio ---- */
// Falha grave corrigida (30/dez/2026): o ambiguidade do 9º dígito (ver altPhoneNine em util.js)
// não só derrubava a checagem em massa do worker.js — a Evolution também recusa o ENVIO de
// verdade (/message/sendText) com "exists:false" quando o celular do cliente só é reconhecido na
// variante ANTIGA (sem o 9), mesmo sendo um número real com WhatsApp. Isso acontecia com QUALQUER
// mensagem automática (Estela/IA, menu, aviso de visita, etc.), não só em campanha — por isso a
// mensagem de abertura aparecia marcada "Número sem WhatsApp" no Atendimento mesmo pro cliente
// respondendo normalmente pelo WhatsApp dele. Agora, se o envio falhar por isso, tenta a outra
// variante do mesmo número antes de desistir.
async function enviarComFallbackDoNove(fn, name, number, ...args) {
  try { return await fn(name, number, ...args); }
  catch (e) {
    if (!(e instanceof EvoError) || e.message !== 'Número sem WhatsApp') throw e;
    const alt = altPhoneNine(number);
    if (!alt) throw e;
    return await fn(name, alt, ...args);
  }
}
export async function sendText(name, number, text, delay = 1200) {
  return enviarComFallbackDoNove(async (n, num) => {
    const d = await evo('POST', '/message/sendText/' + enc(n), { number: num, text, delay, linkPreview: false });
    return d?.key?.id || null;
  }, name, number);
}
const mediaCache = new Map();
function mediaBase64(url) {
  if (!url.startsWith('/uploads/')) return url;
  const file = path.join(pastaUploads(), path.basename(url));
  // cacheava só pelo caminho do arquivo — se uma campanha reaproveitasse o mesmo nome de
  // arquivo pra um conteúdo novo (upload substituindo o antigo), mandava a foto/vídeo/áudio
  // ERRADO (o antigo, em cache) sem erro nenhum. Agora inclui mtime na chave, então um arquivo
  // trocado no disco invalida o cache sozinho (bug corrigido em dez/2026).
  let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch {}
  const chave = file + ':' + mtime;
  if (!mediaCache.has(chave)) { if (mediaCache.size > 8) mediaCache.clear(); mediaCache.set(chave, fs.readFileSync(file).toString('base64')); }
  return mediaCache.get(chave);
}
export async function sendMedia(name, number, c, caption, delay = 1200) {
  if (!String(c.media_url || '').startsWith('/uploads/')) await garantirPublico(c.media_url);   // quem baixa esse link é a Evolution, de dentro da rede do servidor
  const media = mediaBase64(c.media_url);
  if (c.media_type === 'audio') {
    return enviarComFallbackDoNove(async (n, num) => {
      const d = await evo('POST', '/message/sendWhatsAppAudio/' + enc(n), { number: num, audio: media, delay }, 60000);
      if (caption) await sendText(n, num, caption, 800);
      return d?.key?.id || null;
    }, name, number);
  }
  return enviarComFallbackDoNove(async (n, num) => {
    const d = await evo('POST', '/message/sendMedia/' + enc(n), { number: num, mediatype: c.media_type || 'document', mimetype: c.media_mimetype || 'application/octet-stream', caption, media, fileName: c.media_name || 'arquivo', delay }, 90000);
    return d?.key?.id || null;
  }, name, number);
}
export const isConnError = e => e instanceof EvoError && (e.status === 404 || /connection closed|not connected|desconect|instance.*(not|n[ãa]o).*(found|exist)/i.test(e.message + JSON.stringify(e.body || '')));

export const instView = i => ({ channel: i.channel || 'whatsapp', ig_user: i.ig_user || null, note: i.note || '', id: i.id, name: i.name, label: i.label, status: i.status, phone: i.phone, profile_name: i.profile_name, daily_limit: i.daily_limit, sent_today: i.sent_day === today() ? i.sent_today : 0, enabled: i.enabled, created_at: i.created_at });
// "simulado" é a conversa de treino do admin (não é um número de verdade): nunca aparece
// na lista de conexões, nem entra no rodízio de campanhas, nem é verificado pelo poll().
export const allInstances = (channel) => q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')<>'simulado' ORDER BY id").filter(i => !channel || (i.channel || 'whatsapp') === channel).map(instView);
