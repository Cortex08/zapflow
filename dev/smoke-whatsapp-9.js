// Teste de regressão: número de celular antigo (que o WhatsApp só reconhece SEM o 9 depois do
// DDD) não pode ser marcado como "Número sem WhatsApp" só porque normalizePhone sempre produz a
// variante COM o 9. Ver a correção em lib/worker.js (30/dez/2026).  Uso: node dev/smoke-whatsapp-9.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18081, SP = 13001, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-w9-'));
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
  const list = (await api('POST', '/lists', { name: 'Celulares antigos' })).d;
  // "Antigo" termina em 3333: o mock só reconhece SEM o 9 (celular registrado antes da migração).
  // "SemZap" termina em 0000: continua sem WhatsApp em qualquer formato — tem que continuar falhando.
  const imp = await api('POST', `/lists/${list.id}/import`, { text: 'nome;telefone\nAntigo;(11) 98000-3333\nSemZap;(11) 98000-0000' });
  ok(imp.d.added === 2, `2 contatos importados (${JSON.stringify(imp.d)})`);
  const camp = await api('POST', '/campaigns', { name: 'Teste 9', list_id: list.id, instance_ids: [inst.id], message: 'Oi {{primeiro_nome}}', delay_min: 1, delay_max: 1, batch_size: 0, batch_pause: 0, window_start: 0, window_end: 24, validate_numbers: 1, start: true });
  ok(camp.s === 200 && camp.d.total === 2, `campanha iniciada com ${camp.d.total} contatos`);
  ok(await until(async () => (await api('GET', `/campaigns/${camp.d.id}`)).d.status === 'done', 20000), 'campanha concluída');
  const cd = (await api('GET', `/campaigns/${camp.d.id}`)).d;
  ok(cd.sent === 1 && cd.failed === 1, `celular antigo foi enviado mesmo sem o 9 reconhecido, só o sem-zap falhou → sent=${cd.sent} failed=${cd.failed}`);
  const msgs = (await api('GET', `/campaigns/${camp.d.id}/messages`)).d.rows;
  const antigo = msgs.find(m => m.name === 'Antigo'), semZap = msgs.find(m => m.name === 'SemZap');
  ok(['sent', 'read'].includes(antigo?.status), `"Antigo" (sem o 9) marcado como enviado, não "sem WhatsApp" (status=${antigo?.status})`);
  ok(semZap?.status === 'failed' && semZap?.error === 'Número sem WhatsApp', `"SemZap" continua corretamente marcado sem WhatsApp (status=${semZap?.status}, erro=${semZap?.error})`);
} catch (e) { console.error('ERRO:', e); fails++; } finally { for (const p of procs) p.kill(); }
console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0);
