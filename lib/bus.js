// Eventos em tempo real (SSE) e registro de atividade.
//
// Multi-empresa (dez/2026): cada conexão SSE guarda de qual empresa é (capturada no momento em
// que conecta, já dentro do contexto da requisição) e emit() só manda o evento pra quem é da
// MESMA empresa de quem gerou o evento agora. Antes `clients` era um Set só, sem nenhuma marca de
// empresa — um evento de uma empresa (incluindo dado real, tipo telefone de cliente no evento
// "digitando" do webhook) ia pra TODO MUNDO conectado, de qualquer empresa. Bug crítico corrigido
// junto com o resto do isolamento por empresa.
import { run, q } from './db.js';
import { currentCompanyId } from './tenancy.js';
const clients = new Map(); // res -> companyId (da empresa no momento em que esse cliente conectou)
export const addClient = res => { clients.set(res, currentCompanyId()); res.on('close', () => clients.delete(res)); };
export const emit = ev => {
  const empresa = currentCompanyId(); const d = `data: ${JSON.stringify(ev)}\n\n`;
  for (const [r, cid] of clients) { if (cid !== empresa) continue; try { r.write(d); } catch {} }
};
setInterval(() => { for (const r of clients.keys()) { try { r.write(': ping\n\n'); } catch {} } }, 25000).unref();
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
