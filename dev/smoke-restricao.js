// Teste de ponta a ponta: restrição de conexões por atendente + presença ao vivo.  Uso: node dev/smoke-restricao.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18291, SP = 13211, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfrs-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
let token = '';
const api = async (m, p, b, tok = token) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;

  console.log('Duas conexões, cada atendente com a sua');
  const i1 = (await api('POST', '/instances', { label: 'Zap 1' })).d, i2 = (await api('POST', '/instances', { label: 'Zap 2' })).d;
  const n1 = (await api('GET', '/instances')).d.find(i => i.id === i1.id).name, n2 = (await api('GET', '/instances')).d.find(i => i.id === i2.id).name;
  await mock(`/mock/scan/${n1}`); await mock(`/mock/scan/${n2}`);
  await until(async () => (await api('GET', '/instances')).d.every(i => i.status === 'open'));

  const u1 = (await api('POST', '/users', { nome: 'Rubia', username: 'rubia_r', password: 'senha-forte-2', role: 'atendente' })).d;
  await api('PATCH', `/users/${u1.id}`, { instances: [i1.id] });
  const tokRubia = (await api('POST', '/login', { username: 'rubia_r', password: 'senha-forte-2' }, null)).d.token;

  const A = '5511970000030', B = '5511970000031';
  await mock(`/mock/inbound/${n1}`, { from: A, text: 'oi, do zap 1', pushName: 'Carla' });
  await mock(`/mock/inbound/${n2}`, { from: B, text: 'oi, do zap 2', pushName: 'Breno' });
  await until(async () => (await api('GET', '/atendimento?aba=fila')).d.rows.length === 2);

  const filaRubia = await api('GET', '/atendimento?aba=fila', null, tokRubia);
  ok(filaRubia.d.rows.length === 1 && filaRubia.d.rows[0].phone === A, 'na Fila, atendente só vê a conversa do número dela');
  ok((await api('GET', '/atendimento/contagem', null, tokRubia)).d.aguardando === 1, 'contador também já vem filtrado');

  const convRubia = await api('GET', '/conversations', null, tokRubia);
  ok(convRubia.d.length === 1 && convRubia.d[0].phone === A, 'em Conversas também só aparece o número dela');

  ok((await api('GET', `/atendimento/${i1.id}/${A}`, null, tokRubia)).s === 200, 'abre o detalhe da conversa do número dela, de boa');
  const bloq = await api('GET', `/atendimento/${i2.id}/${B}`, null, tokRubia);
  ok(bloq.s === 403, 'digitando a URL/ID do outro número na mão, toma 403 mesmo assim');
  ok((await api('POST', `/atendimento/${i2.id}/${B}/assumir`, {}, tokRubia)).s === 403, 'nem consegue assumir a conversa do outro número');
  ok((await api('GET', `/conversations/${i2.id}/${B}`, null, tokRubia)).s === 403, 'nem abre o histórico de Conversas do outro número');

  ok((await api('GET', `/atendimento/${i2.id}/${B}`)).s === 200, 'admin continua vendo tudo, sem nenhuma restrição');
  const filaAdmin = await api('GET', '/atendimento?aba=fila');
  ok(filaAdmin.d.rows.length === 2, 'admin vê a fila inteira, as duas conversas');

  console.log('Presença ao vivo (quem está online e em qual tela)');
  await api('POST', '/presenca', { pagina: 'atendimento' }, tokRubia);
  const pres1 = await api('GET', '/equipe/presenca');
  const rubiaPres = pres1.d.find(p => p.username === 'rubia_r');
  ok(rubiaPres?.online === true && rubiaPres?.pagina === 'Atendimento', 'depois de avisar, aparece online e na tela certa pro admin');
  const adminPres = pres1.d.find(p => p.username === 'admin');
  ok(adminPres && adminPres.online === false, 'quem nunca avisou nada aparece como offline');
  ok((await api('GET', '/equipe/presenca', null, tokRubia)).s === 403, 'atendente não consegue ver a presença de todo mundo (só admin)');
  ok((await api('POST', '/presenca', { pagina: 'dashboard' }, tokRubia)).s === 200, 'atendente consegue avisar a própria presença (rota liberada pra equipe)');
} catch (e) { console.error(e); fails++; }
procs.forEach(p => p.kill());
console.log(fails ? `\n${fails} falha(s) ✗` : '\nTudo certo ✓');
process.exit(fails ? 1 : 0);
