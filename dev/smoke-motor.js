// Teste do motor da IA: garante que a Estela NUNCA caia para o Ollama quando o dono
// liga o modo "só a nuvem", e que avise o cliente e passe a bola para um corretor.
//   node dev/smoke-motor.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';

const MP = 18381, IP = 18382, SP = 13401, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfmot-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// O mock da nuvem responde 500 SEMPRE — é o que falta para a IA cair no fallback.
const nuvemMock = http.createServer((req, res) => {
  res.writeHead(500, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'nuvem fora do ar (simulado)' } }));
});

const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA,
  EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`,
  ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }),
  spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' }),
  spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const iaCalls = async () => (await fetch(`http://127.0.0.1:${IP}/mock/calls`)).json();
const sent = () => mock('/mock/sent');
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }

try {
  await new Promise(r => nuvemMock.listen(18501, r));
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;

  // configura: nuvem como motor, apontando para o mock que sempre falha
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key',
    ia_provedor: 'nuvem', ia_api_url: 'http://127.0.0.1:18501/v1', ia_api_model: 'claude-sonnet-5-5', ia_api_key: 'chave-teste' });

  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; const name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');

  console.log('1) Nuvem configurada');
  const cfg = (await api('GET', '/ia')).d;
  ok(cfg.ia_provedor === 'nuvem' && cfg.ia_api_model === 'claude-sonnet-5-5', 'a nuvem é o motor com o modelo escolhido');
  ok(cfg.ia_so_nuvem === '' || cfg.ia_so_nuvem === '0', 'por padrão o fallback para o Ollama é permitido');

  console.log('2) Com fallback ligado (padrão) → usa o Ollama');
  const A = '5511970000001';
  await mock(`/mock/inbound/${name}`, { from: A, text: 'quero alugar uma casa', pushName: 'Carla' });
  await until(async () => (await iaCalls()).chat > 0, 20000);
  ok((await iaCalls()).chat > 0, 'a IA local respondeu (a nuvem falhou, então caiu para o Ollama)');
  ok(await until(async () => (await sent()).some(m => m.number === A), 15000), 'o cliente recebeu resposta');
  let m = (await api('GET', '/ia/motor')).d;
  ok(m.ativo === 'local' && m.em_fallback === true, `o painel mostra "Local (fallback)" (ativo=${m.ativo}, fallback=${m.em_fallback})`);
  ok(!!m.erro_nuvem, `o painel mostra o erro da nuvem ("${m.erro_nuvem}")`);

  console.log('3) Modo "só a nuvem" → NÃO usa o Ollama');
  await api('PUT', '/ia', { ia_so_nuvem: '1' });
  ok((await api('GET', '/ia')).d.ia_so_nuvem === '1', 'a opção "só a nuvem" ficou salva');
  const chatAntes = (await iaCalls()).chat;
  const B = '5511970000002';
  await mock(`/mock/inbound/${name}`, { from: B, text: 'quero alugar uma casa', pushName: 'Bruno' });
  await sleep(6000);
  ok((await iaCalls()).chat === chatAntes, 'a IA local NÃO respondeu (o contador do Ollama ficou igual)');
  ok(await until(async () => (await sent()).some(x => x.number === B && /corretor|instabilidade|atendimento/i.test(x.text)), 12000),
    'o cliente recebeu o aviso de que um corretor vai atender');
  const conv = (await api('GET', '/ia/conversas')).d.find(x => x.phone === B);
  ok(conv && conv.handoff, 'a conversa foi marcada para atendimento humano (handoff)');
  const m2 = (await api('GET', '/ia/motor')).d;
  ok(m2.travado_na_nuvem === true, 'o painel avisa que a IA está travada na nuvem');
  ok(m2.erro_nuvem, 'o painel guarda o motivo da falha da nuvem');

  console.log('4) Desligar o "só a nuvem" volta ao normal');
  await api('PUT', '/ia', { ia_so_nuvem: '0' });
  ok((await api('GET', '/ia')).d.ia_so_nuvem === '0', 'desligou');
  ok((await api('GET', '/ia/motor')).d.travado_na_nuvem === false, 'o painel não mostra mais o cadeado');

  console.log('5) Nuvem funcionando + "só a nuvem" → responde pela nuvem');
  nuvemMock.close();
  await new Promise(r => http.createServer((req, res) => {
    const c = []; req.on('data', d => c.push(d));
    req.on('end', () => {
      let body = {}; try { body = JSON.parse(Buffer.concat(c).toString() || '{}'); } catch {}
      const fala = String(body.messages?.[body.messages.length - 1]?.content || '');
      const tools = body.tools || [];
      const querBuscar = /quero alugar|quero comprar/i.test(fala);
      const msg = querBuscar && tools.some(t => t.function.name === 'buscar_imoveis')
        ? { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'buscar_imoveis', arguments: JSON.stringify({ finalidade: 'aluguel' }) } }] }
        : { role: 'assistant', content: 'Oi! Aqui é a Estela 😊 Você procura imóvel pra alugar ou pra comprar?' };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: msg }] }));
    });
  }).listen(18501, r));
  await api('PUT', '/ia', { ia_so_nuvem: '1' });
  const chatAntes2 = (await iaCalls()).chat;
  const C = '5511970000003';
  await mock(`/mock/inbound/${name}`, { from: C, text: 'oi, tudo bem?', pushName: 'Carla' });
  await until(async () => (await sent()).some(x => x.number === C), 15000);
  ok((await sent()).some(x => x.number === C && /Estela/.test(x.text)), 'a nuvem respondeu (a IA local nem foi chamada)');
  ok((await iaCalls()).chat === chatAntes2, 'a IA local NÃO foi chamada — a nuvem deu conta');
  const m3 = (await api('GET', '/ia/motor')).d;
  ok(m3.ativo === 'nuvem' && m3.travado_na_nuvem === true, 'o painel mostra "Nuvem" com o cadeado');
} catch (e) { console.error('ERRO:', e); fails++; }
finally {
  for (const p of procs) { try { p.kill(); } catch {} }
  try { nuvemMock.close(); } catch {}
  fs.rmSync(DATA, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
