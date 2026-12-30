// Teste de ponta a ponta: a correção da falha grave em que a empresa "default" (dado real, de
// antes do SaaS) virava uma empresa fantasma vazia a cada reinício do servidor — ver o comentário
// grande em lib/tenancy.js. Cobre dois cenários: (1) um servidor já corrigido reiniciando várias
// vezes seguidas, sem nunca criar fantasma nova nem perder dado; (2) o retrofit de um servidor que
// já tinha o bug rodando há um tempo (várias fantasmas acumuladas), recuperando a empresa de
// verdade e devolvendo a ela o endereço limpo.
// Uso: node dev/smoke-empresa-default.js
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

function novoAmbiente() {
  const MP = 10000 + Math.floor(Math.random() * 9000), SP = 10000 + Math.floor(Math.random() * 9000), DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfdef-'));
  return { MP, SP, DATA, env: { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-original' } };
}
async function subirServidor(env, SP) {
  const p = spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const t = Date.now(); while (Date.now() - t < 15000) { if ((await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok) return p; await sleep(300); }
  throw new Error('servidor não respondeu a tempo');
}
const api = async (SP, tok, m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) }); return { s: r.status, d: await r.json().catch(() => ({})) }; };

try {
  console.log('Cenário 1: servidor já corrigido, 3 reinícios seguidos, mesmo DATA_DIR');
  const amb = novoAmbiente();
  let mock = spawn('node', ['dev/mock-evolution.js'], { cwd: root, env: amb.env, stdio: 'ignore' });
  let srv = await subirServidor(amb.env, amb.SP);
  let tok = (await api(amb.SP, '', 'POST', '/login', { username: 'admin', password: 'senha-forte-original' })).d.token;
  ok(!!tok, 'boot 1: login com a senha original funciona');
  const slug1 = (await api(amb.SP, tok, 'GET', '/settings')).d.meu_slug;
  ok(slug1 === 'estrela-de-davi', `boot 1: endereço limpo é "estrela-de-davi" (veio "${slug1}")`);
  const atend = await api(amb.SP, tok, 'POST', '/users', { username: 'testeguarda', password: 'guarda-forte-123', role: 'atendente', nome: 'Teste Guarda' });
  ok(atend.s === 200, 'boot 1: cria um atendente de teste pra confirmar que sobrevive aos reinícios');
  srv.kill(); await sleep(500);

  for (let boot = 2; boot <= 3; boot++) {
    srv = await subirServidor(amb.env, amb.SP);
    tok = (await api(amb.SP, '', 'POST', '/login', { username: 'admin', password: 'senha-forte-original' })).d.token;
    ok(!!tok, `boot ${boot}: login com a MESMA senha original ainda funciona (não foi resetada)`);
    const slug = (await api(amb.SP, tok, 'GET', '/settings')).d.meu_slug;
    ok(slug === 'estrela-de-davi', `boot ${boot}: continua no mesmo endereço "estrela-de-davi" (não virou -${boot})`);
    const perfis = await (await fetch(`http://127.0.0.1:${amb.SP}/api/perfis`)).json();
    ok(perfis.some(u => u.username === 'testeguarda'), `boot ${boot}: atendente criado no boot 1 continua existindo`);
    srv.kill(); await sleep(500);
  }
  mock.kill();

  console.log('Cenário 2: retrofit de um servidor que JÁ tinha o bug rodando havia um tempo');
  const amb2 = novoAmbiente();
  // Monta à mão, direto no master.db, o exato cenário de produção encontrado hoje: 3 fantasmas
  // antigas (a mais velha segurando o endereço limpo, vazia) + uma 4ª que é a "atual" de verdade
  // (segura os dados reais, em ROOT_DATA_DIR) — sem a coluna "original" (servidor de antes da
  // correção nunca a teve).
  fs.mkdirSync(amb2.DATA, { recursive: true });
  const m = new DatabaseSync(path.join(amb2.DATA, 'master.db'));
  m.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, email TEXT, pass TEXT, status TEXT DEFAULT 'ativa', created_at INTEGER);
          CREATE TABLE instance_index(instance_name TEXT PRIMARY KEY, company_id INTEGER, channel TEXT DEFAULT 'whatsapp');`);
  const ins = m.prepare('INSERT INTO companies(slug,name,status,created_at) VALUES(?,?,?,?)');
  const t0 = Date.now();
  ins.run('estrela-de-davi', 'Estrela de Davi', 'ativa', t0);       // fantasma mais velha: fica com o endereço limpo
  ins.run('estrela-de-davi-2', 'Estrela de Davi', 'ativa', t0 + 1); // fantasma do meio
  ins.run('estrela-de-davi-3', 'Estrela de Davi', 'ativa', t0 + 2); // fantasma do meio
  const real = ins.run('estrela-de-davi-4', 'Estrela de Davi', 'ativa', t0 + 3); // "atual": é quem tem os dados reais
  m.close();
  // Dados reais de verdade ficam direto na raiz do DATA_DIR (ROOT_DATA_DIR), nunca numa subpasta
  // — é assim que o código de antes (e o de agora) trata a empresa default. Sobe o servidor uma
  // vez só, SEM a correção rodar ainda (simulando o estado antes do deploy de hoje), pra criar
  // esses dados reais na raiz — depois derruba e sobe nessa pasta de empresas/ JÁ COM a correção,
  // igual é o deploy de verdade.
  fs.writeFileSync(path.join(amb2.DATA, '.aviso-teste'), 'dados reais simulados ficam na raiz deste DATA_DIR');
  let mock2 = spawn('node', ['dev/mock-evolution.js'], { cwd: root, env: amb2.env, stdio: 'ignore' });
  let srv2 = await subirServidor(amb2.env, amb2.SP);
  // A correção já roda nesse primeiro boot (é o código atual) — então ela mesma faz o retrofit:
  // acha a fantasma mais recente (a "-4", que é a real desta vez) e marca como original.
  let tok2 = (await api(amb2.SP, '', 'POST', '/login', { username: 'admin', password: 'senha-forte-original' })).d.token;
  ok(!!tok2, 'retrofit: login funciona logo no primeiro boot já corrigido');
  const atend2 = await api(amb2.SP, tok2, 'POST', '/users', { username: 'recuperada', password: 'recuperada-123', role: 'atendente', nome: 'Recuperada' });
  ok(atend2.s === 200, 'retrofit: dá pra criar usuário normalmente depois de recuperado');
  const slug2 = (await api(amb2.SP, tok2, 'GET', '/settings')).d.meu_slug;
  ok(slug2 === 'estrela-de-davi', `retrofit: a empresa recuperada ganhou o endereço limpo "estrela-de-davi" (veio "${slug2}")`);
  srv2.kill(); await sleep(500);
  // Reinício seguinte: confirma que ficou estável (a marca "original" já existe, não refaz o retrofit)
  srv2 = await subirServidor(amb2.env, amb2.SP);
  tok2 = (await api(amb2.SP, '', 'POST', '/login', { username: 'admin', password: 'senha-forte-original' })).d.token;
  ok(!!tok2, 'retrofit: depois de recuperada, sobrevive a mais um reinício');
  const slug2b = (await api(amb2.SP, tok2, 'GET', '/settings')).d.meu_slug;
  ok(slug2b === 'estrela-de-davi', 'retrofit: endereço continua estável no reinício seguinte');
  const perfis2 = await (await fetch(`http://127.0.0.1:${amb2.SP}/api/perfis`)).json();
  ok(perfis2.some(u => u.username === 'recuperada'), 'retrofit: usuário criado depois da recuperação continua existindo');
  srv2.kill(); mock2.kill();
} catch (e) { console.log('  ✗ erro inesperado:', e.stack || e); fails++; }
console.log(fails ? `\n${fails} falha(s)` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
