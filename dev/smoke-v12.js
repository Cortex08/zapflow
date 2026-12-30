// Teste de ponta a ponta: equipe/permissões, áudio, resultados, saúde dos chips, acesso remoto e backup.
// Uso: node dev/smoke-v12.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18381, IP = 18382, SP = 13301, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zf12-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`,
  ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste', WHISPER_URL: `http://127.0.0.1:${IP}`, TUNNEL_METRICS: `http://127.0.0.1:${IP}` };
const startServer = () => spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' })];
let server = startServer();
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const call = async (tk, m, p, b, h = {}) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: 'Bearer ' + tk } : {}), ...h }, body: b === undefined ? undefined : (Buffer.isBuffer(b) ? b : JSON.stringify(b)) }); return { s: r.status, d: await r.json().catch(() => ({})), r }; };
let admin = ''; const api = (m, p, b) => call(admin, m, p, b);
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const sent = () => mock('/mock/sent');
const iaCalls = async () => (await fetch(`http://127.0.0.1:${IP}/mock/calls`)).json();
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await sleep(300); } return false; }
const up = () => until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
try {
  await up(); admin = (await call('', 'POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; let name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`, { number: '5511911110000' }); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');
  await api('PUT', '/ia', { crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ia_debounce: '2', ia_mode: 'auto', ia_enabled: '1' });

  console.log('Equipe e permissões');
  ok((await api('POST', '/users', { username: 'Rubia Silva', password: '12345678' })).s === 400, 'recusa login com espaço/maiúscula');
  ok((await api('POST', '/users', { username: 'rubia', password: '123' })).s === 400, 'recusa senha fraca');
  const ru = await api('POST', '/users', { username: 'rubia', nome: 'Rubia Araújo', password: 'rubia-2026', role: 'atendente' }); ok(ru.s === 200 && ru.d.role === 'atendente', 'cria atendente');
  const lr = await call('', 'POST', '/login', { username: 'rubia', password: 'rubia-2026' }); let rub = lr.d.token; ok(lr.d.role === 'atendente' && lr.d.nome === 'Rubia Araújo', 'atendente entra e recebe o papel');
  ok((await call(rub, 'GET', '/me')).d.role === 'atendente', '/me diz que é atendente');
  const bloq = await Promise.all(['/campaigns', '/instances', '/settings', '/ia', '/users', '/resultados', '/saude', '/sistema/backups', '/lists'].map(p => call(rub, 'GET', p)));
  ok(bloq.every(x => x.s === 403), 'atendente NÃO acessa campanhas, números, configurações, IA, equipe, resultados, saúde, backups, listas');
  ok((await call(rub, 'POST', '/campaigns', { name: 'x' })).s === 403 && (await call(rub, 'POST', '/send', { numbers: '11999999999', text: 'oi' })).s === 403, 'atendente não dispara');
  const libe = await Promise.all(['/atendimento?aba=fila', '/conversations', '/templates', '/ia/nome', '/equipe', '/atendimento/contagem'].map(p => call(rub, 'GET', p)));
  ok(libe.every(x => x.s === 200), 'atendente usa atendimento, conversas, modelos, equipe');
  ok((await call(rub, 'POST', '/templates', { name: 'x', body: 'y' })).s === 403, 'atendente não edita modelos');
  const A = '5511970000001'; await api('PUT', '/ia', { ia_enabled: '0' });
  await mock(`/mock/inbound/${name}`, { from: A, text: 'oi, quero falar com alguém', pushName: 'Carla' }); await until(async () => (await api('GET', '/conversations')).d.length);
  const asm = await call(rub, 'POST', `/atendimento/${inst.id}/${A}/assumir`); ok(asm.d.responsavel === 'rubia', 'atendente assume com o nome dela');
  await call(rub, 'POST', `/conversations/${inst.id}/${A}`, { text: 'Oi Carla, aqui é a Rubia!' });
  ok((await api('POST', `/atendimento/${inst.id}/${A}/transferir`, { para: 'ninguem' })).s === 404, 'transferir para usuário inexistente falha');
  const tr = await call(rub, 'POST', `/atendimento/${inst.id}/${A}/transferir`, { para: 'admin' }); ok(tr.d.responsavel === 'admin' && tr.d.status === 'em_atendimento', 'transferir para outro atendente');
  const pg = await call(rub, 'POST', `/atendimento/${inst.id}/${A}/assumir`, { forcar: true }); ok(pg.d.responsavel === 'rubia', '"pegar para mim" de volta');
  ok((await api('PATCH', `/users/1`, { role: 'atendente' })).s === 400, 'não deixa ficar sem administrador');
  ok((await api('DELETE', `/users/1`)).s === 400, 'admin não exclui a si mesmo');
  await api('PATCH', `/users/${ru.d.id}`, { password: 'nova-senha-rubia' }); ok((await call(rub, 'GET', '/me')).s === 401, 'trocar a senha derruba a sessão antiga');
  rub = (await call('', 'POST', '/login', { username: 'rubia', password: 'nova-senha-rubia' })).d.token; ok(!!rub, 'entra com a senha nova');
  await api('PATCH', `/users/${ru.d.id}`, { ativo: false }); ok((await call(rub, 'GET', '/me')).s === 401, 'desativar derruba na hora');
  ok((await call('', 'POST', '/login', { username: 'rubia', password: 'nova-senha-rubia' })).s === 403, 'desativado não entra');
  await api('PATCH', `/users/${ru.d.id}`, { ativo: true });
  await api('POST', '/users', { username: 'joao', password: 'curta123', role: 'atendente' });
  ok((await call('', 'POST', '/login', { username: 'admin', password: 'senha-forte-1' }, { 'cf-connecting-ip': '200.1.1.1' })).s === 200, 'de fora: senha forte entra');
  await api('PATCH', '/users/' + (await api('GET', '/users')).d.find(u => u.username === 'joao').id, { password: '12345678' });
  ok((await call('', 'POST', '/login', { username: 'joao', password: '12345678' }, { 'cf-connecting-ip': '200.1.1.2' })).s === 200, 'de fora: 8+ caracteres entra');
  // Usa X-Forwarded-For (não Cf-Connecting-Ip) pra simular um IP real diferente aqui: desde a
  // correção da falha de spoofing (clientIp só confia em Cf-Connecting-Ip quando a conexão vem
  // de verdade do container do túnel Cloudflare), esse cabeçalho sozinho, sem o túnel real, é
  // ignorado de propósito — então o jeito certo de simular "outro IP de verdade" num teste local
  // (sem o container) é X-Forwarded-For, igual o nginx-proxy faria com um cliente de verdade.
  let bl = 0; for (let k = 0; k < 11; k++) { const r = await call('', 'POST', '/login', { username: 'admin', password: 'errada' }, { 'x-forwarded-for': '200.9.9.9' }); if (r.s === 429) bl++; }
  ok(bl >= 1 && (await call('', 'POST', '/login', { username: 'admin', password: 'senha-forte-1' }, { 'x-forwarded-for': '200.1.1.3' })).s === 200, 'bloqueio de tentativas é por pessoa (IP real), não trava todo mundo');

  console.log('Áudio');
  ok((await api('POST', '/ia/whisper/test')).s === 200, 'teste do Whisper');
  await api('PUT', '/ia', { ia_enabled: '1', ia_sugestoes: 'automatico' }); const B = '5511970000002';
  await mock(`/mock/audio/${name}`, { from: B, pushName: 'Marcos', seconds: 7 });
  ok(await until(async () => (await api('GET', `/conversations/${inst.id}/${B}`)).d.messages?.some(m => m.text === '🎤 Oi, quero alugar uma casa no Jardim Varginha.')), 'áudio transcrito aparece como 🎤 texto');
  // o áudio traz o bairro ("Jardim Varginha"), então a IA segue a ordem do dono: bairro -> VALOR -> cômodos.
  // O que importa aqui é que ela ENTENDEU o áudio (não pediu para escrever) e continuou o atendimento.
  ok(await until(async () => (await sent()).some(m => m.number === B && /até quanto|pagar|valor/i.test(m.text))), 'a IA entende o áudio e segue o roteiro (pergunta o valor)');
  ok(!(await sent()).some(m => m.number === B && /não consegui (ouvir|abrir)/i.test(m.text)), 'a IA NÃO diz que não conseguiu abrir o áudio');
  // o dono pediu: o cliente NUNCA vê o código do imóvel (só o link do anúncio)
  ok(!(await sent()).some(m => m.number === B && /Cód\.?\s*\d{2,4}/i.test(m.text)), 'a resposta do áudio NÃO mostra o código do imóvel');
  ok((await iaCalls()).asr === 1, 'transcrição feita uma vez, em português');
  await api('PUT', '/ia', { whisper_url: 'http://127.0.0.1:1' }); const C = '5511970000003';
  await mock(`/mock/audio/${name}`, { from: C, pushName: 'Joana' });
  ok(await until(async () => (await sent()).some(m => m.number === C)), 'com o Whisper fora do ar a conversa não trava');
  ok((await api('GET', `/conversations/${inst.id}/${C}`)).d.messages.some(m => m.text === '[áudio]'), 'fica marcado como [áudio]');
  await api('PUT', '/ia', { whisper_url: `http://127.0.0.1:${IP}`, audio_transcrever: '0' }); const D = '5511970000004';
  await mock(`/mock/audio/${name}`, { from: D }); await sleep(3500); ok((await iaCalls()).asr === 1, 'desligado = não transcreve'); await api('PUT', '/ia', { audio_transcrever: '1' });

  console.log('Resultados');
  const rs = await api('GET', '/resultados?dias=30'); const R = rs.d;
  ok(rs.s === 200 && R.funil.conversas === 4 && R.funil.respondidas >= 3, `funil: ${R.funil.conversas} conversas, ${R.funil.respondidas} respondidas`);
  ok(R.funil.pela_ia >= 2 && R.funil.por_humano === 1, `separa IA (${R.funil.pela_ia}) de pessoas (${R.funil.por_humano})`);
  ok(R.tempo.ia.n >= 2 && R.tempo.ia.mediana_s !== null && R.tempo.humano.n === 1, 'tempo de resposta da IA e das pessoas');
  ok(R.crm?.contratos === 1 && R.crm.visitas.realizadas === 1, 'visitas realizadas e contratos vêm do CRM');
  const er = R.equipe.find(e => e.quem === 'rubia'); ok(er && er.mensagens === 1 && er.assumiu === 2, `equipe: Rubia mandou ${er?.mensagens} e assumiu ${er?.assumiu}`);
  ok(R.equipe[0].quem === 'ia' && R.equipe[0].mensagens >= 2 && R.serie.length === 30, 'linha da IA e série diária');
  ok((await api('GET', '/resultados?dias=7')).d.dias === 7, 'período de 7 dias');

  console.log('Saúde dos chips');
  let sd = (await api('GET', '/saude')).d; ok(sd.chips.length === 1 && sd.chips[0].score === 100 && sd.chips[0].nivel === 'ok', 'chip saudável começa com 100');
  ok(sd.auto_pausar === true, 'proteção automática ligada por padrão');
  const aq = await api('POST', `/saude/${inst.id}/aquecer`, { ativo: true }); ok(aq.d.aquecer && aq.d.limite_hoje === 20 && aq.d.aquecer_dia === 1, 'aquecer: dia 1 com limite 20');
  const L = (await api('POST', '/lists', { name: 'Aquecimento' })).d; await api('POST', `/lists/${L.id}/import`, { text: Array.from({ length: 23 }, (_, k) => `P${k};11960${String(100000 + k)}`).join('\n') });
  const cp = await api('POST', '/campaigns', { name: 'Rampa', list_id: L.id, instance_ids: [inst.id], message: 'Oi {{nome}}', delay_min: 1, delay_max: 1, batch_size: 0, batch_pause: 0, window_start: 0, window_end: 24, validate_numbers: 0, start: true });
  await until(async () => (await api('GET', `/campaigns/${cp.d.id}`)).d.sent >= 20, 120000); await sleep(4000);
  const cpd = (await api('GET', `/campaigns/${cp.d.id}`)).d; ok(cpd.sent === 20 && cpd.status === 'running', `rampa respeitada: ${cpd.sent} de 23 no primeiro dia`);
  await mock(`/mock/drop/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'close');
  await mock(`/mock/scan/${name}`, { number: '5511911110000' }); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');
  sd = (await api('GET', '/saude')).d; ok(sd.chips[0].metricas.quedas === 1 && sd.chips[0].score === 90 && /desconectou 1x/.test(sd.chips[0].motivos.join()), `queda de conexão tira pontos (nota ${sd.chips[0].score})`);
  ok((await api('POST', `/saude/${inst.id}/limite`, { limite: 60 })).d.limite === 60, 'aplica limite recomendado');
  const i2 = (await api('POST', '/instances', { label: 'Chip 2' })).d; const n2 = (await api('GET', '/instances')).d.find(x => x.id === i2.id).name;
  await mock(`/mock/scan/${n2}`, { number: '5511922220000' }); await until(async () => (await api('GET', '/instances')).d.find(x => x.id === i2.id).status === 'open');
  const nConv = (await api('GET', '/conversations')).d.length; await mock(`/mock/inbound/${name}`, { from: '5511922220000', text: 'Bom dia! Tudo certo por aí?' }); await sleep(1500);
  ok((await api('GET', '/conversations')).d.length === nConv, 'mensagens entre os próprios chips (aquecimento) não aparecem como cliente');

  console.log('Acesso remoto');
  const rm = await api('GET', '/sistema/remoto'); ok(rm.d.ativo && rm.d.url === 'https://teste-zapflow-abc.trycloudflare.com', 'mostra o link do Cloudflare quando ligado');
  ok((await call(admin, 'POST', '/sistema/restaurar', Buffer.from('x'), { 'cf-connecting-ip': '200.1.1.1', 'Content-Type': 'application/octet-stream' })).s === 403, 'restaurar backup de fora é bloqueado');

  console.log('Backup e restauração');
  await api('POST', '/templates', { name: 'ANTES', body: 'existia antes do backup' });
  const bk = await api('POST', '/sistema/backups'); ok(bk.s === 200 && bk.d.bytes > 1000 && /-manual\.db$/.test(bk.d.nome), 'backup manual criado');
  const lista = (await api('GET', '/sistema/backups')).d.lista; ok(lista.length === 1, 'aparece na lista');
  const dl = await fetch(`http://127.0.0.1:${SP}/api/sistema/backups/${encodeURIComponent(bk.d.nome)}?token=${encodeURIComponent(admin)}`); const buf = Buffer.from(await dl.arrayBuffer());
  ok(dl.ok && buf.subarray(0, 15).toString() === 'SQLite format 3', 'baixar backup');
  ok((await fetch(`http://127.0.0.1:${SP}/api/sistema/backups/..%2F..%2Fzapflow.db?token=${encodeURIComponent(admin)}`)).status === 404, 'não deixa baixar arquivo fora da pasta');
  ok((await call(admin, 'POST', '/sistema/restaurar', Buffer.from('não sou banco'.repeat(200)), { 'Content-Type': 'application/octet-stream' })).s === 400, 'recusa arquivo que não é backup');
  await api('POST', '/templates', { name: 'DEPOIS', body: 'criado depois do backup' });
  const rr = await call(admin, 'POST', '/sistema/restaurar', buf, { 'Content-Type': 'application/octet-stream' }); ok(rr.s === 200, 'restauração aceita');
  // Multi-empresa (dez/2026): restaurar não reinicia mais o processo inteiro (isso derrubaria
  // TODAS as empresas por causa de uma só) — só o banco desta empresa é fechado e reaberto na
  // hora, sem precisar derrubar o servidor. Por isso agora é só continuar usando o MESMO login,
  // sem esperar o processo sair nem subir de novo.
  admin = (await call('', 'POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  ok(await until(async () => (await api('GET', '/templates')).d.map(t => t.name).includes('ANTES')), 'depois da restauração (sem reiniciar o servidor), tudo voltou como estava no backup');
  const tpls = (await api('GET', '/templates')).d.map(t => t.name); ok(!tpls.includes('DEPOIS'), 'o que foi criado depois do backup não existe mais');
  ok(fs.readdirSync(DATA).some(f => f.startsWith('zapflow-antes-de-restaurar-')), 'o banco anterior foi guardado por segurança');
} catch (e) { console.error(e); fails++; }
finally { [...procs, server].forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true }); console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0); }
