import { getS } from './db.js';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const rand = (a, b) => a + Math.floor(Math.random() * (Math.max(a, b) - a + 1));
export const enc = encodeURIComponent;

export function tzParts(ts = Date.now()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: getS('timezone') || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
}
export const today = () => tzParts().date;
export const tzOffsetMs = () => { const t = Date.now(), p = tzParts(t); return Date.parse(p.date + 'T' + String(p.hour).padStart(2, '0') + ':00:00Z') - Math.floor(t / 3600e3) * 3600e3; };
export function inWindow(start, end, ts = Date.now()) {
  const h = tzParts(ts).hour; if (start === end) return true;
  return start < end ? (h >= start && h < end) : (h >= start || h < end);
}
export const greeting = () => { const h = tzParts().hour; return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };

/** Normaliza para o formato internacional só com dígitos. Retorna null se inválido. */
export function normalizePhone(raw, cc = getS('default_country') || '55') {
  let d = String(raw ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (!d) return null;
  if (cc === '55' && (d.length === 10 || d.length === 11)) d = '55' + d;
  else if (!d.startsWith(cc) && d.length <= 11) d = cc + d;
  if (d.startsWith('55') && d.length === 12 && /[6-9]/.test(d[4])) d = d.slice(0, 4) + '9' + d.slice(4); // celular antigo sem o 9
  return d.length >= 10 && d.length <= 15 ? d : null;
}

/** Para um número BR já normalizado, devolve a outra variante (com/sem o 9 depois do DDD) — ou
 * null se não for um número BR de celular normalizado. O WhatsApp às vezes só reconhece a
 * variante ANTIGA (sem o 9) de um celular, mesmo depois da migração — aí a checagem de
 * "whatsappNumbers" com o número no formato novo (com o 9, que é o que normalizePhone sempre
 * produz) vem "exists: false" só por causa do formato, não porque o número é inválido de verdade.
 * Ver uso em worker.js (evita marcar como "Número sem WhatsApp" por falso negativo de formato). */
export function altPhoneNine(n) {
  const s = String(n || '');
  if (!/^55\d{10,11}$/.test(s)) return null;
  const resto = s.slice(4);
  if (resto.length === 9 && resto[0] === '9') return s.slice(0, 4) + resto.slice(1); // tira o 9
  if (resto.length === 8) return s.slice(0, 4) + '9' + resto;                        // põe o 9
  return null;
}

/** Variáveis {{nome}}, {{nome:padrão}}, variações {a|b|c} e várias versões separadas por uma linha "---". */
export function renderMessage(tpl, ctx = {}) {
  const versions = String(tpl || '').split(/\n-{3,}\n/);
  let s = versions[Math.floor(Math.random() * versions.length)];
  const c = {}; for (const [k, v] of Object.entries(ctx)) c[k.toLowerCase()] = v;
  s = s.replace(/\{\{\s*(\w+)\s*(?::([^}]*))?\}\}/g, (_, k, d) => { const v = c[k.toLowerCase()]; return (v !== undefined && v !== null && String(v).trim() !== '') ? String(v) : (d ?? ''); });
  for (let i = 0; i < 30 && /\{[^{}|]*\|[^{}]*\}/.test(s); i++) s = s.replace(/\{([^{}|]*\|[^{}]*)\}/, (_, o) => { const a = o.split('|'); return a[Math.floor(Math.random() * a.length)]; });
  return s.trim();
}

/** Lê texto colado/CSV: cabeçalho opcional, separador ; , tab ou |, colunas extras viram variáveis. */
export function parseContacts(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean); if (!lines.length) return [];
  const sep = [';', '\t', '|', ','].find(s => lines[0].includes(s)) || null;
  const split = l => (sep ? l.split(sep) : [l]).map(x => x.trim().replace(/^"|"$/g, ''));
  let header = null; const first = split(lines[0]);
  if (first.some(c => /^(nome|name|telefone|phone|celular|whatsapp|numero|número|fone)$/i.test(c)) || !first.some(c => c.replace(/\D/g, '').length >= 8)) header = first.map(h => h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\W+/g, '_'));
  const rows = (header ? lines.slice(1) : lines).map(split); const out = [];
  const isPhoneCol = h => /^(telefone|phone|celular|whatsapp|numero|fone|tel|cel)$/.test(h || '');
  const isNameCol = h => /^(nome|name|cliente|contato)$/.test(h || '');
  for (const r of rows) {
    let pi = header ? header.findIndex(isPhoneCol) : -1;
    if (pi < 0) pi = r.findIndex(c => { const d = c.replace(/\D/g, ''); return d.length >= 8 && d.length >= c.replace(/[\s()+\-.]/g, '').length - 0 && !/[a-z]/i.test(c); });
    if (pi < 0) { out.push({ phone: null, raw: r.join(' ') }); continue; }
    let ni = header ? header.findIndex(isNameCol) : -1; if (ni < 0) ni = r.findIndex((_, i) => i !== pi);
    const vars = {}; r.forEach((v, i) => { if (i === pi || i === ni || !v) return; vars[header?.[i] || 'var' + (Object.keys(vars).length + 1)] = v; });
    out.push({ phone: r[pi], name: ni >= 0 ? r[ni] || '' : '', vars });
  }
  return out;
}
