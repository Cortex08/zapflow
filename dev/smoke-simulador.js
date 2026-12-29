// Teste do SIMULADOR com anexo (foto, áudio, arquivo) e da foto mostrada na conversa.
// A IA tem que tratar o anexo do simulador do mesmo jeito que trata no WhatsApp:
// a foto vai para a visão (e o imóvel sai certo), o áudio é transcrito, o arquivo
// é avisado que não abre — e a foto recebida aparece na conversa do painel.
// Uso: node dev/smoke-simulador.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18310, IP = 18311, SP = 13310, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfsim-'));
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
const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const mediaDir = path.join(DATA, 'media');
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b', ia_debounce: '2', site_url: 'https://crmestrela.vercel.app' });

  console.log('1) Simulador: o cliente manda a FOTO e a IA identifica a casa');
  const r1 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: '[imagem]' }],
    anexo: { tipo: 'foto', nome: 'casa.jpg', mimetype: 'image/jpeg', base64: FOTO } });
  const t1 = r1.d.text || '';
  console.log('     -> ' + String(t1).replace(/\n/g, ' | ').slice(0, 200));
  ok(r1.s === 200, 'o simulador aceitou a foto');
  ok(/Jardim Varginha/i.test(t1), 'identificou o imóvel pela foto');
  ok(/site\/imovel\/012/.test(t1), 'mandou o link do anúncio');
  ok(!/C[óo]d(?:igo)?\.?\s*\d/i.test(t1), 'não mostrou código do imóvel');
  ok(!!r1.d.anexo?.id, 'devolveu o id do arquivo');
  ok(fs.existsSync(mediaDir) && fs.readdirSync(mediaDir).length === 1, 'a foto foi guardada no disco');

  console.log('2) O painel mostra a foto (rota da mídia)');
  const img = await fetch(`http://127.0.0.1:${SP}/api/media/${r1.d.anexo.id}?token=${encodeURIComponent(token)}`);
  const buf = Buffer.from(await img.arrayBuffer());
  ok(img.status === 200, 'a rota /api/media devolve a imagem');
  ok(/image\//.test(img.headers.get('content-type') || ''), 'com o tipo certo');
  ok(buf.length > 20, 'com o conteúdo do arquivo');
  const semToken = await fetch(`http://127.0.0.1:${SP}/api/media/${r1.d.anexo.id}`);
  ok(semToken.status === 401, 'sem senha não abre a foto');

  console.log('3) Botão Atualizar: limpa a conversa e apaga os arquivos de teste');
  const r3 = await api('POST', '/ia/simular/limpar', {});
  ok(r3.s === 200 && r3.d.apagados >= 1, 'apagou o arquivo de teste');
  ok(!fs.existsSync(mediaDir) || fs.readdirSync(mediaDir).length === 0, 'o disco ficou sem o arquivo');
  const depois = await fetch(`http://127.0.0.1:${SP}/api/media/${r1.d.anexo.id}?token=${encodeURIComponent(token)}`);
  ok(depois.status === 404, 'a foto apagada não abre mais');

  console.log('4) Simulador: ÁUDIO (sem Whisper: a IA avisa com honestidade)');
  const r4 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: '[áudio]' }],
    anexo: { tipo: 'audio', nome: 'fala.ogg', mimetype: 'audio/ogg', base64: 'T2dnUw==' } });
  const t4 = r4.d.text || '';
  console.log('     -> ' + String(t4).replace(/\n/g, ' | ').slice(0, 200));
  ok(/n[ãa]o consegui ouvir|ouvir seu [áa]udio/i.test(t4), 'disse que não conseguiu ouvir');
  ok(!/achei/i.test(t4), 'não inventou imóvel');

  console.log('5) Simulador: ARQUIVO (a IA avisa que não abre)');
  const r5 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: '[documento]' }],
    anexo: { tipo: 'arquivo', nome: 'contrato.pdf', mimetype: 'application/pdf', base64: 'JVBERi0xLjQK' } });
  const t5 = r5.d.text || '';
  console.log('     -> ' + String(t5).replace(/\n/g, ' | ').slice(0, 200));
  ok(/n[ãa]o consegui abrir|abrir seu arquivo/i.test(t5), 'disse que não conseguiu abrir o arquivo');
  ok(!/site\/imovel\/\d/.test(t5), 'não jogou um imóvel no cliente');

  console.log('6) Foto que chega pelo WhatsApp aparece na conversa do painel');
  const inst = (await api('POST', '/instances', { label: 'Foto' })).d;
  await mock('/mock/scan/' + inst.name);
  await mock('/mock/foto/' + inst.name, { from: '5511999990011' });
  ok(await until(async () => fs.existsSync(mediaDir) && fs.readdirSync(mediaDir).length > 0, 20000), 'a foto do WhatsApp foi guardada');
  // o arquivo é gravado antes de a mensagem ser amarrada à foto: espera um instante
  let th, comFoto;
  await until(async () => { th = await api('GET', `/conversations/${inst.id}/5511999990011`); comFoto = (th.d.messages || []).find(m => m.media_id); return !!comFoto; }, 8000);
  ok(!!comFoto, 'a mensagem ficou amarrada à foto (media_id)');
  if (!comFoto) console.error('   >> mensagens =', JSON.stringify((th.d.messages || []).map(m => ({ dir: m.dir, text: String(m.text).slice(0, 40), media_id: m.media_id }))));
  if (comFoto) {
    const im2 = await fetch(`http://127.0.0.1:${SP}/api/media/${comFoto.media_id}?token=${encodeURIComponent(token)}`);
    ok(im2.status === 200 && Buffer.from(await im2.arrayBuffer()).length > 20, 'a foto da conversa abre no painel');
  }
  console.log('7) Foto grande (3 MB) não é barrada pelo limite de requisição');
  const grande = 'data:image/jpeg;base64,' + Buffer.alloc(3 * 1024 * 1024, 7).toString('base64');
  const r7 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: '[imagem]' }],
    anexo: { tipo: 'foto', nome: 'grande.jpg', mimetype: 'image/jpeg', base64: grande } });
  ok(r7.s === 200, 'a foto de 3 MB passou');
  ok(/Jardim Varginha/i.test(r7.d.text || ''), 'e a IA respondeu o imóvel');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
