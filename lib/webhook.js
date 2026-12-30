// Recebe eventos da Evolution: QR code, conexão, mensagens recebidas e confirmações de entrega/leitura.
import fs from 'node:fs';
import path from 'node:path';
import { q, q1, run, getS, numS, DATA_DIR } from './db.js';
import { log, emit, logOnce } from './bus.js';
import { getInst, applyState, sendText } from './instances.js';
import { onInbound as iaInbound, onOutbound as iaOutbound } from './ia.js';
import * as at from './atendimento.js';
import { audioAtivo, ehAudio, duracao, baixarAudio, transcreverEGravar } from './audio.js';
import { evo } from './evo.js';
import { onLabelEdit, onLabelAssociation } from './wa_labels.js';

const JID_BAD = /@(g\.us|broadcast|newsletter)$/;
const phoneOf = jid => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
export function textOf(m) {
  const x = m.message || {};
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption || x.documentMessage?.caption
    || x.buttonsResponseMessage?.selectedDisplayText || x.listResponseMessage?.title || x.templateButtonReplyMessage?.selectedDisplayText
    || (x.imageMessage ? '[imagem]' : x.audioMessage ? '[áudio]' : x.videoMessage ? '[vídeo]' : x.documentMessage ? '[documento]' : x.stickerMessage ? '[figurinha]' : x.locationMessage ? '[localização]' : '');
}
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').trim();

/* ---------------- FOTO QUE O CLIENTE MANDA ----------------
   O cliente viu o anúncio no Facebook e manda a foto da casa. Para a IA conseguir
   "olhar" a foto, ela precisa do arquivo: a Evolution nem sempre manda a imagem no
   webhook (só o metadado), então tentamos quatro caminhos, do mais simples ao mais
   trabalhoso:
     1) a imagem já vem em base64 no payload;
     2) a URL é um "data:" (base64 embutido);
     3) a Evolution devolve o base64 (rota getBase64FromMediaMessage);
     4) a URL da imagem é baixada direto.
   Se nenhum funcionar, o atendimento segue sem foto — mas o cliente é avisado. */
const MEDIA_DIR = path.join(DATA_DIR, 'media');
function mediaDe(m) {
  const x = m.message || {};
  return x.imageMessage || x.videoMessage || null;
}
async function base64DaFoto(inst, m) {
  const x = mediaDe(m); if (!x) return null;
  const mime = x.mimetype || 'image/jpeg';
  // 1) base64 no payload
  if (x.base64) return { b64: String(x.base64).replace(/^data:[^;]+;base64,/, ''), mime };
  // 2) data: URL
  if (typeof x.url === 'string' && x.url.startsWith('data:')) {
    const b = x.url.split(',')[1]; if (b) return { b64: b, mime: x.url.slice(5, x.url.indexOf(';')) || mime };
  }
  // 3) a Evolution guarda a mídia e devolve o base64 (ela espera a mensagem inteira)
  try {
    const corpo = { ...m, message: { ...(m.message || {}), key: m.key } };
    const d = await evo('POST', `/chat/getBase64FromMediaMessage/${encodeURIComponent(inst.name)}`, corpo, 30000);
    const b = d?.base64 || d?.media?.base64 || d?.data?.base64;
    if (b) return { b64: String(b).replace(/^data:[^;]+;base64,/, ''), mime: d.mimetype || mime };
  } catch (e) { log('warn', 'webhook', `A Evolution não devolveu a foto: ${e.message}`); }
  // 4) baixa a URL direto
  if (x.url && /^https?:/i.test(x.url)) {
    try {
      const r = await fetch(x.url, { signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 20) return { b64: buf.toString('base64'), mime: r.headers.get('content-type') || mime };
      }
    } catch (e) { log('warn', 'webhook', `Não consegui baixar a foto: ${e.message}`); }
  }
  return null;
}
/** Salva a foto em disco e registra na tabela media. Devolve o id (ou null). */
async function guardaFoto(inst, phone, m) {
  const b = await base64DaFoto(inst, m);
  if (!b || !b.b64) return null;
  try {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    const ext = /png/.test(b.mime) ? 'png' : /webp/.test(b.mime) ? 'webp' : 'jpg';
    const arq = path.join(MEDIA_DIR, `${inst.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
    fs.writeFileSync(arq, Buffer.from(b.b64, 'base64'));
    const r = run('INSERT INTO media(instance_id,phone,path,mimetype,origem,ts,visto,external_id) VALUES(?,?,?,?,?,?,0,?)',
      inst.id, phone, arq, b.mime, 'whatsapp', Date.now(), m.key?.id || null);
    log('info', 'webhook', `Foto de ${phone} salva (${(fs.statSync(arq).size / 1024).toFixed(0)} KB)`);
    return r.id;
  } catch (e) { log('warn', 'webhook', `Não consegui guardar a foto: ${e.message}`); return null; }
}

/* ---------------- ÁUDIO QUE O CLIENTE MANDA ----------------
   Mesmo esquema da foto (arquivo em MEDIA_DIR + linha na tabela "media"), mas para a
   atendente poder OUVIR o áudio no painel quando quiser — a transcrição por Whisper é
   separada (automática, se configurada, ou sob pedido pelo botão "Transcrever áudio"). */
function extAudio(mime) {
  const t = String(mime || '').toLowerCase();
  return /mp4|m4a/.test(t) ? 'm4a' : /mpeg|mp3/.test(t) ? 'mp3' : /wav/.test(t) ? 'wav' : 'ogg';
}
function guardaAudioArquivo(inst, phone, buf, mime, m) {
  try {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    const arq = path.join(MEDIA_DIR, `${inst.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extAudio(mime)}`);
    fs.writeFileSync(arq, buf);
    const r = run('INSERT INTO media(instance_id,phone,path,mimetype,origem,ts,visto,external_id) VALUES(?,?,?,?,?,?,0,?)',
      inst.id, phone, arq, mime || 'audio/ogg', 'whatsapp', Date.now(), m.key?.id || null);
    log('info', 'webhook', `Áudio de ${phone} salvo (${(fs.statSync(arq).size / 1024).toFixed(0)} KB)`);
    return r.id;
  } catch (e) { log('warn', 'webhook', `Não consegui guardar o áudio: ${e.message}`); return null; }
}

/* Rastro dos webhooks: cada evento que chega fica gravado num arquivo.
   Serve para descobrir se a Evolution está batendo na porta (e o que ela manda)
   quando alguma mensagem não aparece. O arquivo fica na pasta "backups" do computador. */
const RASTRO_DIR = path.join(process.env.BACKUP_DIR || DATA_DIR, 'diag');
let rastroArq = null, rastroDesde = 0;
const RASTRO_DIAS = 7;   // retenção máxima: ~7 dias no arquivo ativo + ~7 dias no ".antigo" antes de ser substituído
function rastro(body) {
  try {
    if (!rastroArq) { fs.mkdirSync(RASTRO_DIR, { recursive: true }); rastroArq = path.join(RASTRO_DIR, 'webhooks.log'); }
    // antes só rotacionava por TAMANHO (4MB) — num sistema de pouco tráfego isso podia levar
    // meses pra acontecer, deixando texto bruto de conversa de cliente (telefone, nome,
    // mensagem) acumulado indefinidamente nesse arquivo de diagnóstico, sem nenhuma política
    // de retenção por tempo. Agora rotaciona também quando o arquivo ativo já é mais velho que
    // RASTRO_DIAS, mesmo não tendo batido no limite de tamanho — usa `rastroDesde` (quando a
    // rotação atual começou) em vez do mtime do arquivo, porque mtime muda a cada escrita e
    // nunca envelheceria (bug corrigido em dez/2026).
    try {
      if (!rastroDesde) rastroDesde = fs.statSync(rastroArq).birthtimeMs || Date.now();
      const tamanho = fs.statSync(rastroArq).size;
      if (tamanho > 4e6 || Date.now() - rastroDesde > RASTRO_DIAS * 86400e3) { fs.renameSync(rastroArq, rastroArq + '.antigo'); rastroDesde = Date.now(); }
    } catch {}
    const d = body?.data;
    fs.appendFileSync(rastroArq, JSON.stringify({
      quando: new Date().toLocaleString('pt-BR'), event: body?.event, instance: body?.instance || body?.instanceName,
      chaves: Object.keys(body || {}), data: Array.isArray(d) ? 'lista(' + d.length + ')' : typeof d,
      amostra: JSON.stringify(body).slice(0, 700)
    }) + '\n');
  } catch {}
}

async function onUpsert(inst, m) {
  const key = m.key || {}; if (!key.remoteJid || JID_BAD.test(key.remoteJid)) return;
  const phone = phoneOf(key.remoteJidAlt || key.senderPn || key.remoteJid); if (!phone) return;
  const text = textOf(m); if (!text) return;
  // A ordem da conversa é pela CHEGADA da mensagem, não pela hora em que ela foi escrita no WhatsApp.
  // O WhatsApp entrega tudo que ficou na fila (chip sem internet, Evolution reconectando) horas depois:
  // usando a hora de envio, a mensagem aparecia no meio do chat antigo, não subia na lista de
  // conversas e — o que era o pior — a IA via a conversa terminando em resposta nossa e achava que
  // o cliente já tinha sido atendido (aí ela não respondia nada).
  const chegada = Date.now();
  const bruto = Number(m.messageTimestamp) || 0;                 // a Evolution manda em segundos
  const mts = bruto > 1e12 ? bruto : (bruto ? bruto * 1000 : Math.floor(chegada / 1000) * 1000);
  const ts = chegada;
  const dir = key.fromMe ? 'out' : 'in';
  // conversa entre os próprios chips (aquecimento): não entra em Conversas/Atendimento/IA
  if (q("SELECT phone FROM instances WHERE phone IS NOT NULL AND phone<>''").some(i => String(i.phone).slice(-8) === phone.slice(-8))) return;
  let rowId;
  try { rowId = run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,ts_envio,read) VALUES(?,?,?,?,?,?,?,?,?)', inst.id, phone, dir === 'in' ? (m.pushName || '') : '', dir, text, key.id || null, ts, mts, dir === 'out' ? 1 : 0).id; }
  catch (e) {
    if (key.id && q1('SELECT id FROM inbox WHERE external_id=?', key.id)) {   // já estava gravada
      // mensagem NOSSA que já tinha sido gravada por quem mandou (campanha, por exemplo) com o
      // número da LISTA ("5511988887777"). O WhatsApp devolve o número de verdade — que em muito
      // celular antigo vem sem o 9 ("551188887777"). Sem acertar isso, a resposta do cliente caía
      // numa conversa e a campanha em outra: a IA respondia sem saber o que tinha sido oferecido.
      if (dir === 'out') { try { run("UPDATE inbox SET phone=? WHERE external_id=? AND direction='out' AND phone<>? AND substr(phone,-8)=substr(?,-8)", phone, key.id, phone, phone); } catch {} }
      return;
    }
    log('warn', 'inbox', `Não consegui gravar a mensagem de ${phone}: ${e.message}`);
    return;
  }
  if (dir !== 'in') { if (key.fromMe) { iaOutbound(inst, phone, key.id); at.onOutbound(inst, phone, key.id); } return; }
  // Log de toda mensagem recebida e gravada (não só a de áudio, que já tinha o dela mais embaixo).
  // Adicionado em 30/dez/2026 junto com a correção do webhook que ficava recusando mensagem —
  // dá pra conferir nos logs, na hora, que está chegando mensagem de verdade de novo.
  log('info', 'inbox', `Mensagem recebida de ${m.pushName || phone} via ${inst.label}`);
  emit({ type: 'inbox' });
  // respondeu com um número a pesquisa de satisfação que mandamos ao finalizar? guarda a nota e
  // para por aqui — não reabre a conversa nem vai para a IA, não é uma pergunta de verdade.
  if (await at.capturarPesquisa(inst, phone, text)) return;
  at.onInbound(inst, phone);
  if (ehAudio(m)) {
    // áudio: baixa e guarda o arquivo (a atendente ouve no painel quando quiser) e, se o
    // Whisper estiver configurado, já transcreve em paralelo (pra IA ler e também deixar
    // a transcrição pronta no painel, sem a atendente precisar pedir).
    log('info', 'inbox', `Áudio de ${m.pushName || phone} via ${inst.label}`);
    (async () => {
      let dados = null;
      try { dados = await baixarAudio(inst, m); } catch (e) { log('warn', 'webhook', `Não consegui baixar o áudio: ${e.message}`); }
      if (dados) {
        const mediaId = guardaAudioArquivo(inst, phone, dados.buf, dados.mime, m);
        if (mediaId) { try { run('UPDATE inbox SET media_id=?, media_tipo=? WHERE id=?', mediaId, 'audio', rowId); emit({ type: 'inbox' }); } catch {} }
      }
      if (dados && audioAtivo() && duracao(m) <= numS('audio_max_segundos', 300)) {
        const t = await transcreverEGravar(dados.buf, dados.mime, rowId);
        iaInbound(inst, phone, m.pushName || '', t ? '🎤 ' + t : '[áudio]');
      } else {
        iaInbound(inst, phone, m.pushName || '', '[áudio]');
      }
    })();
    return;
  }
  const kws = getS('optout_keywords').split(',').map(norm).filter(Boolean);
  if (kws.includes(norm(text))) {
    const tail = phone.slice(-8);
    const r = run("UPDATE contacts SET opted_out=1 WHERE substr(phone,-8)=?", tail);
    run("UPDATE messages SET status='skipped', error='Contato pediu para sair' WHERE status='pending' AND substr(phone,-8)=?", tail);
    log('info', 'descadastro', `${m.pushName || phone} pediu para sair (${r.changes} contato(s) marcados)`);
    const reply = getS('optout_reply').trim();
    if (reply && inst.status === 'open') { try { await sendText(inst.name, phone, reply, 1000); } catch {} }
    emit({ type: 'campaign' });
  } else {
    log('info', 'inbox', `Resposta de ${m.pushName || phone} via ${inst.label}`);
    // FOTO: guarda o arquivo e entrega o id para a IA olhar
    let mediaId = null;
    if (mediaDe(m)) { try { mediaId = await guardaFoto(inst, phone, m); } catch {} }
    // amarra a foto à mensagem, para o painel mostrar a imagem da conversa
    if (mediaId && rowId) { try { run('UPDATE inbox SET media_id=?, media_tipo=? WHERE id=?', mediaId, 'image', rowId); } catch {} }
    iaInbound(inst, phone, m.pushName || '', text, mediaId);
  }
}

// "digitando..."/"gravando áudio...": a Evolution manda isso em tempo real (presence.update);
// não grava nada no banco, só repassa pro painel via SSE — é só um "está acontecendo agora".
function onPresence(inst, d) {
  const jid = d?.id || d?.remoteJid; if (!jid || JID_BAD.test(jid)) return;
  const phone = phoneOf(jid); if (!phone) return;
  const presences = d?.presences && typeof d.presences === 'object' ? Object.values(d.presences) : [d];
  const estado = presences.map(p => p?.lastKnownPresence).find(Boolean);
  if (!['composing', 'recording'].includes(estado)) return;   // só interessa o "está escrevendo agora"
  emit({ type: 'digitando', instance_id: inst.id, phone, tipo: estado === 'recording' ? 'audio' : 'texto' });
}

// códigos numéricos do Baileys/WhatsApp: 1=pendente, 2=SERVER_ACK ("enviada"), 3=DELIVERY_ACK
// ("entregue"), 4=READ, 5=PLAYED (áudio/vídeo ouvido). O 2 (SERVER_ACK) tinha ficado de fora
// do mapa — não quebrava nada na prática porque o status já chegava como 'sent' na hora de
// mandar, mas deixava esse ponto frágil pra manutenção futura (bug corrigido em dez/2026)
const ST = { SERVER_ACK: 'sent', DELIVERY_ACK: 'delivered', READ: 'read', PLAYED: 'read', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' };
const RANK = { pending: 0, sending: 0, sent: 1, delivered: 2, read: 3 };
function onUpdate(u) {
  const id = u.keyId || u.messageId || u.key?.id; const st = ST[u.status]; if (!id || !st) return;
  const cur = q1('SELECT id,status FROM messages WHERE external_id=?', id);
  if (cur && (RANK[st] ?? 0) > (RANK[cur.status] ?? 0)) { run('UPDATE messages SET status=?, updated_at=? WHERE id=?', st, Date.now(), cur.id); emit({ type: 'campaign' }); }
  // mesma confirmação, só que para uma resposta do painel/IA (tabela inbox) — vira os tiquinhos
  // (✓ enviada, ✓✓ entregue, ✓✓ azul lida) na tela de Conversas/Atendimento.
  const ib = q1("SELECT id, ack FROM inbox WHERE external_id=? AND direction='out'", id);
  if (ib && (RANK[st] ?? 0) > (RANK[ib.ack] ?? 0)) { run('UPDATE inbox SET ack=? WHERE id=?', st, ib.id); emit({ type: 'inbox' }); }
}

export async function handleWebhook(body) {
  rastro(body);
  const name = body.instance || body.instanceName || body.data?.instance || body.data?.instanceName;
  if (!name) { logOnce('sem-nome', 'warn', 'webhook', 'Chegou um evento sem o nome da conexão — não dá para saber de qual número é'); return; }
  const n = typeof name === 'string' ? name : name.instanceName;
  let inst = q1('SELECT * FROM instances WHERE name=?', n);
  if (!inst) inst = q1('SELECT * FROM instances WHERE LOWER(name)=LOWER(?)', n);
  if (!inst) { logOnce('inst:' + n, 'warn', 'webhook', `Chegou evento de uma conexão que o ZapFlow não conhece: "${n}" (crie a conexão de novo no painel)`); return; }
  const ev = String(body.event || '').toLowerCase().replace(/_/g, '.'); const d = body.data;
  if (ev === 'qrcode.updated') {
    const b64 = d?.qrcode?.base64 || d?.base64 || null;
    if (b64) { run("UPDATE instances SET qr=?, qr_at=?, status=CASE WHEN phone IS NULL THEN 'connecting' ELSE status END WHERE id=?", b64, Date.now(), inst.id); emit({ type: 'instance' }); }
  } else if (ev === 'connection.update') {
    await applyState(inst, d?.state || d?.status);
  } else if (ev === 'messages.upsert' || ev === 'send.message') {
    for (const m of (Array.isArray(d) ? d : [d])) if (m) await onUpsert(getInst(inst.id), m);
  } else if (ev === 'messages.update') {
    for (const u of (Array.isArray(d) ? d : [d])) if (u) onUpdate(u);
  } else if (ev === 'labels.edit') {
    onLabelEdit(inst, d);
  } else if (ev === 'labels.association') {
    onLabelAssociation(inst, d);
  } else if (ev === 'presence.update') {
    onPresence(inst, d);
  }
}
