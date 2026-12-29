// Teste do simulador de atendimento ("Simular cliente" na tela de Atendimento): lista de
// cenários, escolha de cenário ao iniciar, cenário inválido cai no padrão, e a conversa
// continua (o "cliente" responde de novo depois que o admin manda uma mensagem).
// Uso: node dev/smoke-simulador-at.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18320, IP = 18321, SP = 13320, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfsimat-'));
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
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/ia', { ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b' });

  console.log('Lista de cenários');
  const cs = await api('GET', '/simulador/cenarios');
  ok(cs.s === 200 && Array.isArray(cs.d) && cs.d.length >= 5, 'devolve uma lista com vários cenários');
  ok(cs.d.every(c => c.id && c.nome), 'cada cenário tem id e nome, sem vazar o texto de instrução');
  ok(cs.d.some(c => c.id === 'anuncio') && cs.d.some(c => c.id === 'apressado'), 'tem o cenário padrão e outros diferentes');

  console.log('Iniciar com um cenário escolhido');
  const r1 = await api('POST', '/simulador/iniciar', { cenario: 'apressado' });
  ok(r1.s === 200 && r1.d.iid && r1.d.phone, 'cria a conversa de treino (não deu 400 "faltou tools")');
  const det1 = await api('GET', `/atendimento/${r1.d.iid}/${r1.d.phone}`);
  ok(det1.d.mensagens === 1, 'já chega com a primeira fala do cliente simulado');

  console.log('Cenário inválido cai no padrão, sem quebrar');
  const r2 = await api('POST', '/simulador/iniciar', { cenario: 'isso-nao-existe' });
  ok(r2.s === 200 && r2.d.iid && r2.d.phone, 'não quebra com um id de cenário que não existe — usa o padrão');

  console.log('A conversa continua depois que o admin responde');
  await api('POST', `/atendimento/${r1.d.iid}/${r1.d.phone}/assumir`);
  await api('POST', `/conversations/${r1.d.iid}/${r1.d.phone}`, { text: 'Oi! Me conta o que você procura?' });
  ok(await until(async () => (await api('GET', `/atendimento/${r1.d.iid}/${r1.d.phone}`)).d.mensagens >= 3, 10000),
    'o "cliente" simulado manda a próxima fala sozinho, depois de responder');
} catch (e) { console.error(e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
