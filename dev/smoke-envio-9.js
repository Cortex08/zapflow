// Teste de regressão: a Evolution pode recusar o ENVIO de verdade (/message/sendText), não só a
// checagem em massa (/chat/whatsappNumbers), quando o celular do cliente só é reconhecido na
// variante ANTIGA (sem o 9 depois do DDD). Isso derrubava QUALQUER mensagem automática (Estela/IA,
// avisos, campanha com "Conferir no WhatsApp" desligado) com "Número sem WhatsApp" mesmo sendo um
// número real que responde no WhatsApp normalmente — foi o que o dono viu no Atendimento (mensagem
// de abertura da IA marcada "Número sem WhatsApp" pra um cliente que respondeu "1" na hora).
// Ver a correção em lib/instances.js (sendText/sendMedia), 30/dez/2026. Uso: node dev/smoke-envio-9.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18091, SP = 13011, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-e9-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, GOOGLE_PLACES_URL: `http://127.0.0.1:${MP}`, ADMIN_PASS: 'senha-forte-1' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async p => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST' })).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' }).then(l => token = l.d.token);
  const inst = (await api('POST', '/instances', { label: 'Celular 1', daily_limit: 100 })).d;
  await mock(`/mock/scan/${(await api('GET', '/instances')).d[0].name}`);
  ok(await until(async () => (await api('GET', '/instances')).d[0].status === 'open'), 'celular conectado');
  const list = (await api('POST', '/lists', { name: 'Envio direto, celular antigo' })).d;
  // "Antigo" termina em 3333: a Evolution só aceita o ENVIO (não só a checagem) sem o 9.
  const imp = await api('POST', `/lists/${list.id}/import`, { text: 'nome;telefone\nAntigo;(11) 98000-3333' });
  ok(imp.d.added === 1, `1 contato importado (${JSON.stringify(imp.d)})`);
  // validate_numbers DESLIGADO: o worker.js manda direto pro sendText com o número normalizado
  // (sempre COM o 9) sem passar pela checagem em massa — isso exercita o fallback em
  // instances.js, que é separado do fallback já testado em smoke-whatsapp-9.js (worker.js).
  const camp = await api('POST', '/campaigns', { name: 'Envio direto', list_id: list.id, instance_ids: [inst.id], message: 'Oi {{primeiro_nome}}', delay_min: 1, delay_max: 1, batch_size: 0, batch_pause: 0, window_start: 0, window_end: 24, validate_numbers: 0, start: true });
  ok(camp.s === 200 && camp.d.total === 1, `campanha iniciada com ${camp.d.total} contato (sem checagem em massa)`);
  ok(await until(async () => (await api('GET', `/campaigns/${camp.d.id}`)).d.status === 'done', 20000), 'campanha concluída');
  const cd = (await api('GET', `/campaigns/${camp.d.id}`)).d;
  ok(cd.sent === 1 && cd.failed === 0, `ENVIO (não só checagem) funciona mesmo recusado com o 9 → sent=${cd.sent} failed=${cd.failed}`);
  const msgs = (await api('GET', `/campaigns/${camp.d.id}/messages`)).d.rows;
  const antigo = msgs.find(m => m.name === 'Antigo');
  ok(['sent', 'read'].includes(antigo?.status) && antigo?.error !== 'Número sem WhatsApp', `"Antigo" enviado de verdade, não "Número sem WhatsApp" (status=${antigo?.status}, erro=${antigo?.error || ''})`);
  const enviados = await mock('/mock/sent');
  ok(enviados.some(m => m.number === '551180003333'), 'o envio de verdade chegou na Evolution com a variante SEM o 9 (fallback funcionou)');
} catch (e) { console.error('ERRO:', e); fails++; } finally { for (const p of procs) p.kill(); }
console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0);
