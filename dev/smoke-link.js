// Teste do LINK DO ANÚNCIO: o cliente já sabe a casa e manda o link (ou o código).
// A IA NÃO pode pedir o link de novo — ela tem que trazer a ficha daquele imóvel.
// Uso: node dev/smoke-link.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18320, IP = 18321, SP = 13320, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zflink-'));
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
const sim = async (messages) => (await api('POST', '/ia/simular', { messages })).d.text || '';
const LINK = 'https://crmestrela.vercel.app/site/imovel/012';
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b', ia_debounce: '2', site_url: 'https://crmestrela.vercel.app' });

  console.log('1) Cliente manda o LINK do anúncio (sozinho)');
  const t1 = await sim([{ role: 'user', content: LINK }]);
  console.log('     -> ' + String(t1).replace(/\n/g, ' | ').slice(0, 220));
  ok(!/me manda o link|manda o link do an[úu]ncio/i.test(t1), 'NÃO pediu o link de novo');
  ok(/Jardim Varginha/i.test(t1), 'trouxe o bairro do imóvel do link');
  ok(/1\.200/.test(t1), 'trouxe o valor do imóvel do link');
  ok(/site\/imovel\/012/.test(t1), 'trouxe o link do anúncio');
  ok(/é essa|casa que voc[êe] viu|esse im[óo]vel/i.test(t1), 'confirmou com o cliente');

  console.log('2) Cliente manda o link e DEPOIS fala "é a do anúncio"');
  const t2 = await sim([{ role: 'user', content: LINK }, { role: 'assistant', content: 'Recebi! É essa?' }, { role: 'user', content: 'é a casa que vi no anúncio' }]);
  console.log('     -> ' + String(t2).replace(/\n/g, ' | ').slice(0, 220));
  ok(!/me manda o link|manda o link do an[úu]ncio/i.test(t2), 'NÃO pediu o link de novo');
  ok(/Jardim Varginha/i.test(t2), 'trouxe a ficha do imóvel');

  console.log('3) Cliente fala do anúncio SEM ter mandado link (aqui pode pedir)');
  const t3 = await sim([{ role: 'user', content: 'é a casa que vi no anúncio do facebook' }]);
  console.log('     -> ' + String(t3).replace(/\n/g, ' | ').slice(0, 220));
  ok(/me manda o link/i.test(t3), 'pede o link (ainda não recebeu)');
  ok(!/site\/imovel\/\d/.test(t3), 'não inventou qual é a casa');

  console.log('4) Cliente manda um link do FACEBOOK (não dá para ler o imóvel)');
  const t4 = await sim([{ role: 'user', content: 'olha o link do anúncio https://www.facebook.com/estreladedavi/posts/123456789' }]);
  console.log('     -> ' + String(t4).replace(/\n/g, ' | ').slice(0, 220));
  ok(!/me manda o link|manda o link do an[úu]ncio/i.test(t4), 'NÃO pediu o link de novo');
  ok(/c[óo]digo/i.test(t4), 'pede o CÓDIGO do anúncio');
  ok(!/site\/imovel\/\d/.test(t4), 'não mostrou imóvel nenhum');

  console.log('5) Cliente manda o link de um imóvel que não existe no CRM');
  const t5 = await sim([{ role: 'user', content: 'https://crmestrela.vercel.app/site/imovel/999' }]);
  console.log('     -> ' + String(t5).replace(/\n/g, ' | ').slice(0, 220));
  ok(!/Jardim Varginha/i.test(t5), 'não mostrou outro imóvel no lugar');
  ok(/n[ãa]o est[áa] no meu sistema|n[ãa]o achei/i.test(t5), 'avisou que não está no sistema');
  console.log('6) Fim a fim no WhatsApp: link → ficha → "quantos cômodos?" (a trava tem que corrigir)');
  const inst = (await api('POST', '/instances', { label: 'Link' })).d;
  await (await fetch(`http://127.0.0.1:${MP}/mock/scan/${inst.name}`, { method: 'POST' })).json();
  const phone = '5511999990077';
  const ultimas = async () => {
    const convs = (await api('GET', '/conversations')).d;
    const c = convs.find(x => x.phone === phone); if (!c) return [];
    return (await api('GET', `/conversations/${c.instance_id}/${c.phone}`)).d.messages || [];
  };
  await (await fetch(`http://127.0.0.1:${MP}/mock/inbound/${inst.name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: phone, text: LINK }) })).json();
  ok(await until(async () => (await ultimas()).some(m => m.dir === 'out'), 30000), 'a IA respondeu a ficha do anúncio');
  const primeira = (await ultimas()).filter(m => m.dir === 'out').pop()?.text || '';
  console.log('     -> ' + String(primeira).replace(/\n/g, ' | ').slice(0, 200));
  ok(/Jardim Varginha/.test(primeira), 'mandou a ficha do imóvel do link');
  await (await fetch(`http://127.0.0.1:${MP}/mock/inbound/${inst.name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: phone, text: 'quantos cômodos essa casa tem?' }) })).json();
  ok(await until(async () => (await ultimas()).filter(m => m.dir === 'out').length > 1, 30000), 'respondeu a pergunta dos cômodos');
  const segunda = (await ultimas()).filter(m => m.dir === 'out').pop().text || '';
  console.log('     -> ' + String(segunda).replace(/\n/g, ' | ').slice(0, 200));
  ok(!/3 c[ôo]modos/i.test(segunda), 'a resposta errada da IA (3 cômodos) NÃO foi para o cliente');
  ok(/4 c[ôo]modos/i.test(segunda), 'a resposta traz os 4 cômodos do imóvel do link');
  console.log('7) Número que NÃO é código ("minha casa 500") não vira imóvel');
  const t7 = await sim([{ role: 'user', content: 'minha casa 500 fica no centro' }]);
  console.log('     -> ' + String(t7).replace(/\n/g, ' | ').slice(0, 200));
  ok(!/não est[áa] no meu sistema/i.test(t7), 'não treated o número da casa como código de imóvel');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
