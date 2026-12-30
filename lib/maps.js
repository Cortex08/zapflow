// Busca de empresas pela Places API (New) do Google Maps, com a chave do próprio usuário.
// Cada busca devolve no máximo 60 resultados; para "todos", a área é dividida em quadrantes e cada um é consultado de novo.
import { q, q1, run, tx, getS } from './db.js';
import { log, emit } from './bus.js';
import { sleep, normalizePhone } from './util.js';
import { currentCompanyId, forEachCompany } from './tenancy.js';

const BASE = (process.env.GOOGLE_PLACES_URL || 'https://places.googleapis.com').replace(/\/+$/, '');
const FIELDS = 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount,places.googleMapsUri,places.businessStatus,places.viewport,places.location,nextPageToken';
export class MapsError extends Error {}

function explain(d, status) {
  const m = d?.error?.message || '';
  if (status === 401 || status === 403 || /api key|permission|not been used|disabled|billing/i.test(m))
    return `Chave do Google recusada. Confirme que a "Places API (New)" está ativada, que o faturamento está ligado e que a chave não está restrita a outro IP/site. (${m.slice(0, 140)})`;
  if (status === 400) return 'Pedido inválido ao Google: ' + m.slice(0, 160);
  return `Google ${status}: ${m.slice(0, 160)}`;
}
async function searchText(body, fields = FIELDS, key = getS('google_maps_key')) {
  if (!key) throw new MapsError('Chave do Google Maps não configurada. Cadastre em Configurações.');
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try { res = await fetch(BASE + '/v1/places:searchText', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fields }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw new MapsError(`Não foi possível falar com o Google (${e.cause?.code || e.message})`); }
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * (attempt + 1)); continue; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new MapsError(explain(data, res.status));
    return data;
  }
  throw new MapsError('O Google está limitando as requisições. Tente de novo em alguns minutos.');
}
export async function testKey(key) { await searchText({ textQuery: 'papelaria', pageSize: 1, languageCode: 'pt-BR' }, 'places.id', key); return true; }

const digits = s => String(s || '').replace(/\D/g, '');
function leadOf(p) {
  const intl = p.internationalPhoneNumber, nat = p.nationalPhoneNumber;
  let wa = intl ? digits(intl) : (nat ? normalizePhone(nat) : null);
  if (wa && (wa.length < 10 || wa.length > 15)) wa = null;
  const mobile = wa && wa.startsWith('55') && wa.length === 13 && wa[4] === '9' ? 1 : 0;
  return { place_id: p.id, name: p.displayName?.text || '(sem nome)', address: p.formattedAddress || '', wa_phone: wa, phone_label: nat || intl || '', mobile, website: p.websiteUri || null, rating: p.rating ?? null, ratings: p.userRatingCount ?? null, maps_uri: p.googleMapsUri || null };
}
const split = r => { const my = (r.n + r.s) / 2, mx = (r.e + r.w) / 2; return [{ s: r.s, w: r.w, n: my, e: mx }, { s: r.s, w: mx, n: my, e: r.e }, { s: my, w: r.w, n: r.n, e: mx }, { s: my, w: mx, n: r.n, e: r.e }]; };
const rectOf = r => ({ rectangle: { low: { latitude: r.s, longitude: r.w }, high: { latitude: r.n, longitude: r.e } } });

// Multi-empresa: ids de busca não são mais únicos globalmente — sem a empresa na chave, cancelar
// a busca #7 de uma empresa também cancelaria (por coincidência de id) a busca #7 de outra.
const cancelled = new Set();
const chave = id => `${currentCompanyId()}:${id}`;
export const cancelJob = id => cancelled.add(chave(+id));
function finish(id, status, note = '') {
  run('UPDATE maps_jobs SET status=?, note=?, finished_at=? WHERE id=?', status, note, Date.now(), id);
  const j = q1('SELECT * FROM maps_jobs WHERE id=?', id);
  log(status === 'error' ? 'error' : 'info', 'maps', `Busca “${j.query}” em ${j.location}: ${status === 'error' ? note : `${j.found} empresas, ${j.requests} requisições${note ? ' (' + note + ')' : ''}`}`);
  cancelled.delete(chave(id)); emit({ type: 'maps' });
}

export function startJob(id) { runJob(id).catch(e => finish(id, 'error', e.message)); }
async function runJob(id) {
  const job = q1('SELECT * FROM maps_jobs WHERE id=?', id); let requests = 0, found = 0, scanned = 0;
  const left = () => job.max_requests - requests;
  const sync = () => { run('UPDATE maps_jobs SET found=?, scanned=?, requests=? WHERE id=?', found, scanned, requests, id); emit({ type: 'maps' }); };

  // 1) descobre a área (retângulo) do local informado
  requests++; const loc = await searchText({ textQuery: job.location, pageSize: 1, languageCode: 'pt-BR', regionCode: 'BR' }, 'places.viewport,places.location,places.displayName');
  const pl = loc.places?.[0]; if (!pl) return finish(id, 'error', `Local não encontrado: “${job.location}”. Tente “Cidade, UF”.`);
  const v = pl.viewport, c = pl.location;
  const root = v ? { s: v.low.latitude, w: v.low.longitude, n: v.high.latitude, e: v.high.longitude } : { s: c.latitude - .05, w: c.longitude - .05, n: c.latitude + .05, e: c.longitude + .05 };
  sync();

  // 2) varre a área; células lotadas (60 resultados) são divididas em 4
  const queue = [{ r: root, depth: 0 }], seen = new Set(); let stopped = '';
  outer: while (queue.length) {
    const cell = queue.shift(); let token = null, got = 0;
    for (let page = 0; page < 3; page++) {
      if (cancelled.has(chave(id))) return finish(id, 'cancelled', 'interrompida');
      if (left() <= 0) { stopped = 'limite de requisições atingido'; break outer; }
      requests++;
      const data = await searchText({ textQuery: job.query, languageCode: 'pt-BR', regionCode: 'BR', pageSize: 20, locationRestriction: rectOf(cell.r), ...(token ? { pageToken: token } : {}) });
      const places = data.places || []; got += places.length;
      for (const p of places) {
        if (seen.has(p.id)) continue; seen.add(p.id);
        if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue;
        scanned++; const l = leadOf(p); if (job.only_phone && !l.wa_phone) continue;
        const r = run('INSERT OR IGNORE INTO maps_leads(job_id,place_id,name,address,wa_phone,phone_label,mobile,website,rating,ratings,maps_uri) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, l.place_id, l.name, l.address, l.wa_phone, l.phone_label, l.mobile, l.website, l.rating, l.ratings, l.maps_uri);
        if (r.changes) found++;
        if (job.limit_n > 0 && found >= job.limit_n) { sync(); return finish(id, 'done', 'quantidade pedida atingida'); }
      }
      sync(); token = data.nextPageToken; if (!token) break; await sleep(120);
    }
    if (got >= 58 && cell.depth < 4) queue.push(...split(cell.r).map(r => ({ r, depth: cell.depth + 1 })));
  }
  finish(id, 'done', stopped);
}

export function importLeads(jobId, { listId, ids }) {
  if (Array.isArray(ids) && !ids.length) return { added: 0, duplicates: 0 }; // seleção vazia = nada a importar
  const rows = ids?.length ? q(`SELECT * FROM maps_leads WHERE job_id=? AND wa_phone IS NOT NULL AND id IN (${ids.map(() => '?').join(',')})`, jobId, ...ids.map(Number)) : q('SELECT * FROM maps_leads WHERE job_id=? AND wa_phone IS NOT NULL', jobId);
  const job = q1('SELECT * FROM maps_jobs WHERE id=?', jobId); let added = 0, duplicates = 0;
  tx(() => { for (const l of rows) {
    const vars = { endereco: l.address, categoria: job.query, cidade: job.location, ...(l.website ? { site: l.website } : {}), ...(l.rating ? { nota: String(l.rating) } : {}) };
    const r = run('INSERT OR IGNORE INTO contacts(list_id,name,phone,vars,created_at) VALUES(?,?,?,?,?)', listId, l.name.slice(0, 80), l.wa_phone, JSON.stringify(vars), Date.now());
    r.changes ? added++ : duplicates++; run('UPDATE maps_leads SET imported=1 WHERE id=?', l.id);
  } });
  return { added, duplicates };
}
/** Ao ligar o servidor, marca como erro as buscas que ficaram "running" — de cada empresa. */
export function recoverJobs() { forEachCompany(() => run("UPDATE maps_jobs SET status='error', note='Interrompida porque o servidor reiniciou', finished_at=? WHERE status='running'", Date.now())); }
