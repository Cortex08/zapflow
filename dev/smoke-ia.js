// Teste de ponta a ponta da Atendente IA (Evolution + Ollama + CRM simulados).  Uso: node dev/smoke-ia.js
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const MP = 18181, IP = 18182, SP = 13101, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfia-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: 'k1', MOCK_IA_PORT: IP, PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: 'k1', PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-forte-1', OLLAMA_URL: `http://127.0.0.1:${IP}`, CRM_TOKEN: 'ia_token_teste', POSVISITA_POLL_MS: 300 };
const procs = [spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['dev/mock-ia.js'], { cwd: root, env, stdio: 'ignore' }), spawn('node', ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })];
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, token = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${SP}/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const iaCalls = async () => (await fetch(`http://127.0.0.1:${IP}/mock/calls`)).json();
const iaLivres = async () => (await fetch(`http://127.0.0.1:${IP}/mock/livres`)).json();
const sent = () => mock('/mock/sent');
async function until(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; }
try {
  await until(async () => (await fetch(`http://127.0.0.1:${SP}/api/health`).catch(() => null))?.ok);
  token = (await api('POST', '/login', { username: 'admin', password: 'senha-forte-1' })).d.token;
  const inst = (await api('POST', '/instances', { label: 'Imobiliária' })).d; const name = (await api('GET', '/instances')).d[0].name;
  await mock(`/mock/scan/${name}`); await until(async () => (await api('GET', '/instances')).d[0].status === 'open');

  console.log('Configuração');
  ok((await api('GET', '/ia')).s === 200 && (await api('GET', '/ia')).d.ia_enabled === '0', 'IA começa desligada (não muda nada no que já funciona)');
  const cfg = await api('PUT', '/ia', { ia_enabled: '1', ia_mode: 'copiloto', ia_sugestoes: 'automatico', crm_url: `http://127.0.0.1:${IP}`, crm_key: 'pub-key', ia_debounce: '2', ia_pausa_horas: '12' });
  ok(cfg.s === 200 && cfg.d.crm_token_set && !JSON.stringify(cfg.d).includes('ia_token_teste'), 'token do CRM veio do .env e nunca volta para o navegador');
  ok(!JSON.stringify((await api('GET', '/settings')).d).includes('ia_token_teste'), 'token também não aparece em Configurações');
  ok((await api('PUT', '/ia', { ollama_url: 'ftp://x' })).s === 400, 'endereço inválido recusado');
  const ol = await api('GET', '/ia/ollama'); ok(ol.s === 200 && ol.d.has_model, 'teste do Ollama encontra o modelo');
  const cr = await api('POST', '/ia/crm/test'); ok(cr.s === 200 && cr.d.bairros === 3, 'teste do CRM');
  ok(cr.d.itens === 2, 'teste do CRM carrega as regras da imobiliária');
  await api('PUT', '/ia', { ollama_model: 'llama-nao-baixado' }); const sm0 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'tudo bem com voce hoje?' }] });
  ok(sm0.s === 502 && /não baixado/.test(sm0.d.error), `modelo ausente gera erro claro ("${sm0.d.error}")`); await api('PUT', '/ia', { ollama_model: 'qwen2.5:7b' });

  console.log('Nome e agenda');
  ok((await api('GET', '/ia')).d.ia_nome === 'Estela', 'atendente se chama Estela');
  const sv = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero visitar a 012' }] }); sv.d.text = [sv.d.text, ...(sv.d.extras || [])].join('\n');
  ok(sv.d.trace[0]?.ferramenta === 'ver_horarios' && /\d{2}:\d{2}/.test(sv.d.text), 'pede horários livres ao CRM e oferece');
  if (!/\d{2}:\d{2}/.test(sv.d.text)) console.error('   >> sv.text =', JSON.stringify(sv.d.text), 'trace=', JSON.stringify(sv.d.trace));
  const sys = (await iaCalls()).lastSystem; ok(/INFORMAÇÕES OFICIAIS/.test(sys) && /Depósito no valor de 2 aluguéis/.test(sys) && /Nunca passe PIX/.test(sys), 'prompt traz as regras do CRM e proíbe pedir pagamento');
  ok(/Apresente-se|apresente-se/.test(sys) && /Estela/.test(sys) && /CALENDÁRIO/.test(sys) && /\(hoje\)/.test(sys) && /VISITAS \(você mesma marca\)/.test(sys), 'prompt com nome, passo a passo da visita e calendário');
  ok((await iaCalls()).lastTools.includes('marcar_visita'), 'ferramenta de marcar disponível');
  const agenda = await iaLivres(); const hhLivre = agenda.livres[agenda.D1][0].split(':')[0];
  const sm1 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero visitar a casa 012' }, { role: 'assistant', content: 'Claro! Qual dia e horário ficam bons pra você?' }, { role: 'user', content: `pode ser dia ${+agenda.D1.slice(8)} às ${hhLivre}h` }, { role: 'assistant', content: `Ótimo! Pra eu marcar a visita de:\n• ${agenda.dia[agenda.D1]} — ${agenda.livres[agenda.D1][0]}\nqual é o seu nome completo?` }, { role: 'user', content: 'Carla Souza' }], agenda: false });
  ok((sm1.d.trace || []).some(x => x.ferramenta === 'marcar_visita') && /Prontinho|Visita confirmada/.test(sm1.d.text), 'simulador "marca" e confirma'); if (!/Prontinho|Visita confirmada/.test(sm1.d.text || '')) console.error('   >> sm1 =', JSON.stringify(sm1.d.text), JSON.stringify(sm1.d.trace));
  ok(!(await iaCalls()).rpc.some(r => r.fn === 'ia_agendar_visita'), 'simulador NÃO grava na agenda do CRM');
  await api('PUT', '/ia', { ia_agendar: '0' }); await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'tudo bem com voce hoje?' }] });
  ok(!(await iaCalls()).lastTools.includes('marcar_visita') && /use chamar_corretor/.test((await iaCalls()).lastSystem), 'agenda desligada → visita vai para o corretor');
  await api('PUT', '/ia', { ia_agendar: '1' });

  console.log('Simulador');
  // o dono pediu: bairro → VALOR → cômodos. Sem os três, a IA pergunta e NÃO busca.
  const smParcial = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'tem casa pra alugar no jd varginha até 1.500?' }] });
  ok(smParcial.s === 200 && !smParcial.d.trace?.some(t => t.ferramenta === 'buscar_imoveis'), 'sem cômodos: NÃO busca, pergunta o que falta');
  ok(/\?/.test(smParcial.d.text || ''), `perguntou ("${String(smParcial.d.text || '').slice(0, 60)}")`);
  const sm = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'tem casa pra alugar no jd varginha até 1.500, 2 cômodos' }] });
  ok(sm.s === 200 && /Jardim Varginha/.test(sm.d.text) && sm.d.trace[0]?.ferramenta === 'buscar_imoveis', 'busca no CRM e responde com o imóvel');
  ok(!/C[óo]d(?:igo)?\.?\s*\d/i.test(sm.d.text), 'NÃO mostra o código do imóvel para o cliente');
  const rpc = (await iaCalls()).rpc.filter(r => r.fn === 'ia_buscar_imoveis').pop(); ok(rpc.body.p_preco_max === 1500 && rpc.body.p_bairro === 'jd varginha' && rpc.body.p_finalidade === 'aluguel', 'filtros chegam certos ao CRM ("1.500" → 1500)');
  if (!rpc || rpc.body.p_preco_max !== 1500) console.error('   >> rpc =', JSON.stringify(rpc && rpc.body), '| sm.text =', JSON.stringify(sm.d.text));
  ok(/Estrela de Davi/.test((await iaCalls()).lastSystem) && /Nunca invente/.test((await iaCalls()).lastSystem), 'prompt com empresa e regras anti-invenção');
  ok(/TAMANHO DO IMÓVEL/.test((await iaCalls()).lastSystem) && /c[ôo]modos/.test((await iaCalls()).lastSystem), 'prompt fixa a regra do tamanho em cômodos');

  console.log('Tamanho do imóvel (cômodos)');
  // o dono reclamou: "pedi uma casa de 3 cômodos e veio uma de 1 cômodo"
  const sm3 = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero alugar uma casa no Jardim Varginha até 1.500, 3 cômodos' }] });
  ok(sm3.s === 200 && sm3.d.trace?.some(t => t.ferramenta === 'buscar_imoveis'), 'pedido de 3 cômodos dispara a busca');
  ok(!/1 cômodo/i.test(sm3.d.text || ''), `NÃO mandou a kitnet de 1 cômodo (${JSON.stringify(sm3.d.text || '').slice(0, 80)})`);
  ok(/3 cômodos/i.test(sm3.d.text || ''), `mostrou imóvel de 3 cômodos (${JSON.stringify(sm3.d.text || '').slice(0, 80)})`);
  ok(!/\b\d+\s*quartos?\b/i.test(sm3.d.text || ''), 'o cliente nunca ouve "N quartos"');
  const rpc3 = (await iaCalls()).rpc.filter(r => r.fn === 'ia_buscar_imoveis').pop();
  ok(rpc3 && rpc3.body.p_quartos_min === 1, `3 cômodos → piso de 1 dormitório no CRM (${rpc3 && rpc3.body.p_quartos_min})`);
  // RESPOSTA SOLTA: o cliente responde SÓ o número quando a IA perguntou o tamanho.
  // Foi exatamente o que o dono viu na tela: pediu 3 e veio a kitnet de 1 cômodo.
  const smSolta = await api('POST', '/ia/simular', { messages: [
    { role: 'user', content: 'quero alugar uma casa no Jardim Varginha até 1.500' },
    { role: 'assistant', content: 'Perfeito! E quantos cômodos você precisa?' },
    { role: 'user', content: '3' }] });
  ok(smSolta.s === 200 && smSolta.d.trace?.some(t => t.ferramenta === 'buscar_imoveis'), 'resposta solta ("3") dispara a busca');
  ok(!/1 cômodo/i.test(smSolta.d.text || ''), `resposta solta NÃO volta a kitnet de 1 cômodo (${JSON.stringify(smSolta.d.text || '').slice(0, 90)})`);
  ok(/3 cômodos/i.test(smSolta.d.text || ''), `resposta solta mostra imóvel de 3 cômodos (${JSON.stringify(smSolta.d.text || '').slice(0, 90)})`);
  const rpcS = (await iaCalls()).rpc.filter(r => r.fn === 'ia_buscar_imoveis').pop();
  ok(rpcS && rpcS.body.p_quartos_min === 1, `resposta solta também vira piso no CRM (${rpcS && rpcS.body.p_quartos_min})`);
  // quem fala em DORMITÓRIOS vê o dormitório (e nunca "N quartos")
  const smQ = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero alugar uma casa no Jardim Varginha até 1.500, 3 quartos' }] });
  ok(/dormitório/i.test(smQ.d.text || ''), `quem falou em dormitórios vê o dormitório (${JSON.stringify(smQ.d.text || '').slice(0, 80)})`);
  ok(!/\b\d+\s*quartos?\b/i.test(smQ.d.text || ''), 'e nunca "N quartos"');
  const n0 = (await iaCalls()).rpc.filter(r => r.fn === 'ia_registrar_interessado').length;
  await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'meu nome é Carla' }] });
  ok((await iaCalls()).rpc.filter(r => r.fn === 'ia_registrar_interessado').length === n0, 'simulador NÃO grava cliente no CRM');

  console.log('Honestidade com o estoque');
  // o dono: "a IA precisa ver se realmente tem lá e fala se tem ou não... está deixando errar na cara dura"
  const smB = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero alugar uma casa no bairro Parelheiros até 1.500, 3 cômodos' }] });
  ok(/não tenho (im[óo]vel|casa)/i.test(smB.d.text || ''), `diz que NÃO tem no bairro pedido (${JSON.stringify(smB.d.text || '').slice(0, 110)})`);
  ok(/Parelheiros/i.test(smB.d.text || ''), 'fala qual bairro não tem');
  ok(/mas tenho/i.test(smB.d.text || ''), 'oferece o que tem');
  const smV = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero alugar uma casa no Jardim Varginha até 900, 2 cômodos' }] });
  ok(/não tenho (im[óo]vel|casa)/i.test(smV.d.text || ''), `diz que NÃO tem nesse valor (${JSON.stringify(smV.d.text || '').slice(0, 110)})`);
  ok(/900/i.test(smV.d.text || ''), 'fala o valor que não tem');
  ok(/mas tenho/i.test(smV.d.text || ''), 'oferece o que tem no valor');
  const smT = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero alugar uma casa no Jardim Varginha até 2.000, 8 cômodos' }] });
  ok(/não tenho (im[óo]vel|casa)/i.test(smT.d.text || ''), `diz que NÃO tem com 8 cômodos (${JSON.stringify(smT.d.text || '').slice(0, 110)})`);
  ok(/8 cômodos/i.test(smT.d.text || ''), 'fala o tamanho que não tem');
  ok(!/8 cômodos/.test((smT.d.text || '').split('\n').slice(1).join(' ')), 'NÃO oferece imóvel que não tem o tamanho pedido');

  console.log('Agenda: dia + horário no mesmo bilhete');
  const smVis = await api('POST', '/ia/simular', { messages: [{ role: 'user', content: 'quero visitar a casa 012' }] }); smVis.d.text = [smVis.d.text, ...(smVis.d.extras || [])].join('\n');
  const agV = (smVis.d.trace || []).find(t => t.ferramenta === 'marcar_visita');
  ok(!agV || agV.ok === false, 'NÃO marca visita enquanto o cliente não escolheu o horário');
  ok(!/Visita marcada/i.test(smVis.d.text || ''), 'não confirma uma visita que ninguém pediu');
  ok(/•/.test(smVis.d.text || '') && /\d{2}:\d{2}/.test(smVis.d.text || ''), `oferece o dia E o horário (${JSON.stringify(String(smVis.d.text || '').slice(0, 130))})`);
  const amanha = new Date(Date.now() + 86400e3);
  const ddA = String(amanha.getDate()).padStart(2, '0'), mmA = String(amanha.getMonth() + 1).padStart(2, '0');
  const hojeD = new Date();
  const ddH = String(hojeD.getDate()).padStart(2, '0'), mmH = String(hojeD.getMonth() + 1).padStart(2, '0');
  const smDia = await api('POST', '/ia/simular', { messages: [
    { role: 'user', content: 'quero visitar a casa 012' },
    { role: 'assistant', content: 'Tenho estes horários livres pra visita:\n• seg 05/12 — 10:00 e 14:00' },
    { role: 'user', content: 'amanhã' }] }); smDia.d.text = [smDia.d.text, ...(smDia.d.extras || [])].join('\n');
  ok(new RegExp(`${ddA}/${mmA}`).test(smDia.d.text || ''), `quando o cliente diz o dia, mostra SÓ os horários desse dia (${JSON.stringify(String(smDia.d.text || '').slice(0, 130))})`);
  ok(!new RegExp(`${ddH}/${mmH}`).test(smDia.d.text || ''), 'não mistura a agenda de outro dia');

  console.log('Copiloto (humano aprova)');
  const A = '5511970000001';
  await mock(`/mock/inbound/${name}`, { from: A, text: 'oi', pushName: 'Carla' }); await sleep(500);
  await mock(`/mock/inbound/${name}`, { from: A, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await api('GET', '/ia/sugestoes')).d.length === 1), 'duas mensagens seguidas → uma sugestão só (espera terminar de digitar)');
  const sg = (await api('GET', '/ia/sugestoes')).d[0];
  ok(/bairro|preferência|valor máximo/i.test(sg.texto) && !/Cód\. \d/.test(sg.texto), 'a IA pergunta o bairro/valor ANTES de mostrar imóvel (conversa antes da busca)');
  ok(/quero alugar/.test(sg.pergunta), 'sugestão tem a pergunta do cliente');
  ok(!(await sent()).some(m => m.number === A), 'nada foi enviado sem aprovação');
  ok((await api('POST', `/ia/sugestoes/${sg.id}/aprovar`, { texto: sg.texto + '\nPosso ajudar em algo mais?' })).s === 200, 'aprovar com edição');
  ok((await sent()).some(m => m.number === A && /algo mais/.test(m.text)), 'texto editado foi enviado');
  await sleep(6000); ok(!(await api('GET', `/ia/conversas/${inst.id}/${A}`)).d.pausada, 'eco da mensagem da própria IA não pausa a conversa');

  console.log('Copiloto: atendente respondeu pelo celular → as sugestões CONTINUAM (antes paravam por 12h)');
  const CP = '5511970000095';
  await mock(`/mock/inbound/${name}`, { from: CP, text: 'oi, boa tarde', pushName: 'Paula' });
  ok(await until(async () => (await api('GET', '/ia/sugestoes')).d.some(s => s.phone === CP)), 'primeira sugestão criada');
  await mock(`/mock/human/${name}`, { to: CP, text: 'Oi Paula! Aqui é o Marcos, me conta o que procura' });
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${CP}`)).d.pausada, 12000), 'humano respondeu pelo celular → conversa marcada como "atendente respondeu"');
  await mock(`/mock/inbound/${name}`, { from: CP, text: 'quero alugar uma casa no Jardim Varginha até 1500, 2 cômodos', pushName: 'Paula' });
  ok(await until(async () => (await api('GET', '/ia/sugestoes')).d.some(s => s.phone === CP && /Varginha/i.test(s.pergunta)), 25000), 'mesmo com humano na conversa, a mensagem nova gera sugestão no copiloto');
  ok((await api('GET', '/ia/sugestoes')).d.filter(s => s.phone === CP).length === 1, 'só UMA sugestão pendente por conversa');
  ok(((await iaCalls()).historico || []).some(c => /\[mensagem de um ATENDENTE HUMANO[^\]]*\]: Oi Paula! Aqui é o Marcos/.test(c.cheio)), 'a fala que o atendente mandou PELO CELULAR chega marcada como humana pra IA');
  const sgCP = (await api('GET', '/ia/sugestoes')).d.find(s => s.phone === CP);
  ok(!/\[mensagem de/i.test(sgCP.texto), 'a marca nunca aparece no texto da sugestão');

  console.log('Copiloto "só quando clicar": mensagem nova NÃO gera sugestão sozinha (não pesa); o botão gera');
  await api('PUT', '/ia', { ia_sugestoes: 'clique' });
  const CL = '5511970000094', chamadasAntes = (await iaCalls()).chat;
  await mock(`/mock/inbound/${name}`, { from: CL, text: 'oi, quero alugar uma casa no Jardim Varginha até 1500, 2 cômodos', pushName: 'Clara' });
  await sleep(4500);   // passa do debounce (2s) com folga
  ok(!(await api('GET', '/ia/sugestoes')).d.some(s => s.phone === CL), 'mensagem do cliente chegou e NENHUMA sugestão foi gerada sozinha');
  ok((await iaCalls()).chat === chamadasAntes, 'e a IA nem foi chamada (zero custo/peso)');
  const linhaCL = (await api('GET', '/atendimento?aba=todas')).d.rows.find(r => r.phone === CL);
  ok(linhaCL && !linhaCL.sugestao && !linhaCL.analisando, 'na lista ela aparece sem sugestão — esperando alguém clicar');
  const gCL = await api('POST', `/atendimento/${inst.id}/${CL}/sugestao`);
  ok(gCL.s === 200 && gCL.d.texto, 'o botão "Gerar sugestão" (sem abrir a conversa) cria a sugestão na hora');
  ok((await api('GET', '/atendimento?aba=todas')).d.rows.find(r => r.phone === CL)?.sugestao === true, 'e a lista passa a mostrar "Sugestão pronta"');
  await mock(`/mock/inbound/${name}`, { from: CL, text: 'tem com quintal?', pushName: 'Clara' });
  await sleep(3500);
  ok(!(await api('GET', '/ia/sugestoes')).d.some(s => s.phone === CL), 'mensagem nova do cliente tira a sugestão velha (ficou desatualizada) e não gera outra sozinha');
  console.log('Muitos cliques de uma vez: a IA atende em fila, sem travar tudo');
  const fila = ['5511970000081', '5511970000082', '5511970000083', '5511970000084', '5511970000085', '5511970000086'];
  for (const f of fila) await mock(`/mock/inbound/${name}`, { from: f, text: 'oi, procuro casa no Jardim Varginha até 1500', pushName: 'Fila' });
  await sleep(1000);
  const resps = await Promise.all(fila.map(f => api('POST', `/atendimento/${inst.id}/${f}/sugestao`)));
  ok(resps.every(r => r.s === 200 && r.d.texto), `6 sugestões pedidas ao mesmo tempo: todas saíram (${resps.filter(r => r.s === 200).length}/6)`);
  const mx = (await iaCalls()).maxSimultaneas;
  ok(mx >= 1 && mx <= 3, `nunca mais que 3 chamadas ao mesmo tempo pro modelo (máximo visto: ${mx})`);
  await api('PUT', '/ia', { ia_sugestoes: 'automatico' });

  console.log('"Estudo": a IA aprende com as conversas dos atendentes e passa a usar');
  { const d0 = (await api('GET', '/ia/estudo')).d, r0 = await api('POST', '/ia/estudo/agora');
    if (d0.disponivel.respostas < 8) ok(r0.s >= 400 && /pouca conversa/i.test(r0.d.error || ''), `com pouca conversa da equipe (${d0.disponivel.respostas}) ela avisa em vez de estudar`);
    for (let n = 0; n < 60 && (await api('GET', '/ia/estudo')).d.estudando; n++) await sleep(300); }
  // a equipe responde vários clientes pelo painel (e um deles com telefone e link no meio)
  const EST = ['5511970000071', '5511970000072', '5511970000073', '5511970000074', '5511970000075', '5511970000076', '5511970000077', '5511970000078', '5511970000079'];
  for (const [n, f] of EST.entries()) {
    await mock(`/mock/inbound/${name}`, { from: f, text: `oi, quero saber de casa pra alugar ${n}`, pushName: 'Est' + n });
    await sleep(150);
    await api('POST', `/conversations/${inst.id}/${f}`, { text: n === 0 ? 'Oi, tudo bem? 😊 Me chama no 11 98888-7777 ou vê https://site.com/x' : `Oi, tudo bem? 😊 Qual bairro você prefere? (resposta da equipe ${n})` });
  }
  await sleep(1200);
  const est0 = (await api('GET', '/ia/estudo')).d;
  ok(est0.disponivel.respostas >= 9, `ela encontra as respostas da equipe pra estudar (${est0.disponivel.respostas})`);
  const estR = await api('POST', '/ia/estudo/agora');
  ok(estR.s === 200 && estR.d.estudando, 'o botão "Estudar agora" começa o estudo (em segundo plano)');
  ok(await until(async () => { const d = (await api('GET', '/ia/estudo')).d; return !d.estudando && /MARCA-DO-ESTUDO/.test(d.texto); }, 20000), 'terminou e guardou o que aprendeu');
  const entrada = (await iaCalls()).estudoEntrada || '';
  ok(/resposta da equipe 3/.test(entrada) && /quero saber de casa pra alugar 3/.test(entrada), 'estudou as respostas da equipe junto com a pergunta do cliente');
  ok(!/98888-7777|site\.com/.test(entrada) && /\[telefone\]/.test(entrada), 'telefone e link de cliente são apagados antes de estudar');
  await mock(`/mock/inbound/${name}`, { from: '5511970000070', text: 'oi, quero alugar uma casa', pushName: 'Depois' });
  ok(await until(async () => /COMO A EQUIPE DA IMOBILIÁRIA ATENDE[\s\S]*MARCA-DO-ESTUDO/.test((await iaCalls()).lastSystem || '')), 'nas respostas seguintes o que ela aprendeu entra no prompt');
  await api('PUT', '/ia', { ia_estudo_on: '0' });
  await mock(`/mock/inbound/${name}`, { from: '5511970000069', text: 'oi, quero alugar uma casa', pushName: 'Depois2' });
  ok(await until(async () => { const sy = (await iaCalls()).lastSystem || ''; return sy.length > 100 && !/MARCA-DO-ESTUDO/.test(sy); }), 'desligando "Usar o que ela aprendeu", sai do prompt');
  await api('PUT', '/ia', { ia_estudo_on: '1' });
  await sleep(3000);   // deixa as sugestões dessas mensagens de teste terminarem antes de mudar o modo
  const ed = await api('PUT', '/ia/estudo', { texto: 'Texto editado pelo dono: sempre ofereça visita.' });
  ok(ed.d.texto.startsWith('Texto editado pelo dono'), 'o dono pode editar o que ela aprendeu');
  const v = (await api('GET', '/ia/estudo')).d.versoes.find(x => x.origem !== 'editado');
  ok(v && (await api('POST', `/ia/estudo/versao/${v.id}`)).d.texto.includes('MARCA-DO-ESTUDO'), 'e voltar pra uma versão anterior');

  console.log('Automático');
  await api('PUT', '/ia', { ia_mode: 'auto' });
  await mock(`/mock/inbound/${name}`, { from: A, text: 'tem fotos da 012?', pushName: 'Carla' });
  ok(await until(async () => (await sent()).filter(m => m.number === A && m.act.startsWith('sendMedia')).length === 2), 'respondeu sozinha e mandou as 2 fotos');
  ok((await sent()).some(m => m.number === A && /fotos aqui embaixo/.test(m.text)), 'texto antes das fotos');
  const th = (await api('GET', `/conversations/${inst.id}/${A}`)).d.messages; ok(th.filter(m => m.dir === 'out' && m.media_tipo === 'image').length === 2, 'fotos aparecem em Conversas (com media_url pra mostrar a imagem)');
  await sleep(6000); ok(!(await api('GET', `/ia/conversas/${inst.id}/${A}`)).d.pausada, 'continua ativa depois de responder');

  console.log('Humano assume');
  await mock(`/mock/human/${name}`, { to: A, text: 'Oi Carla, aqui é o Marcos!' });
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${A}`)).d.pausada, 10000), 'respondeu pelo celular → IA pausa');
  const paraA = async () => (await sent()).filter(m => m.number === A).length;
  const before = await paraA(); await mock(`/mock/inbound/${name}`, { from: A, text: 'tem casa pra alugar?' }); await sleep(4500);
  ok((await paraA()) === before, 'com a conversa pausada a IA fica quieta');
  ok((await api('GET', '/ia/conversas')).d.some(c => c.phone === A), 'conversa aparece em Pausadas');
  await api('POST', `/ia/conversas/${inst.id}/${A}/retomar`); ok(!(await api('GET', `/ia/conversas/${inst.id}/${A}`)).d.pausada, 'devolver à IA');

  console.log('Chamar corretor');
  await mock(`/mock/inbound/${name}`, { from: A, text: 'quero fazer uma proposta' });
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${A}`)).d.handoff), 'pedido de proposta → passa para corretor');
  ok((await sent()).some(m => m.number === A && /corretor/.test(m.text)), 'avisou o cliente');
  ok((await iaCalls()).rpc.some(r => r.fn === 'ia_registrar_interessado' && /PEDIU CORRETOR/.test(r.body.p_interesse) && r.body.p_whatsapp === A), 'registrou no CRM com o WhatsApp certo');
  const b2 = await paraA(); await mock(`/mock/inbound/${name}`, { from: A, text: 'oi?' }); await sleep(4500); ok((await paraA()) === b2, 'depois do pedido de corretor a IA não responde mais');

  console.log('Grupo de visitas');
  const G = '120363111222333@g.us';
  ok((await api('PUT', '/visitas-grupo', { ativo: true })).s === 400, 'não liga sem escolher o grupo');
  ok((await api('PUT', '/visitas-grupo', { jid: '5511999999999@s.whatsapp.net' })).s === 400, 'recusa contato que não é grupo');
  const vg = await api('PUT', '/visitas-grupo', { instancia: inst.id, jid: G, nome: 'Visitas Estrela', ativo: true }); ok(vg.s === 200 && vg.d.ativo && vg.d.jid === G, 'grupo configurado');
  ok(/Dia:\* seg 30\/11 às 10:00/.test(vg.d.previa) && /crmestrela\.vercel\.app\/site\/imovel\/012/.test(vg.d.previa) && /wa\.me\/5511987650001/.test(vg.d.previa), 'prévia com dia, link do imóvel e WhatsApp');
  const pv = await api('POST', '/visitas-grupo/previa', { modelo: 'Visita {dia}\nLink: {link}\nObs: {inexistente}' }); ok(/^Visita seg 30\/11 às 10:00\nLink: https:\/\/crmestrela/.test(pv.d.texto), 'modelo personalizado');
  await api('PUT', '/visitas-grupo', { site_url: '' }); ok(!/Ver o imóvel/.test((await api('GET', '/visitas-grupo')).d.previa), 'sem link: a linha some sozinha'); await api('PUT', '/visitas-grupo', { site_url: 'https://crmestrela.vercel.app' });
  const tg = await api('POST', '/visitas-grupo/testar', {}); ok(tg.s === 200 && (await sent()).some(m => m.number === G && /TESTE/.test(m.text)), 'mensagem de teste chega no grupo');

  console.log('Marcar visita de verdade');
  const V = '5511970000009'; await api('POST', `/ia/conversas/${inst.id}/${V}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: V, text: 'quero visitar a casa 012', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === V && /Tenho estes horários/.test(m.text))), 'oferece horários no WhatsApp');
  const h1 = agenda.livres[agenda.D1][0].split(':')[0], h2 = agenda.livres[agenda.D1][1].split(':')[0];
  const hOcupado = String((+h1 + 2) % 24).padStart(2, '0');   // hora que não está na agenda
  await mock(`/mock/inbound/${name}`, { from: V, text: `dia ${+agenda.D1.slice(8)} às ${hOcupado}h` });
  await until(async () => (await sent()).some(m => m.number === V && /acabou de ser ocupado|n[ãa]o tenho hor[áa]rio livre/.test(m.text)), 15000);
  ok(await until(async () => (await sent()).some(m => m.number === V && /acabou de ser ocupado|n[ãa]o tenho hor[áa]rio livre/.test(m.text))), 'horário ocupado → oferece outro');
  await mock(`/mock/inbound/${name}`, { from: V, text: `então dia ${+agenda.D1.slice(8)} às ${h2}h` });
  // antes de marcar ela pede o nome completo (o nome do WhatsApp pode não ser o real)
  if (await until(async () => (await sent()).some(m => m.number === V && /nome completo/i.test(m.text)), 15000)) await mock(`/mock/inbound/${name}`, { from: V, text: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === V && /Visita (marcada para|confirmada)[\s\S]*\d{2}:\d{2}/.test(m.text))), 'marcou e confirmou com dia, hora e endereço');
  if (!(await sent()).some(m => m.number === V && /Visita (marcada|confirmada)/.test(m.text))) console.error('   >> enviados para V =', JSON.stringify((await sent()).filter(m=>m.number===V).map(m=>m.text)));
  const ag = (await iaCalls()).rpc.filter(r => r.fn === 'ia_agendar_visita').pop();
  ok(ag && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ag.body.p_inicio) && ag.body.p_whatsapp === V && ag.body.p_nome === 'Carla', 'CRM recebeu WhatsApp, nome e horário');
  const at = (await api('GET', `/atendimento/${inst.id}/${V}`)).d; ok(at.tags.includes('visita marcada') && /imóvel 012, .+ \d{2}:\d{2} com Rubia/.test(at.nota), 'atendimento ganha etiqueta e anotação da visita');
  ok(!(await api('GET', `/ia/conversas/${inst.id}/${V}`)).d.handoff, 'marcar visita NÃO tira a IA da conversa');
  ok(await until(async () => (await sent()).some(m => m.number === G && /NOVA VISITA MARCADA/.test(m.text) && !/TESTE/.test(m.text))), 'aviso chegou no grupo de visitas');
  const gm = (await sent()).find(m => m.number === G && /NOVA VISITA/.test(m.text) && !/TESTE/.test(m.text)).text;
  ok(/Dia:\* .+ \d{2}:\d{2}/.test(gm) && /Endereço:\* Rua Ervin Fuhrmann/.test(gm) && /Cliente:\* Carla/.test(gm) && /Imóvel:\* 012 – 4 COMODOS/.test(gm), 'aviso tem dia, endereço, nome e casa');
  ok(/https:\/\/crmestrela\.vercel\.app\/site\/imovel\/012/.test(gm) && /\(11\) 97000-0009 · wa\.me\/5511970000009/.test(gm) && /Corretor\(a\):\* Rubia/.test(gm), 'aviso tem link do imóvel, WhatsApp do interessado e corretora');
  await mock(`/mock/inbound/${name}`, { from: V, text: 'preciso cancelar' });
  ok(await until(async () => (await sent()).some(m => m.number === V && /Cancelei/.test(m.text))), 'cancelamento pelo WhatsApp');
  if (!(await sent()).some(m => m.number === V && /Cancelei/.test(m.text))) console.error('   >> depois do cancelar =', JSON.stringify((await sent()).filter(m => m.number === V).slice(-3).map(m => m.text.slice(0, 160))));
  ok(!(await api('GET', `/atendimento/${inst.id}/${V}`)).d.tags.includes('visita marcada'), 'etiqueta sai ao cancelar');
  ok(await until(async () => (await sent()).some(m => m.number === G && /VISITA CANCELADA/.test(m.text) && /\d{2}:\d{2}/.test(m.text) && /Carla/.test(m.text))), 'grupo avisado do cancelamento');

  console.log('A IA nunca fica calada');
  // O dono perguntou por que a IA às vezes não respondia. Estes testes travam as 5 saídas:
  // motor fora do ar, resposta vazia, pausa de humano, limite e lixo de protocolo.
  const mockEstado = m => fetch(`http://127.0.0.1:${IP}/mock/estado`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo: m }) }).then(r => r.json());
  const X = '5511970000010'; await api('POST', `/ia/conversas/${inst.id}/${X}/retomar`);
  await mockEstado('erro');
  await mock(`/mock/inbound/${name}`, { from: X, text: 'oi, tem casa pra alugar?', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === X && /instabilidade/i.test(m.text)), 25000), 'motor fora do ar → a IA AVISA o cliente (não fica calada)');
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${X}`)).d.handoff, 15000), 'motor fora do ar → a conversa vai para um corretor');
  ok((await sent()).some(m => m.number === X && /instabilidade/i.test(m.text)), 'o aviso de instabilidade não é lixo do modelo');
  const sil1 = (await api('GET', '/ia')).d.resumo.silencio; ok(sil1.falha >= 1, `o painel conta a falha (${sil1.falha})`);

  const Y = '5511970000011'; await api('POST', `/ia/conversas/${inst.id}/${Y}/retomar`);
  await mockEstado('vazio');
  await mock(`/mock/inbound/${name}`, { from: Y, text: 'oi, tem casa pra alugar?', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === Y && m.text.trim().length > 5), 25000), 'resposta vazia do modelo → a IA manda alguma coisa');
  ok(!(await sent()).some(m => m.number === Y && /tool_call|minimax|invoke/i.test(m.text)), 'nenhum lixo de protocolo chega no cliente');
  const sil2 = (await api('GET', '/ia')).d.resumo.silencio; ok(sil2.vazio >= 1, `o painel conta a resposta vazia (${sil2.vazio})`);
  await mockEstado('ok');

  console.log('Resiliência: motor cai LOGO DEPOIS de marcar de verdade no CRM (o efeito não pode se perder)');
  // Falha grave corrigida (30/dez/2026): marcar_visita já tinha gravado de verdade na agenda do
  // CRM quando o motor falhava no round seguinte (o que pediria o texto de confirmação) — a
  // exceção subia sem tratamento e a visita ficava "invisível" (cliente sem confirmação, grupo
  // de corretores sem aviso, sem lembrete). Ver a correção em lib/ia.js (pensarBase).
  const RES = '5511970000091'; await api('POST', `/ia/conversas/${inst.id}/${RES}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: RES, text: 'quero visitar a casa 012', pushName: 'Beatriz' });
  ok(await until(async () => (await sent()).some(m => m.number === RES && /Tenho estes horários/.test(m.text))), 'oferece horários (resiliência)');
  const agendaRes = await iaLivres(); const hRes = agendaRes.livres[agendaRes.D1][0]?.split(':')[0];
  ok(!!hRes, `ainda tem horário livre em ${agendaRes.D1} pra testar (${JSON.stringify(agendaRes.livres[agendaRes.D1])})`);
  await mock(`/mock/inbound/${name}`, { from: RES, text: `dia ${+agendaRes.D1.slice(8)} às ${hRes}h` });
  if (await until(async () => (await sent()).some(m => m.number === RES && /nome completo/i.test(m.text)), 15000)) {
    await mockEstado('falha_pos_marcar');   // só agora: a próxima marcar_visita VAI gravar de verdade, e o round seguinte (texto) vai falhar
    await mock(`/mock/inbound/${name}`, { from: RES, text: 'Beatriz' });
  }
  ok(await until(async () => (await sent()).some(m => m.number === RES && /Prontinho|Visita (marcada|confirmada)/i.test(m.text)), 20000), 'mesmo com o motor caindo depois, o cliente recebe a confirmação de verdade (não a mensagem de instabilidade)');
  if (!(await sent()).some(m => m.number === RES && /Prontinho|Visita/i.test(m.text))) console.error('   >> enviados para RES =', JSON.stringify((await sent()).filter(m => m.number === RES).map(m => m.text)));
  ok(!(await sent()).some(m => m.number === RES && /instabilidade/i.test(m.text)), 'NÃO manda a mensagem genérica de instabilidade (o efeito real não virou "erro")');
  const agendaRes2 = await iaLivres(); ok(!(agendaRes2.livres[agendaRes.D1] || []).includes(agendaRes.livres[agendaRes.D1][0]), 'o horário realmente saiu da agenda do CRM (gravou de verdade, não só fingiu)');
  ok(await until(async () => (await sent()).some(m => m.number === G && /NOVA VISITA MARCADA/.test(m.text) && /Beatriz/.test(m.text))), 'o grupo de corretores foi avisado mesmo com a falha do motor logo depois');
  await mockEstado('ok');

  console.log('Cancelamento: a confirmação não pode ser trocada por outra coisa (achado do agente de agenda)');
  // Falha grave corrigida (30/dez/2026): a palavra "visita" em "cancelar minha VISITA" também batia
  // no regex da "Rede de segurança 0" (força ver_horarios quando o cliente fala em visita e o trace
  // ainda não tem ver_horarios/marcar_visita) — e como ela só excluía essas duas ferramentas, um
  // cancelamento JÁ RESOLVIDO nesta mesma mensagem (cancelar_visita/minhas_visitas no trace,
  // ctx.cancelada setado, visita REALMENTE apagada do CRM) tinha a confirmação "Cancelei sua visita,
  // tudo bem!" DESCARTADA e trocada por "Tenho estes horários: ...". Em cima disso, comCondicoes()
  // ainda podia reescrever o texto final pelas condições de locação (depósito/taxa/documentos) por
  // ver "visita"/"horários" no texto. O cliente nunca ficava sabendo que o cancelamento funcionou.
  const CAN = '5511970000092'; await api('POST', `/ia/conversas/${inst.id}/${CAN}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: CAN, text: 'quero visitar a casa 012', pushName: 'Débora' });
  ok(await until(async () => (await sent()).some(m => m.number === CAN && /Tenho estes horários/.test(m.text))), 'oferece horários (cancelamento)');
  const agendaCan = await iaLivres(); const hCan = agendaCan.livres[agendaCan.D1][0]?.split(':')[0];
  ok(!!hCan, `ainda tem horário livre em ${agendaCan.D1} pra testar (${JSON.stringify(agendaCan.livres[agendaCan.D1])})`);
  await mock(`/mock/inbound/${name}`, { from: CAN, text: `dia ${+agendaCan.D1.slice(8)} às ${hCan}h` });
  if (await until(async () => (await sent()).some(m => m.number === CAN && /nome completo/i.test(m.text)), 15000)) await mock(`/mock/inbound/${name}`, { from: CAN, text: 'Débora' });
  ok(await until(async () => (await sent()).some(m => m.number === CAN && /Visita (marcada|confirmada)/i.test(m.text))), 'marcou a visita que vai ser cancelada a seguir');
  await mock(`/mock/inbound/${name}`, { from: CAN, text: 'quero cancelar minha visita, por favor' });
  ok(await until(async () => (await sent()).some(m => m.number === CAN && /Cancelei/i.test(m.text)), 20000), 'cliente recebe a confirmação de cancelamento de verdade');
  const ultimasCan = (await sent()).filter(m => m.number === CAN).slice(-1);
  if (!ultimasCan.some(m => /Cancelei/i.test(m.text))) console.error('   >> últimas pra CAN =', JSON.stringify((await sent()).filter(m => m.number === CAN).slice(-4).map(m => m.text)));
  ok(!ultimasCan.some(m => /Tenho estes horários|Dep[óo]sito:/i.test(m.text)), 'NÃO vira oferta de horários nem condições de locação (a rede de segurança/comCondicoes não atropela a confirmação)');
  ok(!(await api('GET', `/atendimento/${inst.id}/${CAN}`)).d.tags.includes('visita marcada'), 'etiqueta sai ao cancelar (cenário do agente)');
  ok(await until(async () => (await sent()).some(m => m.number === G && /VISITA CANCELADA/.test(m.text) && /D[ée]bora/.test(m.text))), 'grupo avisado do cancelamento (cenário do agente)');

  // pausa de humano: a pergunta do cliente fica guardada e é respondida quando a conversa volta
  const Z = '5511970000012'; await api('POST', `/ia/conversas/${inst.id}/${Z}/retomar`);
  await mock(`/mock/human/${name}`, { to: Z, text: 'Oi, aqui é o Marcos!' });
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${Z}`)).d.pausada, 12000), 'humano assumiu → conversa pausada');
  await mock(`/mock/inbound/${name}`, { from: Z, text: 'e aí, tem casa no Jardim Varginha?', pushName: 'Carla' });
  await sleep(4500);
  const antesDaVolta = (await sent()).filter(m => m.number === Z).length;
  const convZ = (await api('GET', '/ia/conversas')).d;
  ok(Array.isArray(convZ) && convZ.some(c => c.phone === Z && c.pergunta && /Jardim Varginha/.test(c.pergunta)), 'a pergunta do cliente fica GUARDADA enquanto o humano atende');
  await api('POST', `/ia/conversas/${inst.id}/${Z}/retomar`);
  ok(await until(async () => (await sent()).filter(m => m.number === Z).length > antesDaVolta, 15000), 'conversa devolvida à IA → a pergunta guardada é respondida');

  console.log('Histórico antigo da Evolution entra sozinho no contexto da IA (bug real: a IA "não entendia" conversa de antes de conectar)');
  const DENI = '5511970000098';
  const tresSemanas = Math.floor((Date.now() - 21 * 24 * 3600e3) / 1000);
  await mock(`/mock/seedhistorico/${name}`, { from: DENI, pushName: 'Denise', msgs: [
    { id: 'V1', text: 'Oi, a Juliana da imobiliária me falou que vocês tinham uma casa na Rua Tal, pet friendly', fromMe: false, ts: tresSemanas },
    { id: 'V2', text: 'Oi Denise! Isso, tenho sim, deixa eu confirmar a disponibilidade com você essa semana', fromMe: true, ts: tresSemanas + 300 },
  ] });
  ok((await api('GET', `/conversations/${inst.id}/${DENI}`)).d.messages.length === 0, 'antes de qualquer mensagem chegar pelo webhook, ainda não tem nada local (só na Evolution)');
  // pergunta neutra, que não cita "aquela casa" (isso dispara outro atalho do mock: pedir o link
  // do anúncio quando não sabe qual imóvel é) — só pra garantir que ESSA mensagem passa pelo
  // modelo de verdade, e não por um atalho que nem chega a montar o histórico.
  await mock(`/mock/inbound/${name}`, { from: DENI, text: 'quero alugar uma casa no Jardim Varginha até 1500, 2 cômodos', pushName: 'Denise' });
  ok(await until(async () => (await sent()).some(m => m.number === DENI), 25000), 'a IA respondeu a mensagem nova');
  const histV = await api('GET', `/conversations/${inst.id}/${DENI}`);
  ok(histV.d.messages.some(m => /Rua Tal/.test(m.text)), 'a conversa antiga (de antes do número estar no ZapFlow) entrou sozinha no histórico local, sem precisar ninguém abrir o Atendimento antes');
  // calls.historico é um retrovisor com as últimas chamadas (não só a última — num teste comprido
  // com várias conversas, a "última" chamada global podia já ser de outro número); procura ENTRE
  // ELAS uma que tenha as duas pontas da MESMA conversa: a pergunta nova e o combinado antigo.
  const chV = (await iaCalls()).historico || [];
  ok(chV.some(c => /Rua Tal/.test(c.cheio) && /Jardim Varginha/i.test(c.cheio)), 'e a chamada que respondeu essa pergunta nova já incluía a conversa antiga — não respondeu "no escuro"');

  console.log('Botão "Forçar sugestão" gera sugestão na hora, mesmo com a IA em modo Automático (nunca manda sozinha)');
  const FORC = '5511970000097';
  await mock(`/mock/inbound/${name}`, { from: FORC, text: 'oi, vi o anúncio de uma casa no Jardim Varginha', pushName: 'Marcos' });
  ok(await until(async () => (await sent()).some(m => m.number === FORC), 15000), 'em modo Automático, a primeira mensagem já foi respondida sozinha (comportamento normal)');
  const antesEnviadas = (await sent()).filter(m => m.number === FORC).length;
  const rRec = await api('POST', `/atendimento/${inst.id}/${FORC}/sugestao`);
  ok(rRec.s >= 400 && /última mensagem da conversa é da equipe/.test(rRec.d.error || ''), 'com a última mensagem sendo NOSSA, não gera sugestão (não tem pergunta do cliente pra responder)');
  { const dbf = new DatabaseSync(path.join(DATA, 'zapflow.db')); dbf.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,1)').run(inst.id, FORC, 'Marcos', 'in', 'e tem alguma com quintal no Jardim Varginha?', Date.now()); dbf.close(); }
  const rForc = await api('POST', `/atendimento/${inst.id}/${FORC}/sugestao`);
  ok(rForc.s === 200 && rForc.d.texto, `o botão força e devolve uma sugestão pronta na hora (id ${rForc.d.id})`);
  const sugDet = await api('GET', `/atendimento/${inst.id}/${FORC}`);
  ok(sugDet.d.sugestao?.id === rForc.d.id, 'e a sugestão aparece no detalhe da conversa, pronta pro atendente revisar');
  ok((await sent()).filter(m => m.number === FORC).length === antesEnviadas, 'mesmo em modo Automático, forçar a sugestão NUNCA manda nada sozinho — só cria a sugestão pro humano decidir');

  console.log('Caso real (21/12): menu "Mande 1 para Locação" → cliente "1" → "se aparecer casa no bairro me avisa" → NÃO pode oferecer VENDA');
  const MEN = '5511970000093';
  { const dbm = new DatabaseSync(path.join(DATA, 'zapflow.db')); const t0 = Date.now() - 3600e3; const ins = dbm.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read,autor,external_id) VALUES(?,?,?,?,?,?,1,?,?)');
    ins.run(inst.id, MEN, 'Rose', 'in', 'boa tarde', t0, null, null);
    ins.run(inst.id, MEN, 'Rose', 'out', 'Imobiliária Estrela de Davi agradece seu contato, como podemos te ajudar?\n\nMande 1 para Locação de casas\nMande 2 para Locações Comerciais\nMande 3 para Compra/Venda de imóvel\nMande 4 para Administração do Meu imóvel\nMande 5 para Falar com Jurídico\nMande 6 para Falar com Financeiro\n\nE aguarde que logo alguém da nossa equipe entrará em contato com você. 😉', t0 + 1000, null, 'MENU-WA-1');
    ins.run(inst.id, MEN, 'Rose', 'in', '1', t0 + 60e3, null, null);
    ins.run(inst.id, MEN, 'Rose', 'out', 'Oi Rose! Tudo bem? Qual região você procura?', t0 + 120e3, 'admin', null);
    for (let n = 0; n < 6; n++) { ins.run(inst.id, MEN, 'Rose', 'in', `ok ${n}`, t0 + 200e3 + n * 1000, null, null); ins.run(inst.id, MEN, 'Rose', 'out', `certo ${n}`, t0 + 200e3 + n * 1000 + 500, 'admin', null); }   // empurra o "1" pra longe das últimas falas
    ins.run(inst.id, MEN, 'Rose', 'in', 'se aparecer alguma casa no Jardim Varginha me avisa, por favor', t0 + 600e3, null, null);
    dbm.close(); }
  const rpc0 = (await iaCalls()).rpc.length;
  const rMen = await api('POST', `/atendimento/${inst.id}/${MEN}/sugestao`);
  ok(rMen.s === 200, 'gerou a sugestão');
  ok(/te aviso/i.test(rMen.d.texto || '') && /alugar/i.test(rMen.d.texto || '') && /Varginha/i.test(rMen.d.texto || ''), `"me avisa" vira confirmação de aviso (pra ALUGAR, no bairro dito), não oferta: "${rMen.d.texto}"`);
  ok(!/vende-se|à venda|R\$/i.test(rMen.d.texto || ''), 'não oferece imóvel nenhum (muito menos à venda)');
  // a sugestão ainda não foi enviada, então registrar só acontece no envio? não: é pedido do cliente, registra já
  // (o registro sai em segundo plano, sem segurar a resposta: espera ele chegar no CRM)
  let regs = []; await until(async () => (regs = (await iaCalls()).rpc.slice(rpc0).filter(r => r.fn === 'ia_registrar_interessado')).length > 0, 3000);
  ok(regs.some(r => r.body.p_finalidade === 'aluguel' && /PEDIU AVISO/.test(r.body.p_interesse)), 'fica registrado como interessado em ALUGUEL (pra equipe avisar)');
  await api('POST', `/ia/sugestoes/${rMen.d.id}/descartar`);
  // dá bairro + valor + cômodos juntos: senão a regra "pergunta o que falta antes de buscar"
  // (testada em "Simulador" / "Tamanho do imóvel", mais acima) barra a busca antes mesmo de
  // chegar na pergunta que este teste quer conferir (se a finalidade "ALUGAR" é respeitada)
  { const dbm = new DatabaseSync(path.join(DATA, 'zapflow.db')); dbm.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,1)').run(inst.id, MEN, 'Rose', 'in', 'e no Jardim Varginha, até 1.500, pra 2 cômodos, tem alguma casa?', Date.now()); dbm.close(); }
  const rpc1 = (await iaCalls()).rpc.length;
  const rMen2 = await api('POST', `/atendimento/${inst.id}/${MEN}/sugestao`);
  ok(rMen2.s === 200, 'pergunta seguinte ("tem alguma casa?") vai pra IA normalmente');
  const chMen = ((await iaCalls()).historico || []).filter(c => /tem alguma casa\?/.test(c.cheio));
  ok(chMen.some(c => /escolheu no menu a opção "Locação de casas"/.test(c.cheio)), 'o "1" chega pra IA traduzido: escolheu "Locação de casas"');
  ok(chMen.some(c => /ALUGAR/.test(c.intencao)), 'a IA recebe que nessa conversa o cliente quer ALUGAR (a mensagem de agora não diz)');
  const buscas = (await iaCalls()).rpc.slice(rpc1).filter(r => r.fn === 'ia_buscar_imoveis');
  ok(buscas.length && buscas.every(b => b.body.p_finalidade === 'aluguel'), `buscou só imóvel pra ALUGAR (${buscas.map(b => b.body.p_finalidade).join(', ') || 'nem buscou'})`);
  rMen.d.id = rMen2.d.id;
  await api('POST', `/ia/sugestoes/${rMen.d.id}/descartar`);

  console.log('Caso real (21/12): "casa independente" não pode virar sugestão de quarto com água/luz compartilhada (Pri Rodrigues)');
  const PRI = '5511970000094';
  { const dbm = new DatabaseSync(path.join(DATA, 'zapflow.db'));
    dbm.prepare('INSERT INTO inbox(instance_id,phone,name,direction,text,ts,read) VALUES(?,?,?,?,?,?,1)').run(inst.id, PRI, 'Pri Rodrigues', 'in', 'Eu estou a procura de uma casa independente que aceite cachorro, lá na Vila São José', Date.now()); dbm.close(); }
  const rpc2 = (await iaCalls()).rpc.length;
  const rPri = await api('POST', `/atendimento/${inst.id}/${PRI}/sugestao`);
  ok(rPri.s === 200, 'gerou a sugestão');
  const buscasPri = (await iaCalls()).rpc.slice(rpc2).filter(r => r.fn === 'ia_buscar_imoveis');
  ok(buscasPri.length > 0, 'chamou a busca de imóveis');
  const chAll = (await iaCalls()).historico || [];
  const chPri = chAll.filter(c => /casa independente que aceite cachorro/.test(c.cheio));
  ok(chPri.some(c => /"independente"/.test(c.cheio)), `o resultado da busca avisa a IA que o imóvel não é independente, em vez de deixar passar como se batesse (achei: ${chPri.map(c => (c.cheio.match(/"aviso":"[^"]{0,160}/) || [])[0]).filter(Boolean).join(' | ') || 'nenhum aviso'}; achados=${chPri.length})`);
  await api('POST', `/ia/sugestoes/${rPri.d.id}/descartar`);

  console.log('Lista do Atendimento mostra "Sugestão pronta" e o botão "Gerar outra" troca a sugestão');
  const linhaForc = async () => (await api('GET', '/atendimento?aba=todas')).d.rows.find(r => r.phone === FORC);
  ok((await linhaForc())?.sugestao === true, 'a conversa com sugestão esperando aparece marcada na lista');
  ok((await linhaForc())?.analisando === false, 'e não aparece como "IA escrevendo" quando ela não está');
  const rOutra = await api('POST', `/atendimento/${inst.id}/${FORC}/sugestao`);
  ok(rOutra.s === 200 && rOutra.d.id && rOutra.d.id !== rForc.d.id, `"Gerar outra" cria uma sugestão nova (id ${rForc.d.id} → ${rOutra.d.id})`);
  ok(((await iaCalls()).historico || []).some(c => c.outra && c.outra.includes(String(rForc.d.texto).slice(0, 25))), 'a IA recebe a sugestão recusada pra não repetir o mesmo texto');
  ok((await api('GET', '/ia/sugestoes')).d.filter(x => x.phone === FORC).length === 1, 'continua só UMA sugestão pendente (a velha saiu)');
  const det2 = await api('GET', `/atendimento/${inst.id}/${FORC}`);
  ok(det2.d.sugestao?.id === rOutra.d.id, 'o painel da conversa mostra a sugestão nova');
  ok((await api('POST', `/ia/sugestoes/${rOutra.d.id}/descartar`)).s === 200 && (await linhaForc())?.sugestao === false, 'depois de cancelar, a marca "Sugestão pronta" some da lista');
  ok((await sent()).filter(m => m.number === FORC).length === antesEnviadas, 'nada disso mandou mensagem pro cliente');

  console.log('"Perguntar à IA": o atendente conversa com a IA sobre a conversa (sem mandar nada pro cliente)');
  const pergunta = async (...txts) => api('POST', `/atendimento/${inst.id}/${FORC}/assistente`, { mensagens: txts.map((t, n) => ({ role: n % 2 ? 'assistant' : 'user', content: t })) });
  const a1 = await pergunta('o que esse cliente quer?');
  ok(a1.s === 200 && /Jardim Varginha/.test(a1.d.texto || ''), `a IA leu a conversa do cliente pra responder ("${String(a1.d.texto || a1.d.error).slice(0, 80)}")`);
  ok(a1.d.mensagem === null, 'pergunta de dúvida não vem com mensagem pronta');
  const a2 = await pergunta('o que esse cliente quer?', a1.d.texto, 'escreve uma resposta educada pra ele');
  ok(a2.s === 200 && a2.d.mensagem && /Recebi sua mensagem/.test(a2.d.mensagem), 'pedindo, ela devolve uma mensagem pronta separada (pro botão "Usar na resposta")');
  ok(!/---MENSAGEM---|---FIM---/.test((a2.d.texto || '') + (a2.d.mensagem || '')), 'as marcas da mensagem pronta nunca aparecem pro atendente');
  const a3 = await pergunta('tem casa parecida com o que ele pediu?');
  ok(a3.s === 200 && (a3.d.consultas || []).includes('buscar_imoveis') && /Achei|Não achei/.test(a3.d.texto || ''), `consulta os imóveis de verdade no sistema ("${String(a3.d.texto || a3.d.error).slice(0, 70)}")`);
  const chamadasAssist = ((await iaCalls()).historico || []).filter(c => /casa parecida/.test(c.ultimo));
  ok(chamadasAssist.length && chamadasAssist.every(c => c.tools.every(t => ['buscar_imoveis', 'detalhe_imovel'].includes(t))), `só ferramentas de CONSULTA ficam disponíveis (${[...new Set(chamadasAssist.flatMap(c => c.tools))].join(', ')}) — nada de marcar visita`);
  ok((await pergunta('')).s === 400, 'pergunta vazia é recusada com aviso');
  ok((await sent()).filter(m => m.number === FORC).length === antesEnviadas, 'conversar com a IA nunca manda nada pro cliente');
  ok((await api('GET', '/ia/sugestoes')).d.filter(x => x.phone === FORC).length === 0, 'e não cria sugestão nem mexe na conversa');

  console.log('Mensagem que um ATENDENTE HUMANO escreveu (não a IA) fica marcada no histórico — a IA não acha que foi ela quem mandou');
  const HUM = '5511970000096';
  await mock(`/mock/inbound/${name}`, { from: HUM, text: 'oi, bom dia', pushName: 'Renato' });
  ok(await until(async () => (await sent()).some(m => m.number === HUM), 15000), 'primeira mensagem respondida normalmente');
  await api('POST', `/conversations/${inst.id}/${HUM}`, { text: 'Me conta de 1 a 6 o que você procura: 1) Alugar 2) Comprar 3) Agendar visita 4) Financiamento 5) Dúvida no contrato 6) Outro assunto' });
  await mock(`/mock/inbound/${name}`, { from: HUM, text: '3', pushName: 'Renato' });
  await sleep(2500); // dá tempo da IA tentar (e devolver sozinha, ou não) antes de forçar
  await api('POST', `/atendimento/${inst.id}/${HUM}/sugestao`).catch(() => {}); // garante uma chamada nova pro modelo, mesmo que a automática já tenha rodado
  const chHum = (await iaCalls()).historico || [];
  ok(chHum.some(c => /\[mensagem de um ATENDENTE HUMANO/.test(c.cheio) && /1\) Alugar/.test(c.cheio)), 'o menu que o ATENDENTE (não a IA) mandou manualmente chega marcado pro modelo, com o texto certinho');

  console.log('Visita também entra no funil');
  const W = '5511970000013'; await api('POST', `/ia/conversas/${inst.id}/${W}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: W, text: 'quero alugar uma casa no Jardim Varginha até 1500, 2 cômodos', pushName: 'Carla' });
  await until(async () => (await sent()).some(m => m.number === W && /Jardim Varginha/.test(m.text)), 15000);
  await mock(`/mock/inbound/${name}`, { from: W, text: 'quero visitar a casa 012' });
  await until(async () => (await sent()).some(m => m.number === W && /Tenho estes horários/.test(m.text)), 15000);
  const ag2 = await iaLivres(); const h3 = ag2.livres[ag2.D1][0].split(':')[0];
  await mock(`/mock/inbound/${name}`, { from: W, text: `dia ${+ag2.D1.slice(8)} às ${h3}h` });
  if (await until(async () => (await sent()).some(m => m.number === W && /nome completo/i.test(m.text)), 15000)) await mock(`/mock/inbound/${name}`, { from: W, text: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === W && /Visita (marcada|confirmada)/.test(m.text)), 20000), 'visita marcada');
  const lead = (await iaCalls()).rpc.filter(r => r.fn === 'ia_registrar_interessado').pop();
  ok(lead && lead.body.p_whatsapp === W && /VISITA MARCADA/.test(lead.body.p_interesse || ''), 'a visita também vira INTERESSADO no funil do CRM');
  ok(lead && lead.body.p_codigo_imovel === '012', `o funil guarda o imóvel (${lead && lead.body.p_codigo_imovel})`);
  ok(lead && (lead.body.p_bairro || '').toLowerCase().includes('varginha'), `o funil guarda o bairro (${lead && lead.body.p_bairro})`);

  console.log('Lembrete pós-visita (o lead sumiu depois de visitar e ninguém voltou a chamar)');
  await api('PUT', '/visitas-cliente', { posVisita: true, horas_pos: 1 });
  // "adianta" a visita que acabou de ser marcada pra "1h01 atrás" — sem isso o teste levaria
  // dias de verdade esperando o prazo configurado passar
  { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(Date.now() - 61 * 60e3)).reduce((o, x) => (o[x.type] = x.value, o), {});
    const dbt = new DatabaseSync(path.join(DATA, 'zapflow.db'));
    dbt.prepare("UPDATE ia_visitas SET inicio=?, posvisita=NULL WHERE phone=? AND status='marcada'").run(`${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, W);
    dbt.close(); }
  ok(await until(async () => (await sent()).some(m => m.number === W && /ainda está (em dúvida|interessad)/i.test(m.text)), 10000), 'passado o prazo, pergunta sozinha se o lead ainda está interessado');
  const antes = (await sent()).filter(m => m.number === W).length;
  await sleep(1000);
  ok((await sent()).filter(m => m.number === W).length === antes, 'não manda de novo (já marcou como enviado)');
  await api('PUT', '/visitas-cliente', { posVisita: false });

  console.log('Sugestão descartada devolve o horário');
  await api('PUT', '/ia', { ia_mode: 'copiloto' });
  const P = '5511970000014'; await api('POST', `/ia/conversas/${inst.id}/${P}/retomar`);
  // copiloto: nada sai sozinho — o atendente aprova cada sugestão (como no painel)
  const sugP = async () => (await api('GET', '/ia/sugestoes')).d.find(x => x.phone === P);
  const aprovarP = async () => { await until(async () => !!(await sugP()), 20000); const s = await sugP(); if (s) await api('POST', `/ia/sugestoes/${s.id}/aprovar`, {}); await sleep(600); };
  await mock(`/mock/inbound/${name}`, { from: P, text: 'quero visitar a casa 012', pushName: 'Carla' });
  await aprovarP();
  const ag3 = await iaLivres(); const h4 = ag3.livres[ag3.D1][0].split(':')[0];
  await mock(`/mock/inbound/${name}`, { from: P, text: `dia ${+ag3.D1.slice(8)} às ${h4}h` });
  await aprovarP();   // "qual é o seu nome completo?"
  await mock(`/mock/inbound/${name}`, { from: P, text: 'Carla' });
  ok(await until(async () => { const s = (await api('GET', '/ia/sugestoes')).d.find(x => x.phone === P); return !!(s && s.visita); }, 20000), 'a sugestão guarda a visita que a IA reservou');
  const marcado = (await iaCalls()).rpc.filter(r => r.fn === 'ia_agendar_visita' && r.body.p_whatsapp === P).pop();
  ok(marcado && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(marcado.body.p_inicio), 'a agenda do CRM reservou o horário');
  const sg2 = (await api('GET', '/ia/sugestoes')).d.find(s => s.phone === P);
  if (sg2) { await api('POST', `/ia/sugestoes/${sg2.id}/descartar`); await sleep(1200); }
  ok((await iaCalls()).rpc.some(r => r.fn === 'ia_cancelar_visita' && r.body.p_whatsapp === P), 'descartar a sugestão devolve o horário na agenda');
  await api('PUT', '/ia', { ia_mode: 'auto' });

  console.log('IA na nuvem (produção usa a nuvem)');
  await api('PUT', '/ia', { ia_provedor: 'nuvem', ia_api_url: `http://127.0.0.1:${IP}/v1`, ia_api_model: 'claude-sonnet-5-5', ia_so_nuvem: '1', ia_api_key: 'chave-de-teste' });
  const N = '5511970000015'; await api('POST', `/ia/conversas/${inst.id}/${N}/retomar`);
  await mockEstado('ok');
  await mock(`/mock/inbound/${name}`, { from: N, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === N && m.text.trim().length > 3), 20000), 'a IA na nuvem responde');
  ok((await api('GET', '/ia/motor')).d.ativo === 'nuvem', 'o painel mostra que quem respondeu foi a nuvem');
  // o defeito real do gateway: devolve a chamada de ferramenta como TEXTO
  await mockEstado('protocolo');
  const N2 = '5511970000016'; await api('POST', `/ia/conversas/${inst.id}/${N2}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: N2, text: 'meu nome é Carla e quero alugar', pushName: 'Carla' });
  await until(async () => (await sent()).some(m => m.number === N2 && m.text.trim().length > 3), 20000);
  ok(!(await sent()).some(m => m.number === N2 && /tool_call|minimax|invoke/i.test(m.text)), 'protocolo do gateway NUNCA chega no cliente');
  ok((await iaCalls()).rpc.some(r => r.fn === 'ia_registrar_interessado' && r.body.p_whatsapp === N2), 'a chamada de ferramenta vira ação de verdade (registrou no CRM)');
  // nuvem vazia: a IA responde com a mensagem de reserva, não fica calada
  await mockEstado('vazio');
  const N3 = '5511970000017'; await api('POST', `/ia/conversas/${inst.id}/${N3}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: N3, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === N3 && m.text.trim().length > 3), 25000), 'nuvem vazia → a IA manda a mensagem de reserva');
  ok(!(await sent()).some(m => m.number === N3 && /indisponível/i.test(m.text)), 'nuvem vazia NÃO vira "IA na nuvem indisponível"');
  ok(!(await api('GET', `/ia/conversas/${inst.id}/${N3}`)).d.handoff, 'nuvem vazia NÃO tira a IA da conversa (o cliente continua sendo atendido)');
  // a nuvem volta vazia UMA vez (passageiro): o retry resolve e a conversa segue normal
  await mockEstado('vazio1');
  const N5 = '5511970000019'; await api('POST', `/ia/conversas/${inst.id}/${N5}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: N5, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === N5 && m.text.trim().length > 3), 25000), 'nuvem vazia uma vez → o retry responde e o cliente não fica no vácuo');
  ok(!(await sent()).some(m => m.number === N5 && /Deixa eu confirmar|indispon/i.test(m.text)), 'com retry, o cliente recebe a resposta DE VERDADE (não a de reserva)');
  // a nuvem devolve o texto em blocos (gateway com formato diferente): a IA entende do mesmo jeito
  await mockEstado('blocos');
  const N6 = '5511970000020'; await api('POST', `/ia/conversas/${inst.id}/${N6}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: N6, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === N6 && m.text.trim().length > 3), 25000), 'nuvem em blocos (formato diferente) → a IA responde normalmente');
  await mockEstado('ok');
  // nuvem fora do ar: avisa o cliente e passa para o corretor
  await mockEstado('erro');
  const N4 = '5511970000018'; await api('POST', `/ia/conversas/${inst.id}/${N4}/retomar`);
  await mock(`/mock/inbound/${name}`, { from: N4, text: 'quero alugar uma casa', pushName: 'Carla' });
  ok(await until(async () => (await sent()).some(m => m.number === N4 && /instabilidade/i.test(m.text)), 25000), 'nuvem fora do ar → avisa o cliente');
  ok(await until(async () => (await api('GET', `/ia/conversas/${inst.id}/${N4}`)).d.handoff, 15000), 'nuvem fora do ar → conversa vai para o corretor');
  await mockEstado('ok');
  await api('PUT', '/ia', { ia_provedor: 'local', ia_so_nuvem: '0' });

  console.log('Proteções');
  const B = '5511970000002'; await api('PUT', '/ia', { ia_ignorar: '(11) 97000-0002' });
  await mock(`/mock/inbound/${name}`, { from: B, text: 'oi' }); await sleep(4500); ok(!(await sent()).some(m => m.number === B), 'número na lista "nunca responder" é ignorado');
  const C = '5511970000003'; await mock(`/mock/inbound/${name}`, { from: C, text: 'SAIR' }); await sleep(4500);
  ok(!(await sent()).some(m => m.number === C), 'pedido de descadastro não aciona a IA');
  const D = '5511970000004'; await mock(`/mock/inbound/${name}`, { from: D, text: 'oi' }); await until(async () => (await sent()).some(m => m.number === D));
  await api('POST', `/conversations/${inst.id}/${D}`, { text: 'Deixa comigo' }); ok((await api('GET', `/ia/conversas/${inst.id}/${D}`)).d.pausada, 'resposta pelo painel também pausa a IA');
  await api('PUT', '/ia', { ia_enabled: '0' }); const E = '5511970000005'; await mock(`/mock/inbound/${name}`, { from: E, text: 'oi' }); await sleep(4000);
  ok(!(await sent()).some(m => m.number === E), 'desligada = não responde ninguém');
  ok((await api('GET', '/conversations')).d.some(c => c.phone === E), 'Conversas continua funcionando normal');
} catch (e) { console.error(e); fails++; }
finally { procs.forEach(p => p.kill()); fs.rmSync(DATA, { recursive: true, force: true }); console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0); }
