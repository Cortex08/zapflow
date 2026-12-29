// Teste da CONVERSA da Atendente IA: o roteiro que o dono pediu.
//   oi → o que você procura? → alugar → qual bairro? → busca → fotos com link → dúvida de locação
// Usa o CRM e a IA simulados (dev/mock-ia.js). Uso: node dev/smoke-conversa.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18281, IP = 18282, SP = 13201, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfconv-'));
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
const iaCalls = async () => (await fetch(`http://127.0.0.1:${IP}/mock/calls`)).json();
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }
const sim = async (...msgs) => (await api('POST', '/ia/simular', { messages: msgs.map(([role, content]) => ({ role, content })) })).d;
const buscas = async () => (await iaCalls()).rpc.filter(r => r.fn === 'ia_buscar_imoveis').length;
const sys2 = async () => (await iaCalls()).lastSystem;
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b', ia_debounce: '2', site_url: 'https://crmestrela.vercel.app' });

  console.log('1) Cumprimento abre a conversa');
  const s1 = await sim(['user', 'oi']);
  ok(/alugar|comprar/i.test(s1.text), `cumprimenta e pergunta o que procura ("${String(s1.text).slice(0, 70)}")`);
  ok(await buscas() === 0, 'NÃO buscou imóvel no primeiro oi');

  console.log('2) "quero alugar" → pergunta, não mostra');
  const n1 = await buscas();
  const s2 = await sim(['user', 'oi'], ['assistant', s1.text], ['user', 'quero alugar']);
  ok(await buscas() === n1, 'NÃO buscou imóvel sem bairro/valor/cômodos');
  ok(/\?/.test(s2.text), `perguntou algo para continuar ("${String(s2.text).slice(0, 70)}")`);
  ok(!/Cód\.\s*\d/.test(s2.text), 'não jogou imóvel na cara do cliente');

  console.log('3) com bairro, mas sem valor/cômodos → pergunta o VALOR primeiro');
  const n2 = await buscas();
  const s3 = await sim(['user', 'oi'], ['assistant', s1.text], ['user', 'quero alugar'], ['assistant', s2.text], ['user', 'no Jd. Varginha']);
  ok(await buscas() === n2, 'AINDA NÃO buscou: falta valor e cômodos');
  ok(/\?/.test(s3.text), `perguntou algo ("${String(s3.text).slice(0, 70)}")`);
  ok(/1[.\s]?500|valor|pagar|m[eê]s|m[eé]dio/i.test(s3.text), `perguntou até quanto o cliente paga ("${String(s3.text).slice(0, 70)}")`);
  ok(!/achei|encontrei/i.test(s3.text), 'NÃO jogou imóvel mesmo com o bairro');

  console.log('3b) com bairro + cômodos + valor → busca e mostra UM imóvel (sem código)');
  const n3b = await buscas();
  const s3b = await sim(['user', 'oi'], ['assistant', s1.text], ['user', 'quero alugar'], ['assistant', s2.text], ['user', 'no Jd. Varginha'], ['assistant', s3.text], ['user', '2 cômodos, até 1.500']);
  ok(await buscas() > n3b, 'agora sim buscou no CRM');
  ok(/achei|encontrei/i.test(s3b.text), 'abriu com "achei..."');
  ok(/no seu estilo|no estilo|parecido/i.test(s3b.text), `falou em estilo/parecido ("${String(s3b.text).slice(0, 60)}")`);
  ok(/Jardim Varginha/.test(s3b.text) && /R\$/.test(s3b.text), 'mostrou o imóvel com bairro e valor');
  ok(!/C[óo]d(?:igo)?\.?\s*\d/i.test(s3b.text), 'NÃO mostrou o código do imóvel');
  ok(/c[ôo]modo/i.test(s3b.text), 'mostrou a descrição do imóvel');
  ok(!/descrição:/i.test(s3b.text), 'não despejou o texto do anúncio cru');
  ok(!/ · /.test(s3b.text), 'a descrição NÃO tem "·" no meio da frase');
  ok(/site\/imovel\/\d{2,4}/.test(s3b.text), 'a lista tem o link do anúncio (sem ele o cliente não acha o imóvel)');
  ok(/fotos/i.test(s3b.text), 'perguntou se quer ver as fotos');
  // só UM imóvel por mensagem
  const linhasImovel = s3b.text.split('\n').filter(l => /R\$\s*\d/.test(l));
  ok(linhasImovel.length <= 1, `mandou só UM imóvel (${linhasImovel.length} na mensagem)`);

  console.log('3c) a IA pergunta o tamanho e o cliente responde SÓ "3"');
  const n3c = await buscas();
  const s3c = await sim(['user', 'quero alugar uma casa no Jd. Varginha até 1.500'],
    ['assistant', 'Perfeito! E quantos cômodos você precisa?'], ['user', '3']);
  ok(await buscas() > n3c, 'a resposta solta ("3") dispara a busca');
  ok(!/1 cômodo/i.test(s3c.text), `NÃO voltou a kitnet de 1 cômodo ("${String(s3c.text).slice(0, 90)}")`);
  ok(/3 cômodos/i.test(s3c.text), `mostrou imóvel de 3 cômodos ("${String(s3c.text).slice(0, 90)}")`);

  console.log('4) dúvida de locação → resposta em texto, sem imóvel');
  const n3 = await buscas();
  const s4 = await sim(['user', 'oi'], ['assistant', s1.text], ['user', 'qual o valor do depósito?']);
  ok(await buscas() === n3, 'NÃO buscou imóvel para pergunta de caução');
  ok(!/Cód\.\s*\d/.test(s4.text), 'não respondeu com código de imóvel');
  ok(/2 aluguéis|deposito|cau[cç][ãa]o/i.test(s4.text), `respondeu o valor do depósito ("${String(s4.text).slice(0, 80)}")`);

  console.log('5) fotos → sempre com o link do site');
  const s5 = await sim(['user', 'quero ver as fotos da 012']);
  ok(/sendMedia|enviar_fotos/.test(JSON.stringify(s5.trace)), 'chamou enviar_fotos');
  ok((s5.fotos || []).length > 0, 'as fotos foram anexadas');
  ok((s5.fotos || []).some(f => /\/site\/imovel\/012/.test(f.legenda || '')), 'a legenda das fotos tem o link do site');
  ok(/site\/imovel\/012/.test(s5.text), 'a mensagem para o cliente tem o link do site');

  console.log('6) como fechar a locação → responde com o documento oficial');
  const s6 = await sim(['user', 'como eu faço para fechar a locação?']);
  ok(/documentação|pagamento|contrato/i.test(s6.text), 'explicou o passo a passo do fechamento');
  ok(!/vou (confirmar|perguntar|verificar)/i.test(s6.text), 'não fugiu para o corretor');
  ok(/PASSO A PASSO/i.test(await sys2()), 'o documento de locação entra no prompt');

  console.log('7) dúvida de caução → confiante');
  const s7 = await sim(['user', 'qual o valor do depósito?']);
  ok(!/vou (confirmar|perguntar|verificar)|não (sei|tenho)/i.test(s7.text), 'respondeu com segurança');
  ok(!/C[óo]d(?:igo)?\.?\s*\d/i.test(s7.text), 'não respondeu com código');

  console.log('8) o prompt ensinado no painel');
  const sys = (await iaCalls()).lastSystem;
  ok(/ENTENDE o que o cliente quer/.test(sys) && /NÃO mostre imóveis ainda/.test(sys), 'prompt manda conversar antes de buscar');
  ok(/bairro → VALOR MÁXIMO → cômodos/.test(sys), 'prompt manda perguntar bairro, depois VALOR, depois cômodos');
  ok(/COMO VOCÊ DESCREVE UM IMÓVEL/.test(sys) && /descrição do anúncio do site/.test(sys), 'prompt manda usar a descrição do site');
  ok(/SEMPRE mande também o link do imóvel/.test(sys), 'prompt manda mandar o link junto das fotos');

  console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK');
} catch (e) { console.error('ERRO:', e); fails++; }
finally { for (const p of procs) { try { p.kill(); } catch {} } }
process.exit(fails ? 1 : 0);
