// O ZapFlow reiniciou (atualização, queda de luz, Docker) com cliente esperando resposta:
// a IA tem que retomar sozinha — antes a mensagem ficava sem resposta pra sempre.
// Uso: node dev/smoke-reinicio.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const MP = 18281, IP = 18282, SP = 13201, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfre-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste' };
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const sent = () => mock('/mock/sent');
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
const mocks = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' })];
let srv = spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; const name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ia_debounce: '2', ia_ignorar: '70009003' });
  // o servidor "cai": mensagens que estavam esperando a IA ficam só no banco
  srv.kill('SIGKILL'); await sleep(800);
  { const db = new DatabaseSync(path.join(DATA, 'zapflow.db')); const agora = Date.now();
    const ins = db.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,0)');
    ins.run(inst.id, '5511970009001', 'Bruna', 'in', 'oi, quero alugar uma casa no Jardim Varginha até 1500, 2 cômodos', agora - 20 * 60e3);   // sem resposta
    ins.run(inst.id, '5511970009002', 'Caio', 'in', 'oi', agora - 30 * 60e3);
    db.prepare("INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read,autor) VALUES(?,?,?,?,?,?,1,'ia')").run(inst.id, '5511970009002', '', 'out', 'Oi Caio! Como posso ajudar?', agora - 29 * 60e3);   // já respondida
    ins.run(inst.id, '5511970009003', 'Dani', 'in', 'oi', agora - 10 * 60e3);   // número na lista de ignorados
    ins.run(inst.id, '5511970009004', 'Edu', 'in', 'oi', agora - 6 * 3600e3);   // antiga demais (6h)
    db.close(); }
  srv = spawn('node', ['server.js'], { cwd: root, env: { ...env, RETOMADA_MS: 4000 }, stdio: ['ignore', 'ignore', 'inherit'] });
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  await mock(`/mock/scan/${name}`);
  console.log('Reinício com cliente esperando');
  ok(await until(async () => (await sent()).some(m => m.number === '5511970009001'), 40000), 'a IA retomou sozinha a conversa que ficou sem resposta no reinício');
  await sleep(8000);
  const s = await sent();
  ok(!s.some(m => m.number === '5511970009002'), 'conversa que já tinha resposta NÃO recebe mensagem de novo');
  ok(!s.some(m => m.number === '5511970009003'), 'número da lista de ignorados continua ignorado');
  ok(!s.some(m => m.number === '5511970009004'), 'mensagem velha demais (6h) não é retomada do nada');
} catch (e) { console.error(e); fails++; }
finally { srv.kill(); mocks.forEach(p => p.kill()); }
console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0);
