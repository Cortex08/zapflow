// Teste do fluxo da FOTO DO IMÓVEL: o cliente viu o anúncio no Facebook e manda a foto
// da casa. A IA tem que olhar a foto, achar o imóvel CERTO, falar os dados certos e
// perguntar "é essa?" — e nunca inventar.
// Uso: node dev/smoke-foto.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18300, IP = 18301, SP = 13300, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zffoto-'));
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
const mockIa = async (p, b = {}) => (await fetch(`http://127.0.0.1:${IP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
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
  const inst = (await api('POST', '/instances', { label: 'Foto' })).d;
  await mock('/mock/scan/' + inst.name);

  console.log('1) Foto chega e é guardada');
  await mock('/mock/foto/' + inst.name, { from: '5511999990001' });
  ok(await until(async () => fs.existsSync(path.join(DATA, 'media')) && fs.readdirSync(path.join(DATA, 'media')).length > 0, 20000), 'a foto do cliente foi salva em disco');
  ok(await until(async () => (await ultimas('5511999990001')).length > 0, 20000), 'a foto entra na conversa');

  console.log('2) A IA identifica o imóvel e pergunta se é essa');
  ok(await until(async () => (await ultimas('5511999990001')).some(m => m.dir === 'out'), 30000), 'a IA respondeu');
  const saida = (await ultimas('5511999990001')).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(saida).replace(/\n/g, ' | ').slice(0, 240));
  ok(/4 c[ôo]modos/i.test(saida), 'falou os cômodos do anúncio (4)');
  ok(/Jardim Varginha/i.test(saida), 'falou o bairro do imóvel');
  ok(/1\.200/.test(saida), 'falou o valor do imóvel');
  ok(/site\/imovel\/012/.test(saida), 'mandou o link do anúncio');
  ok(/é essa|você viu|me confirma/i.test(saida), 'perguntou se é essa casa');
  ok(!/C[óo]d(?:igo)?\.?\s*\d/i.test(saida), 'não mostrou código do imóvel');
  ok(!/3 c[ôo]modos/i.test(saida), 'não falou cômodos que não são do imóvel');

  console.log('3) A IA não confunde os dados na conversa seguinte');
  await mock('/mock/inbound/' + inst.name, { from: '5511999990001', text: 'quantos cômodos essa casa tem?' });
  ok(await until(async () => (await ultimas('5511999990001')).filter(m => m.dir === 'out').length > 1, 30000), 'respondeu a pergunta');
  const r2 = (await ultimas('5511999990001')).filter(m => m.dir === 'out').pop().text || '';
  console.log('     -> ' + String(r2).replace(/\n/g, ' | ').slice(0, 240));
  ok(!/3 c[ôo]modos/i.test(r2), 'a IA errada (3 cômodos) foi corrigida pelo sistema');
  ok(/4 c[ôo]modos/i.test(r2), 'a resposta traz os 4 cômodos do imóvel');
  ok(!/R\$\s*900/.test(r2), 'o valor errado (R$ 900) não foi para o cliente');

  console.log('4) Foto sem base64 no payload (a Evolution entrega depois)');
  await mock('/mock/fotosembase64/' + inst.name, { from: '5511999990002' });
  ok(await until(async () => (await ultimas('5511999990002')).some(m => m.dir === 'out'), 30000), 'a foto que veio sem base64 também foi tratada');
  const s2 = (await ultimas('5511999990002')).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(s2).replace(/\n/g, ' | ').slice(0, 240));
  ok(/4 c[ôo]modos|site\/imovel/i.test(s2), 'identificou o imóvel também nesse caminho');

  console.log('5) IA sem visão: honestidade (não inventa, não "acha")');
  await mockIa('/mock/visao', { erro: true });
  await mock('/mock/foto/' + inst.name, { from: '5511999990003' });
  ok(await until(async () => (await ultimas('5511999990003')).some(m => m.dir === 'out'), 30000), 'respondeu mesmo sem conseguir ver a foto');
  const s3 = (await ultimas('5511999990003')).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(s3).replace(/\n/g, ' | ').slice(0, 240));
  ok(/não consegui|n[ãa]o consegui/i.test(s3), 'disse que não conseguiu ver a foto');
  ok(!/achei/i.test(s3), 'não disse que achou um imóvel');
  ok(/link do an[úu]ncio/i.test(s3), 'pediu o link do anúncio');

  console.log('6) Foto sem informação útil: pede o link, não inventa');
  await mockIa('/mock/visao', { naoSei: true });
  await mock('/mock/foto/' + inst.name, { from: '5511999990004' });
  ok(await until(async () => (await ultimas('5511999990004')).some(m => m.dir === 'out'), 30000), 'respondeu');
  const s4 = (await ultimas('5511999990004')).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(s4).replace(/\n/g, ' | ').slice(0, 240));
  ok(/link do an[úu]ncio/i.test(s4), 'pediu o link do anúncio');
  ok(!/site\/imovel\/\d/.test(s4), 'não jogou um imóvel qualquer no cliente');

  console.log('7) Cliente que já sabe a casa e cita o anúncio (sem foto)');
  await mock('/mock/inbound/' + inst.name, { from: '5511999990005', text: 'é a casa que vi no anúncio de facebook' });
  ok(await until(async () => (await ultimas('5511999990005')).some(m => m.dir === 'out'), 30000), 'respondeu');
  const s5 = (await ultimas('5511999990005')).find(m => m.dir === 'out')?.text || '';
  console.log('     -> ' + String(s5).replace(/\n/g, ' | ').slice(0, 240));
  ok(/link do an[úu]ncio/i.test(s5), 'pediu o link do anúncio (é o que garante a casa certa)');
  ok(!/site\/imovel\/\d/.test(s5), 'não inventou qual é a casa');

  console.log('8) Caso real (22/12): foto NUNCA processada (atendente humano respondeu direto) não pode "ressuscitar" dias depois numa conversa sobre outra coisa');
  const F = '5511999990006';
  await mock('/mock/foto/' + inst.name, { from: F }); // comprovante de renda, nunca vai ser lido pela IA
  ok(await until(async () => (await ultimas(F)).length > 0, 20000), 'a foto chegou na conversa');
  // ATENDENTE HUMANO responde pelo painel, sem nunca clicar em "Gerar sugestão" — a foto fica com visto=0
  ok((await api('POST', `/conversations/${inst.id}/${F}`, { text: 'Recebi, obrigada! Vou analisar.' })).s === 200, 'atendente respondeu manualmente pelo painel');
  // dias depois, o cliente volta falando de outra coisa, sem nenhuma relação com a foto,
  // e o atendente clica em "Gerar sugestão" (igual acontece de verdade no painel)
  await mock('/mock/inbound/' + inst.name, { from: F, text: 'Meu nome é Alexandre' });
  const rF = await api('POST', `/atendimento/${inst.id}/${F}/sugestao`);
  ok(rF.s === 200, 'gerou a sugestão');
  const s6 = rF.d?.texto || '';
  console.log('     -> ' + String(s6).replace(/\n/g, ' | ').slice(0, 240));
  ok(!/recebi (a )?sua foto/i.test(s6), 'NÃO voltou a falar da foto velha (já tratada por um humano)');
  ok(!/consegui (olhar|ver)/i.test(s6), 'NÃO disse "não consegui olhar/ver" fora de contexto');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
