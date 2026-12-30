// Teste do "buscar histórico" (puxar da Evolution conversas antigas, de antes do número
// estar no ZapFlow). Uso: node dev/smoke-historico.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18381, SP = 13301, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfhist-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; const name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');
  const A = '5511970000009';

  console.log('Sem histórico nenhum ainda');
  const r0 = await api('POST', `/atendimento/${inst.id}/${A}/historico?forcar=1`);
  ok(r0.s === 200 && r0.d.encontradas === 0 && r0.d.novas === 0, 'Evolution não tem nada guardado pra essa conversa → 0 e 0');

  console.log('Evolution tem histórico de 3 semanas atrás (mensagens antes do número estar no ZapFlow)');
  const tresSemanas = Math.floor((Date.now() - 21 * 24 * 3600e3) / 1000);
  await mock(`/mock/seedhistorico/${name}`, { from: A, pushName: 'Roberto', msgs: [
    { id: 'H1', text: 'Oi, vi o anúncio da casa na Rua das Flores', fromMe: false, ts: tresSemanas },
    { id: 'H2', text: 'Oi Roberto! Ainda está disponível sim', fromMe: true, ts: tresSemanas + 300 },
    { id: 'H3', text: 'Consigo visitar sábado?', fromMe: false, ts: tresSemanas + 600 },
  ] });
  const r1 = await api('POST', `/atendimento/${inst.id}/${A}/historico?forcar=1`);
  ok(r1.s === 200 && r1.d.encontradas === 3 && r1.d.novas === 3, 'achou as 3 mensagens antigas e gravou as 3 (com paginação, 2 por página)');
  ok(r1.d.percentual === 100 && r1.d.total === 3, 'achou tudo que a Evolution tinha → 100%');

  const det1 = await api('GET', `/atendimento/${inst.id}/${A}`);
  ok(det1.d.historico?.percentual === 100, 'detalhe confirma 100% — o front some com o selo quando chega nesse ponto');

  const th = await api('GET', `/conversations/${inst.id}/${A}`);
  ok(th.d.messages.length === 3, 'as 3 aparecem na conversa');
  ok(th.d.messages[0].text.includes('Rua das Flores') && th.d.messages[0].dir === 'in', 'primeira mensagem (cliente) na ordem certa');
  ok(th.d.messages[1].dir === 'out' && th.d.messages[2].text.includes('sábado'), 'ordem cronológica preservada (não pela hora que "chegou" no backfill)');
  ok(th.d.messages.every(m => (Date.now() - m.ts) > 20 * 24 * 3600e3), 'ficam com a data antiga de verdade (não "agora")');

  console.log('Sem forçar, logo em seguida: nem chega a chamar a Evolution de novo (cooldown)');
  const rc = await api('POST', `/atendimento/${inst.id}/${A}/historico`);
  ok(rc.d.pulado === true && rc.d.novas === 0, 'pulou — evita martelar a Evolution toda hora (ex.: a cada 15s de atualização automática)');

  console.log('Forçando de novo (ex.: abrindo a conversa noutra sessão) não duplica');
  const r2 = await api('POST', `/atendimento/${inst.id}/${A}/historico?forcar=1`);
  ok(r2.d.encontradas === 3 && r2.d.novas === 0, 'acha as 3 de novo na Evolution mas não grava de novo (0 novas)');
  const th2 = await api('GET', `/conversations/${inst.id}/${A}`);
  ok(th2.d.messages.length === 3, 'continua só 3 mensagens, sem duplicar');

  console.log('Mensagem normal (ao vivo) depois do backfill continua funcionando igual');
  await mock(`/mock/inbound/${name}`, { from: A, text: 'E aí, confirma o sábado?', pushName: 'Roberto' });
  await until(async () => (await api('GET', `/conversations/${inst.id}/${A}`)).d.messages.length === 4);
  const th3 = await api('GET', `/conversations/${inst.id}/${A}`);
  ok(th3.d.messages.length === 4 && th3.d.messages[3].text.includes('confirma'), 'mensagem nova (webhook normal) entra depois das antigas, sem bagunçar nada');

  console.log('Porcentagem parcial: Evolution alega ter mais mensagens do que consegue devolver (sincronização incompleta dela)');
  const B = '5511970000010';
  await mock(`/mock/seedhistorico/${name}`, { from: B, pushName: 'Marcia', totalReal: 20, msgs: [
    { id: 'M1', text: 'Oi, vi o anúncio', fromMe: false, ts: tresSemanas },
    { id: 'M2', text: 'Oi Marcia! Disponível sim', fromMe: true, ts: tresSemanas + 300 },
  ] });
  const r3 = await api('POST', `/atendimento/${inst.id}/${B}/historico?forcar=1`);
  ok(r3.d.total === 20 && r3.d.novas === 2 && r3.d.percentual === 10, 'achou 2 de 20 que a Evolution alega ter → 10%');
  const det2 = await api('GET', `/atendimento/${inst.id}/${B}`);
  ok(det2.d.historico?.percentual === 10 && det2.d.historico?.total === 20, 'o detalhe da conversa já vem com a porcentagem (pro selo no cabeçalho)');

  console.log('Mesmo pulando por causa do cooldown, a porcentagem salva continua aparecendo no detalhe');
  const r4 = await api('POST', `/atendimento/${inst.id}/${B}/historico`);
  ok(r4.d.pulado === true && r4.d.percentual === 10, 'pulou a Evolution mas devolveu a última porcentagem conhecida');

  console.log('Evolution "presa" (ignora o page pedido, sempre devolve a 1ª página, mas diz que tem mais) não martela ela à toa');
  const C = '5511970000011';
  await mock(`/mock/seedhistorico/${name}`, { from: C, pushName: 'Carlos', totalReal: 50, presa: true, msgs: [
    { id: 'C1', text: 'Oi, vi o anúncio', fromMe: false, ts: tresSemanas },
    { id: 'C2', text: 'Oi Carlos! Disponível sim', fromMe: true, ts: tresSemanas + 300 },
  ] });
  const antesChamadas = (await (await fetch(`http://127.0.0.1:${MP}/mock/findmessagescalls`, { method: 'POST' })).json()).calls;
  const r5 = await api('POST', `/atendimento/${inst.id}/${C}/historico?forcar=1`);
  const depoisChamadas = (await (await fetch(`http://127.0.0.1:${MP}/mock/findmessagescalls`, { method: 'POST' })).json()).calls;
  ok(r5.d.novas === 2, 'gravou as 2 mensagens da única página que a Evolution "presa" devolve');
  ok(depoisChamadas - antesChamadas === 2, `parou de chamar assim que viu a mesma página de novo (chamou só ${depoisChamadas - antesChamadas}x, não as 20 da trava de segurança)`);

  console.log('Conexão de Messenger não deve nem tentar falar com a Evolution (não existe lá)');
  const msn = await api('POST', '/msn/accounts', { email: 'teste@exemplo.com', password: 'x' });
  ok(msn.d.account?.channel === 'messenger', 'conta do Messenger criada pro teste');
  const antesMsn = (await (await fetch(`http://127.0.0.1:${MP}/mock/findmessagescalls`, { method: 'POST' })).json()).calls;
  const rMsn = await api('POST', `/atendimento/${msn.d.account.id}/5511999990000/historico?forcar=1`);
  const depoisMsn = (await (await fetch(`http://127.0.0.1:${MP}/mock/findmessagescalls`, { method: 'POST' })).json()).calls;
  ok(rMsn.d.indisponivel === true && depoisMsn === antesMsn, 'nem chamou a Evolution pro Messenger — só funciona pra WhatsApp mesmo');

  console.log('Completar histórico de TODAS as conversas de uma vez (botão do admin, depois de uma falha tipo a do webhook em 30/dez)');
  const D = '5511970000012';
  // 1 mensagem já gravada localmente (chegou certinho pelo webhook) — simula uma conversa que,
  // durante a falha, perdeu ALGUMAS mensagens mas não todas (a Evolution continua tendo mais).
  await mock(`/mock/inbound/${name}`, { from: D, text: 'Mensagem que chegou certinho', pushName: 'Diana' });
  await until(async () => (await api('GET', `/conversations/${inst.id}/${D}`)).d.messages.length === 1);
  await mock(`/mock/seedhistorico/${name}`, { from: D, pushName: 'Diana', msgs: [
    { id: 'D1', text: 'Mensagem perdida 1 (Evolution recebeu, o webhook recusou)', fromMe: false, ts: tresSemanas },
    { id: 'D2', text: 'Mensagem perdida 2', fromMe: true, ts: tresSemanas + 60 },
  ] });
  const antesJob = await api('GET', '/atendimento/historico/completar-tudo');
  ok(!antesJob.d.id || antesJob.d.status !== 'rodando', 'nenhum job rodando antes de começar');
  const started = await api('POST', '/atendimento/historico/completar-tudo');
  ok(started.s === 200 && !!started.d.id && started.d.status === 'rodando', 'job começou, em segundo plano');
  const started2 = await api('POST', '/atendimento/historico/completar-tudo');
  ok(started2.d.id === started.d.id, 'clicar de novo enquanto já tá rodando não começa um segundo job');
  let job = started.d;
  const terminou = await until(async () => { job = (await api('GET', '/atendimento/historico/completar-tudo')).d; return job.status !== 'rodando'; }, 20000);
  ok(terminou && job.status === 'concluido', `job terminou concluído (status: ${job?.status})`);
  ok(job.total === 4, `conferiu as 4 conversas de WhatsApp com mensagem local — A, B, C, D (total=${job.total}, não devia contar o Messenger)`);
  ok(job.verificadas === 4, `verificadas bate com o total (verificadas=${job.verificadas})`);
  ok(job.novas === 2, `achou as 2 mensagens perdidas da conversa D e nenhuma nova nas A/B/C (já sincronizadas) — novas=${job.novas}`);
  const thD = await api('GET', `/conversations/${inst.id}/${D}`);
  ok(thD.d.messages.length === 3, 'conversa D agora tem as 3 mensagens (1 que já tinha + 2 recuperadas), sem precisar abrir ela e clicar uma por uma');

  console.log(fails ? `\n${fails} falha(s)` : '\nTUDO OK');
} catch (e) { console.error('ERRO:', e); fails = 1; }
finally { for (const p of procs) p.kill(); fs.rmSync(DATA, { recursive: true, force: true }); process.exit(fails ? 1 : 0); }
