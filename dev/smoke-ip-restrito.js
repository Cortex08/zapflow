// Teste de ponta a ponta: restrição de acesso por IP (por empresa, opcional, em Configurações).
// Uso: node dev/smoke-ip-restrito.js
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18293, SP = 13213, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfip-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
let token = '';
// `ip` simula o X-Forwarded-For que o nginx-proxy acrescentaria de verdade (o servidor sempre
// confia só no ÚLTIMO endereço dessa lista — ver clientIp() em server.js).
const api = async (m, p, b, { ip, tok = token, headers: raw } = {}) => {
  const headers = { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(raw || {}) };
  const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers, body: b ? JSON.stringify(b) : undefined });
  return { s: r.status, d: await r.json().catch(() => ({})) };
};
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
// fetch() não deixa a gente escolher o cabeçalho Host de verdade (precisamos dele pra simular
// a visita na apex pública meuzapflow.tech sem mexer em DNS) — por isso http.request bruto aqui.
function rawHost(host, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: SP, method: 'GET', path: p, headers: { Host: host } },
      res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ s: res.statusCode, b: Buffer.concat(chunks).toString() })); });
    req.on('error', reject); req.end();
  });
}
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;

  console.log('Antes de ligar: ninguém é bloqueado');
  ok((await api('GET', '/settings')).s === 200, 'configurações acessíveis sem restrição nenhuma');

  console.log('Landing pública (apex): JS externo, não bloqueado pelo CSP');
  // Regressão real que já aconteceu: o JS dos botões "Entrar"/"Criar minha conta" da landing
  // era inline, e o CSP do servidor (script-src 'self', em HEADERS no server.js) bloqueia
  // <script> inline sem nenhum aviso visível — o botão simplesmente não fazia nada. A landing
  // nunca pode voltar a depender de JS inline, e o arquivo externo precisa estar acessível.
  const landingHtml = await rawHost('meuzapflow.tech', '/');
  ok(!/<script>[^<]/.test(landingHtml.b), 'landing.html não tem <script> inline (bloqueado pelo CSP)');
  const landingJsAntes = await rawHost('meuzapflow.tech', '/landing.js');
  ok(landingJsAntes.s === 200 && landingJsAntes.b.includes('abrirE'), 'landing.js é servido de verdade (contém o JS dos modais)');

  console.log('Validações ao salvar');
  ok((await api('PUT', '/settings', { ip_restrito_on: true, ip_restrito_lista: '' }, { ip: '203.0.113.9' })).s === 400, 'recusa ligar sem nenhum IP na lista');
  ok((await api('PUT', '/settings', { ip_restrito_lista: '200.150.10.5, não-é-ip, 200.150.10.0/24' }, { ip: '203.0.113.9' })).s === 400, 'recusa entrada inválida na lista');

  console.log('Antes de ligar: cria um atendente pra testar a restrição por papel');
  const criaAtend = await api('POST', '/users', { username: 'atendente.teste', password: 'senha-forte-456', role: 'atendente', nome: 'Atendente Teste' });
  ok(criaAtend.s === 200, `atendente de teste criado (status=${criaAtend.s})`);

  console.log('Liga a restrição com o IP do escritório (203.0.113.9) e uma faixa (203.0.113.16/28)');
  const lig = await api('PUT', '/settings', { ip_restrito_lista: '203.0.113.9\n203.0.113.16/28', ip_restrito_on: true }, { ip: '203.0.113.9' });
  ok(lig.s === 200, `restrição ligada (status=${lig.s})`);

  console.log('Admin NUNCA é bloqueado por IP — só atendente fica preso ao escritório');
  // Pedido de verdade do dono do ZapFlow: ele (admin) precisa conseguir entrar de qualquer
  // lugar; só a equipe (atendente) fica travada no IP do escritório. A checagem de papel só
  // dá pra fazer DEPOIS do login (é o token que diz quem é quem) — por isso o teste usa o
  // token do admin direto, sem X-Forwarded-For nenhum (equivale a vir de qualquer IP aleatório).
  const adminSemIp = await api('GET', '/settings'); ok(adminSemIp.s === 200, 'admin acessa /settings sem nenhum X-Forwarded-For (IP aleatório)');
  const adminIpEstranho = await api('GET', '/settings', undefined, { ip: '8.8.8.8' }); ok(adminIpEstranho.s === 200, 'admin acessa de um IP qualquer, fora da lista');
  const loginAdminFora = await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' }, { ip: '9.9.9.9' });
  ok(loginAdminFora.s === 200 && loginAdminFora.d.token, 'admin consegue logar de fora do IP liberado');

  const tokenAtend = (await api('POST', '/login', { username: 'atendente.teste', password: 'senha-forte-456' }, { ip: '203.0.113.9' })).d.token;
  ok(!!tokenAtend, 'atendente consegue logar de dentro do IP liberado (pra pegar o token de teste)');
  const loginAtendFora = await api('POST', '/login', { username: 'atendente.teste', password: 'senha-forte-456' }, { ip: '9.9.9.9' });
  ok(loginAtendFora.s === 403, 'atendente NÃO consegue logar de fora do IP liberado');
  const atendForaComToken = await api('GET', '/equipe', undefined, { ip: '9.9.9.9', tok: tokenAtend });
  ok(atendForaComToken.s === 403, 'atendente com token válido, mas de IP de fora, continua bloqueado (não é só o login)');
  const atendDentro = await api('GET', '/equipe', undefined, { ip: '203.0.113.9', tok: tokenAtend });
  ok(atendDentro.s === 200, 'atendente de dentro do IP liberado acessa normalmente');

  console.log('Bloqueios e liberações (pro atendente, que é quem a restrição trava de verdade)');
  const semIp = await api('GET', '/equipe', undefined, { tok: tokenAtend }); ok(semIp.s === 403, 'sem X-Forwarded-For (IP não bate) → bloqueado');
  const ipErrado = await api('GET', '/equipe', undefined, { ip: '8.8.8.8', tok: tokenAtend }); ok(ipErrado.s === 403, 'IP fora da lista → bloqueado');
  const ipCerto = await api('GET', '/equipe', undefined, { ip: '203.0.113.9', tok: tokenAtend }); ok(ipCerto.s === 200, 'IP exato da lista → liberado');
  const ipFaixa = await api('GET', '/equipe', undefined, { ip: '203.0.113.20', tok: tokenAtend }); ok(ipFaixa.s === 200, 'IP dentro da faixa CIDR (203.0.113.16/28) → liberado');
  const ipForaFaixa = await api('GET', '/equipe', undefined, { ip: '203.0.113.32', tok: tokenAtend }); ok(ipForaFaixa.s === 403, 'IP fora da faixa CIDR → bloqueado');
  const spoof = await api('GET', '/equipe', undefined, { headers: { 'X-Forwarded-For': '203.0.113.9, 8.8.8.8' }, tok: tokenAtend }); ok(spoof.s === 403, 'pega sempre o ÚLTIMO IP da lista (o que o proxy acrescentou), não o primeiro (que o cliente pode inventar)');
  // Falha de segurança real encontrada e corrigida: clientIp() confiava em Cf-Connecting-Ip
  // sem checar quem conectou de verdade — qualquer um de fora, batendo direto no domínio
  // (sem passar pelo túnel Cloudflare de verdade), podia inventar esse cabeçalho com o IP do
  // escritório e furar a restrição inteira (admin incluso). Agora só é aceito quando o socket
  // que conectou é mesmo o container do túnel (zapflow_tunnel) — neste teste local, sem esse
  // container, o cabeçalho tem que ser sempre ignorado.
  const cfForjado = await api('GET', '/equipe', undefined, { headers: { 'Cf-Connecting-Ip': '203.0.113.9' }, tok: tokenAtend });
  ok(cfForjado.s === 403, 'Cf-Connecting-Ip forjado (sem vir de verdade do container do túnel) não libera nada');

  console.log('Rotas que precisam continuar sempre abertas');
  const settingsComToken = await api('GET', '/settings', undefined, { ip: '203.0.113.9' });
  const kParam = settingsComToken.d.webhook_url.match(/[?&]k=([^&]+)/)[1];
  const wh = await fetch(`http://127.0.0.1:${SP}/webhook/evolution?k=${kParam}`, { method: 'POST', body: '{}' });
  ok(wh.status !== 403, `webhook da Evolution não é bloqueado pela restrição (status=${wh.status})`);
  const cadastro = await fetch(`http://127.0.0.1:${SP}/api/empresas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empresa: 'Empresa Teste IP', email: 'teste-ip@example.com', senha: 'senha-forte-123' }) });
  ok(cadastro.status !== 403, `cadastro de empresa nova não é bloqueado pela restrição (status=${cadastro.status})`);
  // precisa do Host de verdade (meuzapflow.tech, o PANEL_DOMAIN padrão — este teste não troca
  // essa variável) pra cair no caminho do "apex público" de verdade, igual a visita real seria.
  const landing = await rawHost('meuzapflow.tech', '/');
  ok(landing.s !== 403, `landing pública (apex) não é bloqueada pela restrição (status=${landing.s})`);
  // Regressão real que já aconteceu: a landing tinha o JS dos modais ("Entrar"/"Criar minha
  // conta") inline, e o CSP do servidor (script-src 'self') bloqueia <script> inline sem
  // avisar o usuário — o botão simplesmente não fazia nada. Por isso o JS vive num arquivo
  // próprio (/landing.js), que também precisa estar liberado do gate da apex pública e da
  // própria restrição de IP (testado aqui, já com a restrição ligada).
  const landingJs = await rawHost('meuzapflow.tech', '/landing.js');
  ok(landingJs.s !== 403, `script da landing (/landing.js) não é bloqueado pela restrição (status=${landingJs.s})`);

  console.log('Desliga a restrição (sempre a partir do IP liberado)');
  const desl = await api('PUT', '/settings', { ip_restrito_on: false }, { ip: '203.0.113.9' });
  ok(desl.s === 200, 'restrição desligada');
  ok((await api('GET', '/settings')).s === 200, 'acesso normal de volta pra qualquer IP depois de desligar');
} catch (e) { console.log('  ✗ erro inesperado:', e.stack || e); fails++; }
finally { for (const p of procs) p.kill(); }
console.log(fails ? `\n${fails} falha(s)` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
