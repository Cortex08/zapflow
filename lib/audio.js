// Transcrição de áudios recebidos no WhatsApp com Whisper local (serviço "whisper" do docker-compose).
// Nada sai da máquina: o áudio vem da Evolution e vai para o Whisper na rede interna do Docker.
import { getS, run } from './db.js';
import { evo } from './evo.js';
import { log, emit } from './bus.js';
import { enc } from './util.js';

export const audioAtivo = () => getS('audio_transcrever') !== '0' && !!getS('whisper_url');
export const ehAudio = m => !!(m?.message?.audioMessage);
export const duracao = m => Number(m?.message?.audioMessage?.seconds) || 0;

/* Baixa o arquivo de áudio (bytes) da Evolution. Usado tanto para guardar o arquivo em
   disco (o painel ouvir o áudio quando quiser) quanto para mandar pro Whisper (transcrever).
   Manda a mensagem COMPLETA (key + conteúdo): a Evolution está configurada para não guardar
   mensagens no banco, então pedir só pelo ID dava "Message not found". Com o conteúdo ela
   baixa o áudio direto do WhatsApp. */
export async function baixarAudio(inst, m) {
  let d;
  try { d = await evo('POST', '/chat/getBase64FromMediaMessage/' + enc(inst.name), { message: { key: m.key, message: m.message, messageTimestamp: m.messageTimestamp }, convertToMp4: false }, 60000); }
  catch (e) { if (!/not found/i.test(e.message)) throw e;
    d = await evo('POST', '/chat/getBase64FromMediaMessage/' + enc(inst.name), { message: { key: { id: m.key.id, remoteJid: m.key.remoteJid, fromMe: !!m.key.fromMe } }, convertToMp4: false }, 60000); }
  const b64 = d?.base64 || d?.data?.base64; if (!b64) throw new Error('a Evolution não devolveu o áudio');
  const mime = d?.mimetype || m.message.audioMessage.mimetype || 'audio/ogg';
  return { buf: Buffer.from(String(b64).replace(/^data:[^,]+,/, ''), 'base64'), mime };
}

let fila = Promise.resolve();               // um por vez: o Whisper no processador é pesado
/* Transcreve (na fila, devagar e um de cada vez) e já grava o texto em inbox.text — é assim
   que a IA "lê" sozinha o áudio que chegou, sem a atendente precisar clicar em nada. */
export function transcreverEGravar(buf, mime, rowId) {
  const t0 = Date.now();
  const p = fila.then(() => transcreverBuffer(buf, mime)).catch(e => { log('warn', 'audio', `Não consegui transcrever um áudio: ${e.message}`); return null; });
  fila = p.then(() => {}, () => {});
  return p.then(texto => {
    if (!texto) return null;
    run('UPDATE inbox SET text=? WHERE id=?', '🎤 ' + texto, rowId); emit({ type: 'inbox' });
    log('info', 'audio', `Áudio transcrito em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return texto;
  });
}

export async function testarWhisper(url = getS('whisper_url')) {
  try { const r = await fetch(url.replace(/\/+$/, '') + '/docs', { signal: AbortSignal.timeout(6000) }); return { ok: r.ok }; }
  catch (e) { return { ok: false, erro: `Whisper fora do ar em ${url} (${e.cause?.code || e.name})` }; }
}

/* Transcreve um áudio que já está na mão (usado pelo simulador do painel: o cliente
   "manda" um áudio e a IA escuta do mesmo jeito que escuta no WhatsApp). */
export async function transcreverBuffer(buf, mime = 'audio/ogg') {
  const url = getS('whisper_url').replace(/\/+$/, '');
  if (!url) return null;
  const fd = new FormData();
  fd.append('audio_file', new Blob([buf], { type: String(mime || 'audio/ogg').split(';')[0] }), 'audio.ogg');
  const r = await fetch(url + '/asr?encode=true&task=transcribe&language=pt&output=json', { method: 'POST', body: fd, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('Whisper respondeu ' + r.status);
  const j = await r.json().catch(() => ({}));
  return String(j.text || '').replace(/\s+/g, ' ').trim() || null;
}
