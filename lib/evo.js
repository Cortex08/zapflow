// Cliente HTTP da Evolution API v2.
import { getS } from './db.js';
export class EvoError extends Error { constructor(m, status = 0, body = null) { super(m); this.status = status; this.body = body; } }

function explain(d, status) {
  const m = d?.response?.message ?? d?.message ?? d?.error;
  if (Array.isArray(m) && m.some(x => x && x.exists === false)) return 'Número sem WhatsApp';
  if (status === 401 || status === 403) return 'Chave da API da Evolution inválida (apikey)';
  const s = Array.isArray(m) ? m.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('; ') : (typeof m === 'string' ? m : JSON.stringify(m ?? d));
  return `Evolution ${status}: ${s}`.slice(0, 300);
}
export async function evo(method, path, body, timeout = 30000, override = {}) {
  const base = String(override.url ?? getS('evolution_url')).replace(/\/+$/, ''); const key = override.key ?? getS('evolution_key');
  if (!base) throw new EvoError('Endereço da Evolution não configurado');
  let res;
  try {
    res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', apikey: key }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  } catch (e) { throw new EvoError(`Não foi possível falar com a Evolution em ${base} (${e.cause?.code || e.name || e.message})`); }
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) throw new EvoError(explain(data, res.status), res.status, data);
  return data;
}
