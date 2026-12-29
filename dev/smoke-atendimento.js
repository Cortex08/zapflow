// Teste de ponta a ponta do Atendimento (Evolution + Ollama + CRM simulados).  Uso: node dev/smoke-atendimento.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const MP = 18281, IP = 18282, SP = 13201, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfat-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste', FORA_HORARIO_FORCAR: '1' };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const iaCalls = async () => (await fetch(`http://127.0.0.1:${IP}/mock/calls`)).json();
const sent = () => mock('/mock/sent');
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
// escuta o SSE (/api/events) por um evento de um tipo específico enquanto "acao" roda — usado pra
// testar avisos em tempo real (ex.: "digitando…") que não ficam gravados em nenhuma tabela
async function aguardarEvento(tipo, acao, ms = 4000) {
  const ctrl = new AbortController();
  const res = await fetch(`http://127.0.0.1:${SP}/api/events?token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder();
  const achar = (async () => {
    let buf = '';
    while (true) {
      const { value, done } = await reader.read(); if (done) return null;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const linha = buf.slice(0, idx).split('\n').find(l => l.startsWith('data: ')); buf = buf.slice(idx + 2);
        if (!linha) continue;
        try { const ev = JSON.parse(linha.slice(6)); if (ev.type === tipo) return ev; } catch {}
      }
    }
  })();
  await sleep(200); // dá tempo de o SSE conectar antes de disparar a ação
  await acao();
  const ev = await Promise.race([achar, new Promise(r => setTimeout(() => r(null), ms))]);
  ctrl.abort(); return ev;
}
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  await api('PUT', '/settings', { assinatura_on: false }); // agora vem ligada por padrão; o resto do teste liga/desliga sozinho mais abaixo
  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; const name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');
  await api('PUT', '/ia', { crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ia_debounce: '2', ia_mode: 'auto' });
  const L = (await api('POST', '/lists', { name: 'Leads Facebook' })).d; await api('POST', `/lists/${L.id}/import`, { text: 'Carla;11970000001' });
  const A = '5511970000001', B = '5511970000002', st = async p => (await api('GET', `/atendimento/${inst.id}/${p}`)).d, aba = async a => (await api('GET', '/atendimento?aba=' + a)).d;

  console.log('Fila (IA desligada)');
  await mock(`/mock/inbound/${name}`, { from: A, text: 'oi, tem casa?', pushName: 'Carla' });
  ok(await until(async () => (await aba('fila')).rows.some(r => r.phone === A)), 'mensagem nova cai na Fila');
  const f = await aba('fila'); const ra = f.rows.find(r => r.phone === A);
  ok(ra.esperando && ra.espera_desde > 0 && f.counts.aguardando === 1, 'marcada como esperando, com horário de espera');
  ok((await api('GET', '/atendimento/contagem')).d.aguardando === 1, 'contador para o menu');
  const cg = (await api('GET', '/atendimento/contagem')).d;
  ok(Array.isArray(cg.alertas) && cg.alertas.length === 0 && cg.sla_alerta_min === 15, 'aviso de demora: ninguém esperou o suficiente ainda (padrão 15min)');
  ok((await api('PUT', '/settings', { sla_alerta_min: 999 })).d.sla_alerta_min === '180', 'aviso de demora: o limite de minutos é travado em 180');
  await api('PUT', '/settings', { sla_alerta_min: 15 });
  const d0 = await st(A); ok(d0.listas.includes('Leads Facebook') && d0.mensagens === 1, 'painel lateral mostra de qual lista veio');

  console.log('Assumir e responder');
  const as = await api('POST', `/atendimento/${inst.id}/${A}/assumir`); ok(as.d.status === 'em_atendimento' && as.d.responsavel === 'admin', 'assumir registra o responsável');
  ok((await aba('atendendo')).rows.some(r => r.phone === A) && !(await aba('fila')).rows.some(r => r.phone === A), 'sai da Fila e vai para Em atendimento');
  await api('POST', `/conversations/${inst.id}/${A}`, { text: 'Oi Carla, tenho sim!' });
  ok(!(await aba('atendendo')).rows.find(r => r.phone === A).esperando, 'depois de responder não está mais esperando');

  console.log('Tiquinhos de confirmação e assinatura do atendente');
  await sleep(700); // a Evolution simulada manda DELIVERY_ACK (200ms) e READ (600ms) sozinha
  const thAck = (await api('GET', `/conversations/${inst.id}/${A}`)).d;
  const msgOi = thAck.messages.find(m => m.text === 'Oi Carla, tenho sim!');
  ok(msgOi && msgOi.ack === 'read', `a resposta mostra "lida" depois da confirmação do WhatsApp (ack=${msgOi?.ack})`);
  ok((await api('PUT', '/settings', { assinatura_on: true, assinatura_texto: '— {nome}, Imobiliária Estrela de Davi' })).d.assinatura_on === '1', 'liga a assinatura automática');
  await api('POST', `/conversations/${inst.id}/${A}`, { text: 'Posso te mandar o contrato?' });
  const comAssinatura = (await sent()).slice(-1)[0];
  ok(comAssinatura.text === 'Posso te mandar o contrato?\n\n— admin, Imobiliária Estrela de Davi', `a assinatura entra na mensagem de verdade (saiu: "${comAssinatura.text.replace(/\n/g, ' / ')}")`);
  await api('PUT', '/settings', { assinatura_on: false });
  await api('POST', `/conversations/${inst.id}/${A}`, { text: 'Combinado então!' });
  ok((await sent()).slice(-1)[0].text === 'Combinado então!', 'desligando a assinatura, a mensagem volta a sair sem ela');
  await api('PUT', '/ia', { ia_enabled: '1', ia_sugestoes: 'automatico' }); const n0 = (await sent()).length;
  await mock(`/mock/inbound/${name}`, { from: A, text: 'qual o valor?' }); await sleep(4500);
  ok((await sent()).length === n0, 'IA ligada não se mete em atendimento humano');
  ok((await aba('atendendo')).rows.find(r => r.phone === A).esperando, 'nova pergunta volta a mostrar "esperando"');

  console.log('Etiquetas e anotações');
  await api('PUT', `/atendimento/${inst.id}/${A}`, { tags: ['quente', 'aluguel', 'quente', ''], nota: 'quer 2 quartos, tem cachorro' });
  const d1 = await st(A); ok(d1.tags.join() === 'quente,aluguel' && /cachorro/.test(d1.nota), 'salva etiquetas (sem repetir) e anotação');
  ok((await api('GET', '/atendimento/tags')).d.includes('quente'), 'sugestão de etiquetas já usadas');
  ok((await aba('atendendo')).rows.find(r => r.phone === A).tags.includes('quente'), 'etiquetas aparecem na lista');

  console.log('Finalizar e reabrir');
  await api('POST', `/atendimento/${inst.id}/${A}/finalizar`, { mensagem: 'Obrigado pelo contato!' });
  ok((await sent()).some(m => m.number === A && m.text === 'Obrigado pelo contato!'), 'mensagem de encerramento enviada');
  ok((await aba('finalizados')).rows.some(r => r.phone === A), 'vai para Finalizados');
  ok(!(await st(A)).ia.pausada, 'IA liberada de novo para essa conversa');
  await sleep(5500); ok((await st(A)).status === 'finalizado', 'eco da mensagem de encerramento não reabre');
  await mock(`/mock/inbound/${name}`, { from: A, text: 'oi de novo, tem casa pra alugar?' });
  ok(await until(async () => (await st(A)).status === 'aberto'), 'cliente escreveu de novo → reabre sozinho');
  // comportamento novo: sem bairro/valor/cômodos a IA PERGUNTA (não joga imóvel na cara do cliente)
  ok(await until(async () => (await sent()).some(m => m.number === A && /bairro|preferência|valor máximo/i.test(m.text))), 'e a IA atende (ligada no automático)');
  ok(!(await sent()).some(m => m.number === A && /Cód\. 012/.test(m.text)), 'não mostra imóvel antes de conhecer o cliente');
  ok((await aba('ia')).rows.some(r => r.phone === A), 'aparece em Com a IA');

  console.log('Humano pelo celular, corretor e devolver');
  await mock(`/mock/inbound/${name}`, { from: B, text: 'bom dia' }); await until(async () => (await sent()).some(m => m.number === B));
  await mock(`/mock/human/${name}`, { to: B, text: 'Bom dia! Aqui é o Marcos' });
  ok(await until(async () => (await st(B)).status === 'em_atendimento', 10000), 'respondeu pelo celular → vira Em atendimento sozinho');
  ok((await st(B)).responsavel === 'celular', 'responsável: celular');
  await api('POST', `/atendimento/${inst.id}/${B}/devolver-ia`); ok((await aba('ia')).rows.some(r => r.phone === B) && !(await st(B)).ia.pausada, 'devolver à IA');
  await sleep(5500); ok((await st(B)).status === 'aberto', 'devolver não é desfeito pelo eco antigo');
  await mock(`/mock/inbound/${name}`, { from: A, text: 'quero fazer uma proposta' });
  ok(await until(async () => (await aba('fila')).rows.some(r => r.phone === A && r.handoff)), 'IA chamou corretor → cai na Fila marcado "pediu corretor"');
  const td = await aba('todas'); ok(td.rows.length === 2 && td.rows.every(r => r.aba), `aba Todas mostra todas as conversas com o status (${td.rows.map(r => r.aba).join(', ')})`);
  ok((await api('GET', '/conversations')).s === 200 && (await api('GET', '/campaigns')).s === 200, 'Conversas e Campanhas seguem funcionando');

  console.log('Fora de horário e distribuição automática (não devem disputar com a IA)');
  const D = '5511970000004', E = '5511970000005', F = '5511970000006';
  await api('PUT', '/ia', { ia_ignorar: `${D},${E},${F}` }); // essas 3 conversas são "da fila", não da IA
  await api('PUT', '/settings', { fora_horario_on: true, horario_aten_inicio: 8, horario_aten_fim: 20, fora_horario_cooldown_h: 6, fora_horario_msg: 'Atendemos das {inicio}h às {fim}h. Já te respondemos assim que abrirmos!' });
  const n1 = (await sent()).length;
  await mock(`/mock/inbound/${name}`, { from: D, text: 'alguém aí?' });
  ok(await until(async () => (await sent()).length > n1), 'manda o aviso de fora de horário automaticamente (fora do expediente simulado)');
  const aviso = (await sent()).find(m => m.number === D);
  ok(aviso && aviso.text === 'Atendemos das 8h às 20h. Já te respondemos assim que abrirmos!', `troca {inicio}/{fim} pelos horários configurados (saiu: "${aviso?.text}")`);
  await mock(`/mock/inbound/${name}`, { from: D, text: 'oi de novo' }); await sleep(1000);
  ok((await sent()).filter(m => m.number === D).length === 1, 'não manda de novo antes do intervalo configurado (sem spam)');
  await api('PUT', '/settings', { fora_horario_on: false });

  await api('POST', '/users', { username: 'ana_at', password: 'senha-forte-1', role: 'atendente', nome: 'Ana' });
  await api('POST', '/users', { username: 'bia_at', password: 'senha-forte-1', role: 'atendente', nome: 'Bia' });
  await api('PUT', '/settings', { distribuicao_on: true });
  await mock(`/mock/inbound/${name}`, { from: E, text: 'oi' });
  ok(await until(async () => (await st(E)).status === 'em_atendimento'), 'conversa nova já entra com um atendente, sem precisar clicar em "Assumir"');
  const resp1 = (await st(E)).responsavel; ok(['ana_at', 'bia_at'].includes(resp1), `atribuída a um atendente ativo (${resp1})`);
  await mock(`/mock/inbound/${name}`, { from: F, text: 'oi' });
  ok(await until(async () => (await st(F)).status === 'em_atendimento'), 'segunda conversa também é distribuída sozinha');
  const resp2 = (await st(F)).responsavel;
  ok(resp2 !== resp1, `vai para o outro atendente, que estava com menos conversas no momento (${resp1} → ${resp2})`);
  await api('PUT', '/settings', { distribuicao_on: false });

  console.log('Pesquisa de satisfação ao finalizar');
  const G = '5511970000007';
  await api('PUT', '/settings', { pesquisa_on: true, pesquisa_msg: 'Nota de 0 a 10 para o atendimento?', pesquisa_agradecimento: 'Valeu pela nota!' });
  await api('POST', `/atendimento/${inst.id}/${G}/assumir`);
  await api('POST', `/atendimento/${inst.id}/${G}/finalizar`, {});
  ok(await until(async () => (await sent()).some(m => m.number === G && m.text === 'Nota de 0 a 10 para o atendimento?')), 'manda a pesquisa de satisfação ao finalizar');
  await mock(`/mock/inbound/${name}`, { from: G, text: '9' });
  ok(await until(async () => (await sent()).some(m => m.number === G && m.text === 'Valeu pela nota!')), 'responde com agradecimento quando o cliente dá a nota');
  ok((await st(G)).status === 'finalizado', 'a nota do cliente não reabre a conversa nem vira mensagem comum');
  const metr = (await api('GET', '/equipe/metricas?dias=30')).d; const linhaAdmin = metr.pessoas.find(p => p.quem === 'admin');
  ok(linhaAdmin && linhaAdmin.media_pesquisa === 9, `a nota entra nas métricas do atendente que finalizou (media_pesquisa=${linhaAdmin?.media_pesquisa})`);
  // bug real: por 48h, QUALQUER número solto virava nota (o "2" de "quantos quartos?" sumia)
  const G2 = '5511970000017';
  await api('POST', `/atendimento/${inst.id}/${G2}/assumir`);
  await api('POST', `/atendimento/${inst.id}/${G2}/finalizar`, {});
  ok(await until(async () => (await sent()).some(m => m.number === G2 && m.text === 'Nota de 0 a 10 para o atendimento?')), 'pesquisa enviada pro segundo cliente');
  await sleep(16000);  // a conversa segue: a equipe manda outra coisa depois da pesquisa
  await api('POST', `/conversations/${inst.id}/${G2}`, { text: 'Me fala de 1 a 6 o que você procura: 1) Alugar 2) Comprar 3) Visita' });
  await mock(`/mock/inbound/${name}`, { from: G2, text: '2' });
  await sleep(2500);
  ok(!(await sent()).some(m => m.number === G2 && m.text === 'Valeu pela nota!'), 'depois que a conversa seguiu, um número solto NÃO vira nota da pesquisa');
  ok((await api('GET', `/conversations/${inst.id}/${G2}`)).d.messages.some(m => m.dir === 'in' && m.text === '2'), 'e a resposta do cliente fica na conversa normal');
  await api('PUT', '/settings', { pesquisa_on: false });

  console.log('Avatar com foto de perfil do WhatsApp');
  const H = '5511970000018'; // termina em 8: a Evolution simulada devolve foto
  await mock(`/mock/inbound/${name}`, { from: H, text: 'oi' });
  const av1 = await api('GET', `/avatar/${inst.id}/${H}`);
  ok(av1.s === 200 && av1.d.url === `https://mock.local/avatar/${H}.jpg`, `busca a foto de perfil na Evolution (saiu: ${av1.d.url})`);
  const chamadasAntes = (await mock('/mock/avatarcalls')).calls;
  await api('GET', `/avatar/${inst.id}/${H}`);
  ok((await mock('/mock/avatarcalls')).calls === chamadasAntes, 'na segunda vez usa o cache em vez de bater na Evolution de novo');
  const I9 = '5511970000019'; // termina em 9: simula contato sem foto
  await mock(`/mock/inbound/${name}`, { from: I9, text: 'oi' });
  const av2 = await api('GET', `/avatar/${inst.id}/${I9}`);
  ok(av2.s === 200 && av2.d.url === null, 'contato sem foto (ou privado) volta null, sem quebrar');

  console.log('Indicador de "digitando…" (presence.update)');
  const evDig = await aguardarEvento('digitando', () => mock(`/mock/presence/${name}`, { from: H, state: 'composing' }));
  ok(evDig && evDig.instance_id === inst.id && evDig.phone === H && evDig.tipo === 'texto', `avisa em tempo real quando o cliente está digitando (${JSON.stringify(evDig)})`);
  const evGrav = await aguardarEvento('digitando', () => mock(`/mock/presence/${name}`, { from: H, state: 'recording' }));
  ok(evGrav && evGrav.tipo === 'audio', `e quando está gravando áudio (${JSON.stringify(evGrav)})`);

  console.log('Busca de conversas (Ctrl+K) encontra conversa antiga, não só as 200 mais recentes');
  { const dbt = new DatabaseSync(path.join(DATA, 'zapflow.db'));
    const agora = Date.now();
    const ins = dbt.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,1)');
    const velho = '5511970005000';
    ins.run(inst.id, velho, 'Cliente Antigo', 'in', 'oi, ainda procurando imóvel', agora - 90 * 86400e3); // 90 dias atrás
    for (let n = 0; n < 200; n++) ins.run(inst.id, `551197000${String(6000 + n).padStart(4, '0')}`, '', 'in', 'oi', agora - n * 1000); // 200 conversas recentes, empurrando a antiga pra fora do top 200
    dbt.close(); }
  const semBusca = await api('GET', '/conversations');
  ok(!semBusca.d.some(c => c.phone === '5511970005000'), 'sem busca, a lista (200 mais recentes) não traz mais a conversa antiga — esperado');
  const porNome = await api('GET', '/conversations?q=' + encodeURIComponent('Cliente Antigo'));
  ok(porNome.d.some(c => c.phone === '5511970005000'), `buscando pelo nome, a conversa antiga aparece (achou ${porNome.d.length})`);
  const porTel = await api('GET', '/conversations?q=' + encodeURIComponent('970005000'));
  ok(porTel.d.some(c => c.phone === '5511970005000'), 'buscando pelo telefone também acha a conversa antiga');

  console.log('Fila do Atendimento não esconde cliente que escreveu há mais de 30 dias e nunca foi respondido');
  await api('PUT', '/ia', { ia_enabled: '0' }); // sem IA, cai direto na Fila (não precisa estar na lista de ignorados)
  const esquecido = '5511970005999';
  { const dbt = new DatabaseSync(path.join(DATA, 'zapflow.db'));
    dbt.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,0)')
      .run(inst.id, esquecido, 'Esquecido', 'in', 'oi, alguém pode me ajudar?', Date.now() - 35 * 86400e3); // 35 dias atrás
    dbt.close(); }
  const filaDet = await api('GET', '/atendimento/contagem');
  ok(filaDet.d.alertas.some(a => a.phone === esquecido), `o cliente esquecido de 35 dias atrás aparece no alerta da fila (${JSON.stringify(filaDet.d.alertas.map(a => a.phone))})`);
  const filaLista = await api('GET', '/atendimento?aba=fila');
  ok(filaLista.d.rows.some(r => r.phone === esquecido), 'e aparece na lista da aba Fila — não fica invisível só porque é antigo');

  console.log('Conversa comprida: a tela mostra as mensagens MAIS RECENTES, não as primeiras');
  const longa = '5511970006111';
  { const dbt = new DatabaseSync(path.join(DATA, 'zapflow.db')); const t0 = Date.now() - 30 * 86400e3;
    const ins = dbt.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,1)');
    for (let n = 0; n < 450; n++) ins.run(inst.id, longa, 'Longa', n % 2 ? 'out' : 'in', 'antiga ' + n, t0 + n * 60e3);
    dbt.close(); }
  await mock(`/mock/inbound/${name}`, { from: longa, text: 'MENSAGEM DE HOJE', pushName: 'Longa' });
  await sleep(800);
  const thL = (await api('GET', `/conversations/${inst.id}/${longa}`)).d.messages;
  ok(thL.some(m => m.text === 'MENSAGEM DE HOJE'), 'com 450 mensagens antigas, a mensagem de hoje aparece na conversa');
  ok(thL[thL.length - 1].text === 'MENSAGEM DE HOJE' && thL[0].ts < thL[1].ts, 'e continua em ordem (a mais nova embaixo)');

  console.log('Rolar pra cima na conversa comprida busca as mensagens mais antigas que ficaram de fora');
  ok(thL.length === 400 && !/^antiga 0$/.test(thL[0].text), 'a janela inicial (400) não inclui a mensagem mais antiga de todas ("antiga 0")');
  const pag1 = (await api('GET', `/conversations/${inst.id}/${longa}?antes_id=${thL[0].id}`)).d;
  ok(pag1.messages.length > 0 && pag1.messages.every(m => m.id < thL[0].id), `trouxe ${pag1.messages.length} mensagens mais antigas que a primeira da janela`);
  let cursor = pag1.messages[0].id, voltas = 0, fimPag = pag1.fim;
  while (!fimPag && voltas < 10) { const r = (await api('GET', `/conversations/${inst.id}/${longa}?antes_id=${cursor}`)).d; if (!r.messages.length) break; cursor = r.messages[0].id; fimPag = r.fim; voltas++; }
  ok(fimPag, 'rolando até o fim, a API avisa que chegou no início da conversa (campo "fim")');
  ok((await api('GET', `/conversations/${inst.id}/${longa}`)).d.messages.length === 400, 'e a janela normal (sem antes_id) continua mostrando as 400 mais recentes, sem mexer');

  console.log('Importar histórico antigo de um arquivo .txt exportado do WhatsApp (caso real: Duda, 21/12/2026)');
  const duda = '5511970008333';
  await mock(`/mock/inbound/${name}`, { from: duda, text: 'e aí, ainda tem aquela casa?', pushName: 'Duda' });
  await sleep(500);
  const agora = new Date(); const dd = String(agora.getDate()).padStart(2, '0'), mm = String(agora.getMonth() + 1).padStart(2, '0'), hhmm = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;
  const txt = `15/10/2026, 09:00 - Duda: Olá, me interessei por esse imóvel
15/10/2026, 09:05 - Luiz Felipe: Boa tarde! Qual bairro você procura?
15/10/2026, 09:06 - Duda: Jardim Varginha
15/10/2026, 09:07 - Duda: <Mídia oculta>
${dd}/${mm}/${agora.getFullYear()}, ${hhmm} - Duda: e aí, ainda tem aquela casa?`;
  const rImp = await fetch(`http://127.0.0.1:${SP}/api/atendimento/${inst.id}/${duda}/importar-historico?nome=Duda`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Authorization: 'Bearer ' + token }, body: txt });
  const dImp = await rImp.json();
  ok(rImp.status === 200 && dImp.novas === 4, `importou as 4 mensagens antigas, sem duplicar a de hoje (novas=${dImp.novas}, ignoradasRecentes=${dImp.ignoradasRecentes})`);
  const thD = (await api('GET', `/conversations/${inst.id}/${duda}`)).d.messages;
  ok(thD.filter(m => m.text === 'e aí, ainda tem aquela casa?').length === 1, 'a mensagem de hoje não duplicou');
  ok(thD.some(m => m.dir === 'in' && /Olá, me interessei/.test(m.text)) && thD.some(m => m.dir === 'out' && /Qual bairro/.test(m.text)), 'cliente e equipe ficaram com a direção certa (comparando com o nome "Duda")');
  ok(thD.some(m => /não ficou salva aqui/.test(m.text)), 'a mídia oculta do export vira um aviso, não um erro');
  const rImpErrado = await fetch(`http://127.0.0.1:${SP}/api/atendimento/${inst.id}/${duda}/importar-historico?nome=Fulano Que Não Existe`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Authorization: 'Bearer ' + token }, body: txt });
  ok(rImpErrado.status === 422, 'nome que não aparece no arquivo é recusado (evita trocar cliente por equipe)');

  console.log('Celular antigo (WhatsApp devolve o número sem o 9): resposta e mensagem nossa ficam na MESMA conversa');
  const com9 = '5511970007222', sem9 = '551170007222';
  await mock('/mock/jidlegado', { number: com9 });
  await api('POST', `/atendimento/${inst.id}/${com9}/assumir`);
  ok((await api('POST', `/conversations/${inst.id}/${com9}`, { text: 'Oi! Temos casas no Jardim Varginha, quer ver?' })).s === 200, 'mensagem enviada pro número com 9');
  await sleep(2500);   // o eco do WhatsApp chega depois, com o número sem o 9
  await mock(`/mock/inbound/${name}`, { from: sem9, text: 'quero sim!', pushName: 'Legado' });
  await sleep(800);
  const thJ = (await api('GET', `/conversations/${inst.id}/${sem9}`)).d.messages;
  ok(thJ.some(m => m.dir === 'out' && /Jardim Varginha/.test(m.text)) && thJ.some(m => m.dir === 'in' && m.text === 'quero sim!'), 'a mensagem que mandamos e a resposta do cliente estão na mesma conversa (número real do WhatsApp)');
} catch (e) { console.error(e); fails++; }
finally { procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true }); console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0); }
