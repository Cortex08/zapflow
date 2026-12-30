// Teste de ponta a ponta do isolamento MULTI-EMPRESA: cria 2 empresas (ids de conexão/job
// colidindo de propósito, já que cada empresa começa seu autoincrement do 1), e confere que
// nada de uma vaza ou interfere na outra — webhook, tempo real (SSE), worker de campanhas,
// buscas do Maps e backups.  Uso: node dev/smoke-multiempresa.js
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const MP = 18081, SP = 13001, DOMAIN = 'test.local', DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-multi-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, GOOGLE_PLACES_URL: `http://127.0.0.1:${MP}`, ADMIN_PASS: 'senha-forte-1', PANEL_DOMAIN: DOMAIN };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })];
let serverOutput = '';
procs[1].stdout.on('data', d => serverOutput += d);
procs[1].stderr.on('data', d => serverOutput += d);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

// fetch() não deixa a gente escolher o cabeçalho Host (precisamos dele pra simular o
// subdomínio <empresa>.test.local sem mexer em DNS) — por isso http.request bruto aqui.
function raw(host, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request({ host: '127.0.0.1', port: SP, method, path: p, headers: { Host: host, 'Content-Type': 'application/json', ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) } },
      res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const b = Buffer.concat(chunks).toString(); let d; try { d = JSON.parse(b); } catch { d = b; } resolve({ s: res.statusCode, d }); }); });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
const apex = (m, p, b) => raw(DOMAIN, m, '/api' + p, b);
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }

/** Conecta no /api/events (SSE) de uma empresa e coleta os eventos recebidos num array. */
function ssePump(host, token) {
  const events = [];
  const req = http.request({ host: '127.0.0.1', port: SP, method: 'GET', path: '/api/events', headers: { Host: host, Authorization: 'Bearer ' + token } }, res => {
    res.setEncoding('utf8'); let buf = '';
    res.on('data', chunk => { buf += chunk; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const frame = buf.slice(0, i); buf = buf.slice(i + 2); const m = frame.match(/^data: (.*)$/m); if (m) { try { events.push(JSON.parse(m[1])); } catch {} } } });
  });
  req.end();
  return { events, close: () => req.destroy() };
}

try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);

  console.log('Cadastro de empresas (ids de conexão/job vão colidir de propósito: cada empresa começa do 1)');
  const sigA = await apex('POST', '/empresas', { empresa: 'Papelaria Azul', email: 'dono@azul.test', senha: 'senha-forte-azul' });
  const sigB = await apex('POST', '/empresas', { empresa: 'Papelaria Verde', email: 'dono@verde.test', senha: 'senha-forte-verde' });
  ok(sigA.s === 200 && sigA.d.slug && sigB.s === 200 && sigB.d.slug && sigA.d.slug !== sigB.d.slug, `empresas criadas: ${sigA.d.slug} / ${sigB.d.slug}`);
  const hostA = `${sigA.d.slug}.${DOMAIN}`, hostB = `${sigB.d.slug}.${DOMAIN}`;
  const loginA = await raw(hostA, 'POST', '/api/login', { username: 'dono@azul.test', password: 'senha-forte-azul' });
  const loginB = await raw(hostB, 'POST', '/api/login', { username: 'dono@verde.test', password: 'senha-forte-verde' });
  const tokA = loginA.d.token, tokB = loginB.d.token;
  ok(!!tokA && !!tokB, 'login funciona nas duas empresas, cada uma no seu subdomínio');
  const apiA = (m, p, b) => raw(hostA, m, '/api' + p, b, tokA);
  const apiB = (m, p, b) => raw(hostB, m, '/api' + p, b, tokB);

  console.log('Conexões (mesmo id local #1 e #2 nas duas empresas)');
  const instA1 = (await apiA('POST', '/instances', { label: 'Chip A1', daily_limit: 100 })).d;
  const instA2 = (await apiA('POST', '/instances', { label: 'Chip A2', daily_limit: 100 })).d;
  const instB1 = (await apiB('POST', '/instances', { label: 'Chip B1', daily_limit: 100 })).d;
  const instB2 = (await apiB('POST', '/instances', { label: 'Chip B2', daily_limit: 100 })).d;
  ok(instA1.id === instB1.id && instA2.id === instB2.id, `ids colidindo como esperado (A1=${instA1.id}, B1=${instB1.id}, A2=${instA2.id}, B2=${instB2.id})`);
  for (const n of [instA1.name, instA2.name, instB1.name, instB2.name]) await mock(`/mock/scan/${n}`);
  ok(await until(async () => (await apiA('GET', '/instances')).d.every(i => i.status === 'open' && i.phone) && (await apiB('GET', '/instances')).d.every(i => i.status === 'open' && i.phone)), 'os 4 chips conectaram (2 por empresa) via webhook, cada um na empresa certa');
  ok((await apiA('GET', '/instances')).d.length === 2 && (await apiB('GET', '/instances')).d.length === 2, 'cada empresa só vê os próprios 2 chips (não os 4)');

  console.log('Webhook: mensagem só aparece na empresa dona da conexão');
  await mock(`/mock/inbound/${instA1.name}`, { from: '5511900000001', text: 'Oi, empresa Azul', pushName: 'Cliente Azul' });
  ok(await until(async () => (await apiA('GET', '/conversations')).d.length === 1), 'mensagem apareceu nas conversas da empresa A');
  await sleep(500);
  ok((await apiB('GET', '/conversations')).d.length === 0, 'NÃO apareceu nas conversas da empresa B (mesmo processo, mesmo instante)');

  console.log('Tempo real (SSE): evento de uma empresa não pode vazar pra outra (bug crítico corrigido)');
  const sseA = ssePump(hostA, tokA), sseB = ssePump(hostB, tokB);
  await sleep(500); // dá tempo da conexão SSE completar o handshake antes de disparar o evento
  const antesA = sseA.events.length, antesB = sseB.events.length;
  await mock(`/mock/inbound/${instB1.name}`, { from: '5511900000099', text: 'Oi, empresa Verde (SSE)', pushName: 'Cliente Verde' });
  await until(async () => sseB.events.length > antesB, 5000);
  await sleep(600); // janela extra: se o bug ainda existisse, o vazamento chegaria nesse intervalo
  sseA.close(); sseB.close();
  ok(sseB.events.length > antesB, 'empresa B (dona do evento) recebeu o evento em tempo real');
  ok(sseA.events.length === antesA, 'empresa A NÃO recebeu nada (zero vazamento de evento entre empresas)');

  console.log('Worker de campanhas: duas campanhas ao mesmo tempo, uma por empresa, com chip #1 colidindo (bug de trava cruzada corrigido)');
  const listA = (await apiA('POST', '/lists', { name: 'Clientes Azul' })).d;
  const listB = (await apiB('POST', '/lists', { name: 'Clientes Verde' })).d;
  const numsA = Array.from({ length: 6 }, (_, i) => `Pessoa A${i};(11) 9${String(8100000 + i).padStart(8, '0')};CidadeA`).join('\n');
  const numsB = Array.from({ length: 6 }, (_, i) => `Pessoa B${i};(11) 9${String(8200000 + i).padStart(8, '0')};CidadeB`).join('\n');
  await apiA('POST', `/lists/${listA.id}/import`, { text: 'nome;telefone;cidade\n' + numsA });
  await apiB('POST', `/lists/${listB.id}/import`, { text: 'nome;telefone;cidade\n' + numsB });
  const [campA, campB] = await Promise.all([
    apiA('POST', '/campaigns', { name: 'Campanha Azul', list_id: listA.id, instance_ids: [instA1.id], message: 'Olá {{primeiro_nome}} da Azul', delay_min: 1, delay_max: 1, batch_size: 0, batch_pause: 0, window_start: 0, window_end: 24, validate_numbers: 0, start: true }),
    apiB('POST', '/campaigns', { name: 'Campanha Verde', list_id: listB.id, instance_ids: [instB1.id], message: 'Olá {{primeiro_nome}} da Verde', delay_min: 1, delay_max: 1, batch_size: 0, batch_pause: 0, window_start: 0, window_end: 24, validate_numbers: 0, start: true }),
  ]);
  ok(campA.d.total === 6 && campB.d.total === 6, 'as duas campanhas iniciaram (mesmo id de campanha nas duas empresas é possível)');
  const doneA = await until(async () => (await apiA('GET', `/campaigns/${campA.d.id}`)).d.status === 'done', 40000);
  const doneB = await until(async () => (await apiB('GET', `/campaigns/${campB.d.id}`)).d.status === 'done', 40000);
  ok(doneA && doneB, 'as duas campanhas terminaram (nenhuma travou esperando a trava "inflight" da outra empresa)');
  const cdA = (await apiA('GET', `/campaigns/${campA.d.id}`)).d, cdB = (await apiB('GET', `/campaigns/${campB.d.id}`)).d;
  ok(cdA.sent === 6 && cdB.sent === 6, `as 6 mensagens de cada empresa foram enviadas (A=${cdA.sent}, B=${cdB.sent})`);

  console.log('Buscas no Google Maps: cancelar a busca de uma empresa não pode cancelar a da outra (mesmo id de job)');
  await apiA('PUT', '/settings', { google_maps_key: 'AIzaSy-mock-key-1234567890' });
  await apiB('PUT', '/settings', { google_maps_key: 'AIzaSy-mock-key-1234567890' });
  const [jobA, jobB] = await Promise.all([
    apiA('POST', '/maps/search', { query: 'papelarias', location: 'Campinas, SP', limit: 0, max_requests: 300 }),
    apiB('POST', '/maps/search', { query: 'mercearias', location: 'Campinas, SP', limit: 0, max_requests: 300 }),
  ]);
  ok(jobA.d.id === jobB.d.id, `jobs com mesmo id local nas duas empresas (${jobA.d.id})`);
  await apiA('POST', `/maps/jobs/${jobA.d.id}/cancel`);
  await sleep(400);
  const statusAAposCancelar = (await apiA('GET', `/maps/jobs/${jobA.d.id}`)).d.job.status;
  ok(statusAAposCancelar === 'cancelled' || statusAAposCancelar === 'done', `busca da empresa A foi cancelada (status=${statusAAposCancelar})`);
  const terminouB = await until(async () => { const s = (await apiB('GET', `/maps/jobs/${jobB.d.id}`)).d.job.status; return s === 'done' || s === 'error'; }, 30000);
  const statusB = (await apiB('GET', `/maps/jobs/${jobB.d.id}`)).d.job;
  ok(terminouB && statusB.status === 'done' && statusB.found > 0, `busca da empresa B NÃO foi afetada e terminou normalmente (status=${statusB.status}, encontrados=${statusB.found})`);

  console.log('Backups: pasta e lista são isoladas por empresa, e uma empresa não baixa o backup da outra');
  const bkA = await apiA('POST', '/sistema/backups');
  ok(bkA.d?.nome, `backup manual criado na empresa A (${bkA.d?.nome})`);
  // Testa o download ANTES da empresa B ter qualquer backup próprio: se as pastas fossem
  // compartilhadas, B enxergaria e baixaria o arquivo da A só de saber o nome.
  const tentaBaixarDeOutra = await apiB('GET', `/sistema/backups/${bkA.d.nome}`);
  ok(tentaBaixarDeOutra.s === 404, 'empresa B não consegue baixar o backup da empresa A mesmo sabendo o nome exato do arquivo (pasta separada)');
  const bkB = await apiB('POST', '/sistema/backups');
  ok(bkB.d?.nome, `backup manual criado na empresa B (${bkB.d?.nome})`);
  const listaA = (await apiA('GET', '/sistema/backups')).d, listaB = (await apiB('GET', '/sistema/backups')).d;
  ok(listaA.pasta !== listaB.pasta, `cada empresa tem sua própria pasta de backup (A="${listaA.pasta}", B="${listaB.pasta}")`);
  // Os nomes de arquivo (data+hora até o minuto) podem colidir entre empresas — o que importa é
  // que CADA LISTA só enxerga 1 arquivo (o próprio), nunca 2 (o que aconteceria se a pasta fosse
  // compartilhada, mesmo quando os nomes batem por coincidência).
  ok(listaA.lista.length === 1 && listaB.lista.length === 1, `cada empresa vê só o próprio backup na lista (A tem ${listaA.lista.length}, B tem ${listaB.lista.length})`);

  console.log('Índice global da conexão desatualizado/errado (como ficou depois da fantasma de empresa "default") se autocorrige');
  // Simula o estrago que o bug da empresa fantasma (corrigido no commit 2e6da5e) deixou pra trás:
  // uma conexão de verdade (instB1, da empresa B) cujo instance_index (mapa global) aponta pra
  // OUTRA empresa (A) — exatamente como ficava quando a empresa "default" virava fantasma a cada
  // reinício e o índice, gravado na hora da criação, ficava com o id antigo/errado.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { getCompanyBySlug, registerInstanceOwner } from ${JSON.stringify(path.join(root, 'lib/tenancy.js'))};
    const errada = getCompanyBySlug(${JSON.stringify(sigA.d.slug)});
    registerInstanceOwner(${JSON.stringify(instB1.name)}, errada.id, 'whatsapp');
  `], { env });
  await mock(`/mock/inbound/${instB1.name}`, { from: '5511900000077', text: 'Índice errado, mas a mensagem tem que chegar', pushName: 'Cliente Verde 2' });
  ok(await until(async () => (await apiB('GET', '/conversations')).d.some(c => c.last_text?.includes('Índice errado'))), 'mesmo com o índice apontando pra empresa errada, a mensagem chegou na empresa DONA de verdade (autocorrigido sem reiniciar nada)');
  await sleep(500);
  ok(!(await apiA('GET', '/conversations')).d.some(c => c.last_text?.includes('Índice errado')), 'NÃO vazou pra empresa errada (a que o índice old apontava)');
  await mock(`/mock/inbound/${instB1.name}`, { from: '5511900000078', text: 'Segunda mensagem, já com o índice corrigido', pushName: 'Cliente Verde 2' });
  ok(await until(async () => (await apiB('GET', '/conversations')).d.some(c => c.last_text?.includes('índice corrigido'))), 'índice já ficou consertado — a próxima mensagem continua chegando certa, sem precisar corrigir de novo');

  console.log('Checando se alguma rotina de fundo (worker/instagram/messenger/saúde/disco/backup) quebrou com 2+ empresas');
  ok(!/lib\/(worker|ig|msn|saude|disco|backup|maps|tenancy)\.js/i.test(serverOutput) && !/at\s+\S+\s+\(file:.*lib\//.test(serverOutput), 'nenhum erro/stack trace das rotinas de fundo no log do servidor');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill());
fs.rmSync(DATA, { recursive: true, force: true });
if (fails) { console.log('\n--- log do servidor (para investigar) ---\n' + serverOutput.slice(-4000)); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
