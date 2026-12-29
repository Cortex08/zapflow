// Eventos em tempo real (SSE) e registro de atividade.
import { run, q } from './db.js';
const clients = new Set();
export const addClient = res => { clients.add(res); res.on('close', () => clients.delete(res)); };
export const emit = ev => { const d = `data: ${JSON.stringify(ev)}\n\n`; for (const r of clients) { try { r.write(d); } catch {} } };
setInterval(() => { for (const r of clients) { try { r.write(': ping\n\n'); } catch {} } }, 25000).unref();
let n = 0;
export function log(level, source, msg) {
  console.log(`[${level}] ${source}: ${msg}`);
  try {
    run('INSERT INTO logs(ts,level,source,msg) VALUES(?,?,?,?)', Date.now(), level, source, String(msg).slice(0, 500));
    if (++n % 200 === 0) run('DELETE FROM logs WHERE id < (SELECT MAX(id) FROM logs) - 3000');
  } catch {}
  emit({ type: 'log' });
}
// Mesmo log repetido não enche a lista: grava uma vez a cada 5 minutos por chave.
const umaVez = new Map();
export function logOnce(chave, level, source, msg) {
  const t = Date.now(), ultima = umaVez.get(chave) || 0;
  if (t - ultima < 300e3) return;
  umaVez.set(chave, t); log(level, source, msg);
}
