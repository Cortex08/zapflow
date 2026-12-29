// Teste de ponta a ponta do canal Messenger: sobe o serviço do Messenger simulado + a IA
// simulada + o ZapFlow. Uso: node dev/smoke-msn.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18290, IP = 18291, SP = 13290, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfmsn-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_MSN_PORT: MP, MOCK_MSN_KEY: 'mk', MSN_URL: `http://127.0.0.1:${MP}`, MSN_API_KEY: 'mk', MSN_POLL_MS: 700, MSN_OUVINTE_CHECK_MS: 700, MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA, ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste', EVOLUTION_URL: 'http://127.0.0.1:1' };
const procs = [spawn('node', ['dev/mock-msn.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const sentMock = async () => (await fetch(`http://127.0.0.1:${MP}/mock/sent`, { method: 'POST' })).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/settings', { assinatura_on: false }); // agora vem ligada por padrão; este teste confere o texto exato das mensagens
  await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'auto', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ollama_url: `http://127.0.0.1:${IP}`, ollama_model: 'qwen2.5:7b', ia_debounce: '2', site_url: 'https://crmestrela.vercel.app' });

  console.log('Serviço e contas');
  ok((await api('GET', '/msn/health')).d.ok === true, 'serviço do Messenger alcançável com a chave');
  ok((await api('POST', '/msn/accounts', {})).s === 400, 'conta sem e-mail e sem cookie é recusada');
  ok((await api('POST', '/msn/accounts', { email: 'x@fb.com', password: 'y', proxy: 'ftp://a' })).s === 400, 'proxy inválido recusado');
  const bad = await api('POST', '/msn/accounts', { email: 'errado@fb.com', password: 'x' });
  ok(bad.d.account && bad.d.login.status === 'error' && /inválid/i.test(bad.d.login.message) && bad.d.account.status === 'close', `senha errada é recusada e a conta fica desconectada ("${bad.d.login?.message}")`);
  await api('DELETE', `/instances/${bad.d.account.id}`);
  const ch = await api('POST', '/msn/accounts', { email: 'desafio@fb.com', password: 'x' });
  ok(ch.d.login.status === 'error' && /cookie/i.test(ch.d.login.message), `Facebook pedindo confirmação: o erro manda usar o cookie ("${ch.d.login?.message}")`);
  const chOk = await api('POST', `/msn/accounts/${ch.d.account.id}/login`, { cookie: 'c_user=123456789; xs=token' });
  ok(chOk.d.login.status === 'open' && chOk.d.account.status === 'open', 'entra pelo cookie da sessão');
  await api('DELETE', `/instances/${ch.d.account.id}`);
  const a1 = (await api('POST', '/msn/accounts', { email: 'atendimento@fb.com', password: 'segredo', label: 'Atendimento FB', daily_limit: 50 })).d;
  ok(a1.login.status === 'open' && a1.account.status === 'open' && a1.account.channel === 'messenger', 'conta conectada');
  ok((await api('POST', '/msn/accounts', { email: 'atendimento@fb.com', password: 'y' })).s === 400, 'conta repetida é recusada');
  const vis = await api('GET', '/instances'); const set = (await api('GET', '/settings')).d;
  ok(!JSON.stringify(vis.d).includes('segredo') && !('msn_key' in set) && !('ig_key' in set) && !('secret_key' in set), 'senha e chave do serviço nunca voltam para o painel');

  console.log('Mensagem automática (painel do Messenger, sem IA/Atendimento)');
  const autoOff = await api('GET', '/msn/auto');
  ok(autoOff.d.on === false && autoOff.d.message === '', 'mensagem automática começa desligada');
  ok((await api('PUT', '/msn/auto', { on: true, message: '', hours: 12 })).s === 400, 'não deixa ligar sem escrever a mensagem');
  const MSG = 'Oi! Recebemos sua mensagem e já já alguém te responde por aqui 🙂';
  const setAuto = await api('PUT', '/msn/auto', { on: true, message: MSG, hours: 12 });
  ok(setAuto.d.on === true && setAuto.d.message === MSG && setAuto.d.hours === 12, 'liga a mensagem automática e guarda o texto');
  const setZero = await api('PUT', '/msn/auto', { on: true, message: MSG, hours: 0 });
  ok(setZero.d.hours === 0, '"0 horas" (responder sempre, sem esperar) é guardado como 0, não vira 12 escondido');
  await api('PUT', '/msn/auto', { on: true, message: MSG, hours: 12 }); // volta pro valor que o resto do teste espera

  await mock('/mock/in', { account: a1.account.name, thread: 't-cliente-1', author: 'Carla', text: 'oi,quero alugar uma casa' });
  ok(await until(async () => (await api('GET', '/conversations')).d.some(x => x.channel === 'messenger' && /Carla/.test(x.name))), 'mensagem do Messenger aparece em Conversas');
  const conv = (await api('GET', '/conversations')).d.find(x => x.channel === 'messenger');
  ok(!!conv, 'conversa com o canal Messenger');
  const th0 = (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d;
  ok(th0.messages.some(m => m.dir === 'in' && /alugar uma casa/.test(m.text)), 'histórico guarda a mensagem recebida');
  ok(await until(async () => (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d.messages.some(m => m.dir === 'out'), 10000), 'a mensagem automática é enviada (sem passar pela IA)');
  const th1 = (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d;
  const resp = th1.messages.find(m => m.dir === 'out');
  ok(resp && resp.text === MSG, `mandou exatamente a mensagem configurada: "${String(resp?.text).slice(0, 70)}"`);
  const sm = await sentMock();
  ok(sm.length === 1 && sm[0].thread === conv.phone && sm[0].text === MSG, `a mensagem saiu pelo Facebook (${sm.length} envio(s))`);
  // aparece na fila pra um humano ver (igual o Instagram) — mas não entra na aba "ia":
  // ninguém além da mensagem automática mexe nessa conversa.
  const atAntes = await api('GET', '/atendimento?aba=todas');
  const rowAntes = atAntes.d.rows.find(r => r.instance_id === conv.instance_id);
  ok(rowAntes && rowAntes.aba !== 'ia', 'sozinho, o Messenger fica na fila sem a IA mexer');

  await mock('/mock/in', { account: a1.account.name, thread: 't-cliente-1', author: 'Carla', text: 'oi de novo' });
  await sleep(1200);
  ok((await sentMock()).length === 1, 'mesma pessoa escrevendo nas próximas horas não recebe a mensagem de novo');

  console.log('Resposta pelo painel');
  ok((await api('POST', `/conversations/${conv.instance_id}/${conv.phone}`, { text: 'Vou te mandar o catálogo.' })).s === 200, 'responder pelo painel');
  const sm2 = await sentMock();
  ok(sm2.length === 2 && sm2[1].text === 'Vou te mandar o catálogo.', 'a resposta manual também sai pelo Facebook');
  const at = await api('GET', '/atendimento?aba=todas');
  ok(at.d.rows.some(r => r.channel === 'messenger' || r.instance_id === conv.instance_id), 'depois que o admin responde, a conversa aparece no Atendimento');

  console.log('Ouvinte do Messenger caiu sem avisar (bug real: mensagem chegava e não aparecia)');
  const loginsAntes = (await mock('/mock/logins')).logins;
  await mock('/mock/listener_down', { account: a1.account.name }); // simula a queda silenciosa da conexão em tempo real
  ok(await until(async () => (await mock('/mock/logins')).logins > loginsAntes, 10000), 'o ZapFlow percebe sozinho que o ouvinte caiu e reconecta a conta (sem precisar de ninguém clicar em nada)');
  await mock('/mock/in', { account: a1.account.name, thread: 't-cliente-1', author: 'Carla', text: 'alô? ainda estão aí?' });
  ok(await until(async () => (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d.messages.some(m => /ainda estão aí/.test(m.text))), 'depois de reconectar, a próxima mensagem do cliente volta a aparecer no painel');

  console.log('Foto e áudio pelo painel (admin)');
  const upload = async (bytes, nome, mime) => { const r = await fetch(`http://127.0.0.1:${SP}/api/upload`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'x-filename': encodeURIComponent(nome), 'Content-Type': mime }, body: bytes }); return r.json(); };
  const PNG1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const foto = await upload(PNG1x1, 'casa.png', 'image/png');
  ok(foto.url && foto.type === 'image', 'sobe a foto (painel do Messenger usa o mesmo /upload)');
  const rFoto = await api('POST', `/conversations/${conv.instance_id}/${conv.phone}`, { text: 'Olha a foto', anexo: { url: foto.url, tipo: foto.type, nome: foto.name, mimetype: foto.mimetype } });
  ok(rFoto.s === 200, 'manda a foto pelo painel, pelo Messenger');
  const smFoto = await sentMock();
  const ultFoto = smFoto[smFoto.length - 1];
  ok(ultFoto.media && ultFoto.media.mimetype === 'image/png' && ultFoto.media.nome === 'casa.png' && ultFoto.media.bytes > 0, `o serviço do Messenger recebeu o anexo em base64 (${JSON.stringify(ultFoto.media)})`);
  const th2 = (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d;
  ok(th2.messages.some(m => m.dir === 'out' && m.media_tipo === 'image' && m.media_nome === 'casa.png'), 'a foto enviada fica no histórico da conversa');
  const audio = await upload(Buffer.from('T2dnUw==', 'base64'), 'audio.weba', 'audio/webm');
  ok(audio.type === 'audio', 'áudio gravado também sobe como anexo de áudio');
  ok((await api('POST', `/conversations/${conv.instance_id}/${conv.phone}`, { text: '', anexo: { url: audio.url, tipo: audio.type, nome: audio.name, mimetype: audio.mimetype } })).s === 200, 'manda um áudio sem nenhum texto junto');
  ok((await sentMock()).length === 4, 'os dois anexos (foto e áudio) foram enviados de verdade');

  console.log('Sessão e exclusão');
  await mock('/mock/restart');
  ok(await until(async () => (await api('GET', '/instances')).d.find(i => i.id === conv.instance_id)?.status === 'close', 20000), 'sessão caída: a conta é marcada como desconectada e pede ação');
  await mock('/mock/ok');
  const l1 = (await api('POST', `/msn/accounts/${conv.instance_id}/login`, { password: 'segredo' })).d;
  ok(l1.login.status === 'open' && l1.account.status === 'open', 'entra de novo com a senha guardada');
  await mock('/mock/in', { account: conv.instance_id ? (await api('GET', '/instances')).d.find(i => i.id === conv.instance_id).name : '', thread: conv.phone, author: 'Carla', text: 'ainda ta ai?' });
  ok(await until(async () => (await api('GET', `/conversations/${conv.instance_id}/${conv.phone}`)).d.messages.some(m => m.dir === 'in' && /ainda ta ai/.test(m.text)), 20000), 'depois de entrar de novo, as mensagens voltam a chegar');
  ok((await api('POST', `/msn/accounts/${conv.instance_id}/logout`)).s === 200, 'desconectar a conta');
  ok((await api('GET', '/instances')).d.find(i => i.id === conv.instance_id)?.status === 'close', 'conta desconectada fica marcada');
  ok((await api('DELETE', `/instances/${conv.instance_id}`)).s === 200 && !(await api('GET', '/instances')).d.some(i => i.id === conv.instance_id), 'excluir conta do Messenger');
} catch (e) { console.error('ERRO NO TESTE', e); fails++; }
procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK'); process.exit(fails ? 1 : 0);
