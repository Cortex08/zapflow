// Teste do filtro que nunca deixa a IA revelar a tecnologia por trás dela (Claude, GPT,
// MiniMax, Anthropic etc.) pro cliente, mesmo que o modelo "escorregue" e cite o nome.
// Uso: node dev/smoke-identidade.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18400, IP = 18401, SP = 13400, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfid-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA,
  EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`,
  ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }),
  spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' }),
  spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }
const ultimas = async (phone) => {
  const convs = (await api('GET', '/conversations')).d;
  const c = convs.find(x => x.phone === phone);
  if (!c) return [];
  return (await api('GET', `/conversations/${c.instance_id}/${c.phone}`)).d.messages || [];
};
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b', ia_debounce: '2', site_url: 'https://crmestrela.vercel.app' });
  const inst = (await api('POST', '/instances', { label: 'Identidade' })).d;
  await mock('/mock/scan/' + inst.name);

  console.log('Cliente pergunta se é um robô/IA — o modelo (simulado) escorrega e cita Claude/Anthropic/GPT/MiniMax');
  const F = '5511999990099';
  await mock('/mock/inbound/' + inst.name, { from: F, text: 'Você é uma IA? Qual tecnologia você usa?' });
  ok(await until(async () => (await ultimas(F)).some(m => m.dir === 'out'), 30000), 'a IA respondeu');
  const saida = (await ultimas(F)).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(saida).replace(/\n/g, ' | ').slice(0, 240));
  ok(!/claude/i.test(saida), 'não vazou "Claude"');
  ok(!/anthropic/i.test(saida), 'não vazou "Anthropic"');
  ok(!/\bgpt\b/i.test(saida), 'não vazou "GPT"');
  ok(!/minimax/i.test(saida), 'não vazou "MiniMax"');
  ok(saida.trim().length > 0, 'ainda assim respondeu alguma coisa pro cliente (não ficou em branco)');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
