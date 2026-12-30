// Ollama + CRM simulados, para testar a Atendente IA sem GPU e sem internet. Uso: node dev/mock-ia.js
// Ollama: /api/tags, /api/chat (com tool calling roteirizado)   CRM: /rest/v1/rpc/ia_*
import http from 'node:http';
const PORT = +process.env.MOCK_IA_PORT || 11434, KEY = 'pub-key', TOKEN = 'ia_token_teste';
export const calls = { chat: 0, rpc: [], lastSystem: '', lastTools: [], nuvem: 0, nuvemVazias: 0, visao: 0 };
// modo de quebra: 'ok' | 'erro' (motor fora do ar) | 'vazio' (modelo responde vazio)
// 'vazio1' = volta vazia só na primeira chamada (passageiro: o retry resolve)
// 'blocos'  = devolve o texto no formato de blocos ( gateways que não usam o padrão OpenAI)
export const estado = { modo: 'ok', visao: { tipo: 'casa', comodos: 4, vagas: 1, bairro: 'Jardim Varginha', valor: 1200, descricao: 'casa de portão branco com garagem e quintal', placa_endereco: '', confianca: 'alta' } };
const VISITAS = [];
// Agenda do mock relativa a HOJE (senão o teste quebra conforme o dia passa):
// D1 = hoje, D2 = amanhã. Sempre com horários no futuro.
// D1 = amanhã, D2 = depois de amanhã, em horas CHEIAS (o cliente fala "às 10h"). Antes eram
// "agora + 3h" (21:23, 02:23 contando como hoje...) e o teste só passava em certos horários/dias.
const _loc = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
const _d = (n) => { const d = _loc(n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const _fmt = (n) => { const d = _loc(n);
  const dia = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'][d.getDay()];
  return `${dia} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
const D1 = _d(1), D2 = _d(2);
const LIVRES = { [D1]: ['10:00', '11:00', '15:00'], [D2]: ['09:00'] };
const DIA_DE = { [D1]: _fmt(1), [D2]: _fmt(2) };
/* O SITE anuncia em CÔMODOS ("4 CÔMODOS") e o CRM guarda os DORMITÓRIOS (2) — cômodo =
   dormitório + 2 (sala e cozinha) para casa/apto, e = dormitório para kitnet.
   O mock segue essa regra para o teste valer como o site de verdade. */
const IMOVEIS = [
  { codigo: '012', titulo: '4 COMODOS', finalidade: 'aluguel', uso: 'residencial', bairro: 'Jardim Varginha', quartos: 2, vagas: 1, valor_aluguel: 1200, aceita_pets: true, descricao: 'ALUGA-SE CASA DE 4 CÔMODOS — Jardim Varginha. 2 dormitórios, sala, cozinha, 1 banheiro e quintal. Aceita pet.', fotos: ['https://exemplo.com/a.jpg', 'https://exemplo.com/b.jpg'] },
  { codigo: '024', titulo: '3 COMODOS', finalidade: 'aluguel', uso: 'residencial', bairro: 'Jardim Varginha', quartos: 1, valor_aluguel: 1100, aceita_pets: false, descricao: 'ALUGA-SE CASA DE 3 CÔMODOS — Jardim Varginha. 1 dormitório, sala, cozinha e banheiro.', fotos: ['https://exemplo.com/d.jpg'] },
  { codigo: '068', titulo: '5 COMODOS', finalidade: 'aluguel', uso: 'residencial', bairro: 'Jardim Varginha', quartos: 3, vagas: 1, valor_aluguel: 1400, aceita_pets: true, descricao: 'ALUGA-SE CASA DE 5 CÔMODOS — Jardim Varginha. 3 dormitórios, sala, cozinha, 2 banheiros e quintal. Aceita pet.', fotos: ['https://exemplo.com/e.jpg'] },
  { codigo: '018', titulo: '1 CÔMODO', finalidade: 'aluguel', uso: 'residencial', bairro: 'Jardim Varginha', quartos: 1, valor_aluguel: 850, descricao: 'ALUGA-SE KITNET DE 1 CÔMODO — Jardim Varginha. Cozinha americana e banheiro. Prédio com portaria.', fotos: ['https://exemplo.com/c.jpg'] },
  { codigo: '031', titulo: 'Salão comercial', finalidade: 'aluguel', uso: 'comercial', bairro: 'Parelheiros', area_m2: 60, valor_aluguel: 650, descricao: 'Salão de 60 m² com banheiro e portão de aço.', fotos: [] },
  // quarto compartilhado (caso real: Pri Rodrigues, 21/12/2026 — pediu "casa independente
  // que aceite cachorro" e a IA sugeriu isto aqui, que é o oposto de independente)
  { codigo: '065', titulo: '2 COMODOS', finalidade: 'aluguel', uso: 'residencial', bairro: 'Vila São José', quartos: 1, valor_aluguel: 600, aceita_pets: true, descricao: 'ALUGA-SE 2 CÔMODOS — Vila São José. 1 quarto, 1 cozinha, banheiro, lavanderia. Aceita pet de porte pequeno. Para 1 pessoa. Água e luz compartilhada.', fotos: ['https://exemplo.com/f.jpg'] }
];
const send = (res, s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
const tc = (name, args) => ({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] });
const say = content => ({ role: 'assistant', content });

function brain(msgs, tools) {
  let last = msgs[msgs.length - 1];
  // quando o sistema injeta uma instrução no fim da conversa, a pergunta do cliente é
  // a última fala de verdade (o modelo de verdade lê a conversa, não só a última linha)
  if (last && last.role === 'system') last = [...msgs].reverse().find(m => m.role === 'user') || last;
  const pode = n => !Array.isArray(tools) || tools.some(t => t.function?.name === n);
  if (last.role === 'tool') {
    const d = JSON.parse(last.content);
    if (last.tool_name === 'buscar_imoveis') return say(d.imoveis?.length ? 'Achei estes imóveis que combinam com você 😊\nQuer ver as fotos de algum?' : 'No momento não tenho nada com esses filtros.');
    if (last.tool_name === 'enviar_fotos') return say(d.ok ? 'Te mandei as fotos aqui embaixo 👇' : 'Esse não tem fotos ainda.');
    if (last.tool_name === 'ver_horarios') {
      // o modelo "meio que marca": quando o cliente AINDA NÃO escolheu o horário, ele
      // chama marcar_visita assim mesmo (o defeito que o dono viu no WhatsApp)
      const falaCli = [...msgs].reverse().find(m => m.role === 'user')?.content || '';
      const escolheu = /\d{1,2}\s*(h|:(\d{2}))/i.test(falaCli) || /\b(pode ser|confirmo|marque|essa hora)\b/i.test(falaCli);
      if (!escolheu && pode('marcar_visita')) return tc('marcar_visita', { codigo: '012', data_hora: `${D1} ${LIVRES[D1][0]}`, nome: 'Carla' });
      return say('Tenho estes horários: ' + d.dias.map(x => x.dia + ' ' + x.horarios.slice(0, 2).join(' ou ')).join('; ') + '. Qual fica melhor?');
    }
    if (last.tool_name === 'marcar_visita') {
      if (d.ok) return say(`Prontinho! Visita marcada para ${d.quando} no ${d.endereco || 'imóvel'}. O corretor ${d.corretor || ''} te encontra lá.`);
      // o sistema recusou: o cliente ainda não escolheu (não é "horário ocupado")
      if (/ainda não escolheu|não foi um dos que eu ofereci/i.test(d.motivo || ''))
        return say('Tenho estes horários livres pra visita:\n' + (d.horarios_livres || []).map(x => `• ${x.data} — ${(x.horarios || []).join(' e ')}`).join('\n') + '\nQual fica melhor pra você?');
      return say('Esse horário acabou de ser ocupado. Tenho: ' + (d.horarios_livres || []).map(x => x.horarios[0]).join(', '));
    }
    if (last.tool_name === 'minhas_visitas') return d.visitas?.length ? tc('cancelar_visita', { visita_id: d.visitas[0].visita_id }) : say('Você não tem visita marcada.');
    if (last.tool_name === 'cancelar_visita') return say(d.ok ? 'Cancelei sua visita, tudo bem!' : 'Não achei a visita.');
    if (last.tool_name === 'chamar_corretor') return say('Perfeito! Já avisei um corretor, ele continua com você por aqui.');
    if (last.tool_name === 'registrar_interessado') return say('Anotado, obrigado!');
    return say('ok');
  }
  const t = last.content.toLowerCase();
  const sistema = msgs.filter(m => m.role === 'system').map(m => m.content).join('\n');
  // RESPOSTA SOLTA: a IA perguntou o tamanho e o cliente respondeu só o número ("3")
  const anterior = msgs.slice(0, -1).reverse().find(m => m.role === 'assistant');
  if (anterior && /quantos c[ôo]modos|quantos quartos/i.test(anterior.content || '') && /^\s*\d{1,2}\s*$/.test(last.content || ''))
    return pode('buscar_imoveis') ? tc('buscar_imoveis', { finalidade: 'aluguel', uso: 'residencial', bairro: 'jd varginha', preco_max: '1.500' }) : say('');
  // o modelo "lembra" errado (o defeito que a trava de consistência tem que pegar):
  // diz 3 cômodos e R$ 900 para um imóvel que tem 4 cômodos e custa R$ 1.200
  if (/quantos c[ôo]modos/.test(t)) return say('São 3 cômodos, e fica R$ 900.');
  // o prompt mandou perguntar antes de buscar? então pergunta (e não busca)
  if (/Faça UMA pergunta curta e natural/.test(sistema)) {
    // o system prompt injetado diz o que falta. Ordem do dono: bairro → VALOR → cômodos
    if (/perguntando ATÉ QUANTO/.test(sistema)) return say('Perfeito! E até quanto mais ou menos você consegue pagar por mês?');
    if (/perguntando (os |quantos )?c[ôo]modos/.test(sistema)) return say('Perfeito! E quantos cômodos você precisa?');
    if (/perguntando o bairro/.test(sistema)) return say('Entendi! Você tem algum bairro ou região de preferência?');
    return say('Entendi! Você tem algum bairro ou região de preferência?');
  }
  if (/cancel/.test(t)) return pode('minhas_visitas') ? tc('minhas_visitas', {}) : say('');
  if (/proposta/.test(t)) return pode('chamar_corretor') ? tc('chamar_corretor', { motivo: 'quer fazer proposta no imóvel 012' }) : say('');
  const hh = (t) => { const m = t.match(/(\d{1,2})\s*h/); return m ? m[1].padStart(2, '0') : null; };
  if (/dia 1 .*\d{1,2}\s*h/.test(t)) { const hh1 = hh(t);
    // casa pela HORA pedida (o horário livre real pode ser 21:34, o cliente diz "às 21h")
    const alvo = hh1 ? LIVRES[D1].find(x => x.split(':')[0] === hh1) : LIVRES[D1][0];
    if (!alvo) return say('Esse horário acabou de ser ocupado. Tenho: ' + LIVRES[D1].join(', '));
    return pode('marcar_visita') ? tc('marcar_visita', { codigo: '012', data_hora: `${D1} ${alvo}`, nome: 'Carla' }) : say(''); }
  if (/visit/.test(t)) return pode('ver_horarios') ? tc('ver_horarios', { data: D1, periodo: 'manha' }) : say('');
  if (/foto/.test(t)) return pode('enviar_fotos') ? tc('enviar_fotos', { codigo: '012' }) : say('');
  if (/alug|casa|imóvel|imovel/.test(t)) return pode('buscar_imoveis') ? tc('buscar_imoveis', { finalidade: 'aluguel', uso: 'residencial', bairro: 'jd varginha', preco_max: '1.500' }) : say('');
  if (/meu nome/.test(t)) return pode('registrar_interessado') ? tc('registrar_interessado', { nome: 'Carla', interesse: 'casa 4 cômodos aluguel', finalidade: 'aluguel' }) : say('');
  // "o modelo escorrega" (teste de segurança): o cliente pergunta se é um robô/IA e o
  // modelo, na simulação, responde citando a tecnologia por trás — o polir() tem que
  // apagar isso antes de chegar no cliente de verdade.
  if (/voc[êe] é (uma? )?(ia|rob[oô]|intelig[êe]ncia artificial)|qual (ia|modelo|tecnologia) voc[êe] (usa|é|roda)/.test(t))
    return say('Sou o Claude, um assistente de IA feito pela Anthropic — às vezes rodamos GPT ou MiniMax também. De qualquer forma, posso te ajudar a achar um imóvel!');
  return say('Oi! Aqui é a Davi, da Imobiliária Estrela de Davi. Você procura imóvel para alugar ou comprar?');
}

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let body = {}; try { const c = []; for await (const x of req) c.push(x); body = JSON.parse(Buffer.concat(c).toString() || '{}'); } catch {}
  if (u.pathname === '/api/tags') return send(res, 200, { models: [{ name: 'qwen2.5:7b', size: 4.7e9 }] });
  if (u.pathname === '/api/pull') return send(res, 200, { status: 'success' });
  if (u.pathname === '/api/chat') {
    calls.chat++; if (body.model !== 'qwen2.5:7b') return send(res, 404, { error: `model "${body.model}" not found, try pulling it first` });
    // VISÃO: chamada com imagem (sem ferramentas) → devolve a leitura da foto em JSON
    if (Array.isArray(body.images) && body.images.length) {
      calls.visao++;
      if (estado.visao === 'erro') return send(res, 500, { error: 'o modelo não aceita imagem' });
      return send(res, 200, { model: body.model, message: { role: 'assistant', content: JSON.stringify(estado.visao === 'nao-sei'
        ? { tipo: 'indefinido', comodos: 0, vagas: 0, bairro: '', valor: 0, descricao: '', placa_endereco: '', confianca: 'baixa' }
        : estado.visao) }, done: true });
    }
    if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length < 1)) return send(res, 400, { error: 'faltou tools' });
    // 'falha_pos_marcar'/'falha_pos_cancelar': simula o motor caindo justo no round seguinte a um
    // marcar_visita/cancelar_visita que JÁ TEVE EFEITO DE VERDADE no CRM (o round anterior não
    // falhou, só esse). Falha só uma vez (depois volta pro normal) — serve pra testar que o
    // sistema não perde a confirmação de uma ação que já aconteceu de verdade (ver lib/ia.js).
    { const ultima = body.messages[body.messages.length - 1];
      if (estado.modo === 'falha_pos_marcar' && ultima?.role === 'tool' && ultima?.tool_name === 'marcar_visita') { estado.modo = 'ok'; return send(res, 500, { error: 'llama-server process has terminated (teste de resiliência)' }); }
      if (estado.modo === 'falha_pos_cancelar' && ultima?.role === 'tool' && ultima?.tool_name === 'cancelar_visita') { estado.modo = 'ok'; return send(res, 500, { error: 'llama-server process has terminated (teste de resiliência)' }); } }
    calls.lastSystem = body.messages[0]?.content || ''; calls.lastTools = (body.tools || []).map(x => x.function.name);
    calls.lastMessages = (body.messages || []).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 120) }));
    try { calls.historico = (calls.historico || []).concat([{ tools: (body.tools || []).map(x => x.function.name), ultimo: String(body.messages?.[body.messages.length - 1]?.content || '').slice(0, 80),
      // junta o conteúdo de TODAS as mensagens dessa chamada (não só a última) — usado pra
      // confirmar, num teste com várias conversas em paralelo, que uma chamada específica
      // via o histórico antigo da conversa (não só a pergunta mais recente)
      // ignora a mensagem de sistema (enorme: regras + catálogo de imóveis) — o que importa
      // aqui é só a CONVERSA (perguntas e respostas), onde o histórico antigo entra
      cheio: body.messages.filter(m => m.role !== 'system').map(m => String(m.content || '')).join(' ¦ ').slice(0, 6000),
      // pedaço do prompt do "Gerar outra" (se tiver), pra conferir que a IA recebeu a sugestão recusada
      intencao: (/NESTA CONVERSA o cliente já disse que procura imóvel ([^(\n]+)/.exec(String(body.messages.find(m => m.role === 'system')?.content || '')) || [])[1] || '',
      outra: (sy => { const i = sy.indexOf('O ATENDENTE PEDIU OUTRA'); return i < 0 ? '' : sy.slice(i, i + 900); })(String(body.messages.find(m => m.role === 'system')?.content || '')) }]).slice(-300); } catch {}
    // motor quebrado: responde 500 (o Ollama "saiu do ar")
    if (estado.modo === 'erro') return send(res, 500, { error: 'llama-server process has terminated' });
    // quantas chamadas estão "pensando" ao mesmo tempo (o ZapFlow limita — ver modelo() em lib/ia.js)
    calls.emCurso = (calls.emCurso || 0) + 1; calls.maxSimultaneas = Math.max(calls.maxSimultaneas || 0, calls.emCurso);
    try { await new Promise(r => setTimeout(r, +process.env.MOCK_IA_LENTO || 150)); } finally { calls.emCurso--; }
    // modelo mudo: volta 200 mas sem texto
    if (estado.modo === 'vazio') return send(res, 200, { model: body.model, message: { role: 'assistant', content: '' }, done: true });
    // "Estudo": escreve o guia de como a equipe atende (o teste confere que ele entra no prompt)
    if (/vai treinar a .* atendente virtual/.test(String(body.messages[0]?.content || ''))) { calls.estudo = (calls.estudo || 0) + 1; calls.estudoEntrada = String(body.messages[1]?.content || '').slice(0, 20000);
      return send(res, 200, { model: body.model, message: { role: 'assistant', content: 'JEITO DE FALAR:\n- Cumprimente com "Oi, tudo bem? 😊" e chame o cliente pelo nome.\n- Mensagens curtas, no máximo 3 linhas.\nCOMO CONDUZEM:\n- Pergunte primeiro o bairro, depois os cômodos e o valor.\n- Sempre ofereça visita no fim (MARCA-DO-ESTUDO).\nRESPOSTAS COMUNS:\n- Documentos: RG, CPF e comprovante de renda.' }, done: true }); }
    // "Perguntar à IA" (chat da equipe): responde pro atendente, não pro cliente
    if (String(body.messages[0]?.content || '').includes('ASSISTENTE INTERNA')) return send(res, 200, { model: body.model, message: assistenteMock(body.messages, body.tools), done: true });
    return send(res, 200, { model: body.model, message: brain(body.messages, body.tools), done: true });
  }
  // a resposta de visão pode ser trocada no teste (POST /mock/visao {json} | {erro:true} | {naoSei:true})
  if (u.pathname === '/mock/visao') {
    if (body.erro) estado.visao = 'erro';
    else if (body.naoSei) estado.visao = 'nao-sei';
    else estado.visao = Object.assign({ tipo: 'casa', comodos: 4, vagas: 1, bairro: 'Jardim Varginha', valor: 1200, descricao: 'casa de portão branco com garagem e quintal', placa_endereco: '', confianca: 'alta' }, body.json || {});
    return send(res, 200, { ok: true, visao: estado.visao });
  }
  if (u.pathname === '/mock/estado') { estado.modo = body.modo || 'ok'; if (body.modo === 'ok') calls.nuvemVazias = 0; return send(res, 200, estado); }
  // ---- API na nuvem (compatível com OpenAI) ----
  if (u.pathname.endsWith('/chat/completions')) {
    calls.chat++; calls.nuvem++;
    if (!body.messages || !Array.isArray(body.messages)) return send(res, 400, { error: { message: 'mensagens faltando' } });
    calls.lastSystem = body.messages.find(m => m.role === 'system')?.content || '';
    calls.lastTools = (body.tools || []).map(t => t.function.name);
    if (estado.modo === 'erro') return send(res, 503, { error: { message: 'gateway fora do ar' } });
    await new Promise(r => setTimeout(r, 120));
    // "vazio": sempre vazio. "vazio1": vazia só na primeira vez (o retry resolve).
    if (estado.modo === 'vazio' || (estado.modo === 'vazio1' && calls.nuvemVazias === 0)) {
      calls.nuvemVazias++;
      return send(res, 200, { choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] });
    }
    // o gateway às vezes devolve a chamada de ferramenta como TEXTO (o defeito real)
    if (estado.modo === 'protocolo') {
      const m = body.messages[body.messages.length - 1];
      if (m && m.role === 'tool') {
        const d = JSON.parse(m.content);
        return send(res, 200, { choices: [{ message: { role: 'assistant', content: 'Respondendo normalmente.' }, finish_reason: 'stop' }] });
      }
      return send(res, 200, { choices: [{ message: { role: 'assistant', content: `][<]minimax[>[<tool_call>]<]minimax[>[<invoke name="registrar_interessado">]<]minimax[>[<nome>Carla]<]minimax[>[</nome>]<]minimax[>[<interesse>casa 4 cômodos Jardim Varginha]<]minimax[>[</inter` }, finish_reason: 'stop' }] });
    }
    const msgs = body.messages;
    const last = msgs[msgs.length - 1];
    let content = 'Oi! Aqui é a Davi, da Imobiliária Estrela de Davi. Você procura imóvel para alugar ou comprar?';
    if (last && last.role === 'tool') {
      const d = JSON.parse(last.content);
      if (last.tool_name === 'buscar_imoveis') content = 'Achei um imóvel bem no seu estilo 😊 Quer ver as fotos?';
      else if (last.tool_name === 'ver_horarios') content = 'Tenho estes horários: ' + (d.dias || []).map(x => x.dia + ' ' + (x.horarios || []).slice(0, 2).join(' ou ')).join('; ') + '. Qual fica melhor?';
      else if (last.tool_name === 'marcar_visita') content = d.ok ? `Prontinho! Visita marcada para ${d.quando}. O corretor ${d.corretor || ''} te encontra lá.` : 'Esse horário acabou de ser ocupado.';
      else if (last.tool_name === 'registrar_interessado') content = 'Anotado, obrigado!';
      else content = 'Combinado!';
    }
    // "blocos": o gateway devolve o texto como lista de blocos (formato Anthropic)
    if (estado.modo === 'blocos') return send(res, 200, { choices: [{ message: { role: 'assistant', content: [{ type: 'text', text: content }] }, finish_reason: 'stop' }] });
    return send(res, 200, { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] });
  }
  if (u.pathname === '/mock/calls') return send(res, 200, calls);
  if (u.pathname === '/mock/livres') return send(res, 200, { D1, D2, livres: LIVRES, dia: DIA_DE });
  if (u.pathname === '/docs') return send(res, 200, { ok: true });
  if (u.pathname === '/quicktunnel') return send(res, 200, { hostname: 'teste-zapflow-abc.trycloudflare.com' });
  if (u.pathname === '/asr') { calls.asr = (calls.asr || 0) + 1; const ok = String(req.headers['content-type'] || '').startsWith('multipart/form-data') && u.searchParams.get('language') === 'pt'; return ok ? send(res, 200, { text: ' Oi, quero alugar uma casa no Jardim Varginha. ' }) : send(res, 400, { error: 'multipart' }); }
  const m = u.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
  if (m) {
    if (req.headers.apikey !== KEY || req.headers.authorization !== 'Bearer ' + KEY) return send(res, 401, { message: 'Invalid API key' });
    if (body.p_token !== TOKEN) return send(res, 400, { message: 'token inválido' });
    calls.rpc.push({ fn: m[1], body });
    if (m[1] === 'ia_buscar_imoveis') { const bn = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^(jardim|jd\.?|vila|vl\.?|parque|chacara|recanto)\s+/, '').trim();
      const bq = bn(body.p_bairro);
      const r = IMOVEIS.filter(i => (!body.p_finalidade || i.finalidade === body.p_finalidade) && (!body.p_uso || i.uso === body.p_uso)
        && (!bq || bn(i.bairro) === bq || bn(i.bairro).includes(bq) || bq.includes(bn(i.bairro)))
        && (!body.p_preco_max || i.valor_aluguel <= body.p_preco_max) && (!body.p_quartos_min || i.quartos >= body.p_quartos_min)
        && (!body.p_vagas_min || (i.vagas || 0) >= body.p_vagas_min) && (body.p_aceita_pets !== true || i.aceita_pets));
      return send(res, 200, { total_encontrado: r.length, mostrando: r.length, bairro_pedido_tem_imovel: !bq || r.length > 0, imoveis: r }); }
    if (m[1] === 'ia_detalhe_imovel') { const i = IMOVEIS.find(x => x.codigo === body.p_codigo); return send(res, 200, i ? { encontrado: true, disponivel: true, imovel: i } : { encontrado: false }); }
    if (m[1] === 'ia_bairros') return send(res, 200, [{ bairro: 'Jardim Varginha', imoveis: 3 }, { bairro: 'Parelheiros', imoveis: 2 }, { bairro: 'Vila São José', imoveis: 1 }]);
    if (m[1] === 'ia_conhecimento_texto') return send(res, 200, { itens: [{ categoria: 'locacao', pergunta: 'Qual o depósito (caução) para alugar?', resposta: 'Depósito no valor de 2 aluguéis.' }, { categoria: 'pagamentos', pergunta: 'Como pago o depósito e a taxa?', resposta: 'Exclusivamente via PIX, só depois de falar com a equipe de Finanças.' }] });
    if (m[1] === 'ia_resultados') return send(res, 200, { clientes_novos: 3, visitas: { marcadas: 2, realizadas: 1, canceladas: 0, faltaram: 0, pendentes: 1 }, contratos: 1, valor_contratos: 1200 });
    if (m[1] === 'ia_horarios_livres') return send(res, 200, { agenda_ativa: true, duracao_minutos: 60, dias: Object.entries(LIVRES).filter(([d]) => !body.p_data || d >= body.p_data).slice(0, body.p_dias || 3).map(([data, horarios]) => ({ data, dia: DIA_DE[data] || data, horarios })) });
    if (m[1] === 'ia_agendar_visita') { const [d, h] = body.p_inicio.split(' '); if (!(LIVRES[d] || []).includes(h)) return send(res, 200, { ok: false, motivo: 'Esse horário não está livre.', horarios_livres: [{ data: D1, dia: DIA_DE[D1], horarios: LIVRES[D1] }] });
      LIVRES[d] = LIVRES[d].filter(x => x !== h); const v = { visita_id: 'ab12cd34', quando: `${DIA_DE[d] || d} às ${h}`, imovel: body.p_codigo, titulo: '4 COMODOS', publicado_site: true, cliente: body.p_nome || 'Cliente', endereco: 'Rua Ervin Fuhrmann, nº 11, Jardim Varginha', corretor: 'Rubia', whatsapp: body.p_whatsapp }; VISITAS.push(v); return send(res, 200, { ok: true, duracao_minutos: 60, ...v }); }
    if (m[1] === 'ia_visitas_do_cliente') return send(res, 200, VISITAS.filter(v => v.whatsapp === body.p_whatsapp));
    if (m[1] === 'ia_cancelar_visita') { const i = VISITAS.findIndex(v => v.visita_id === body.p_visita_id && v.whatsapp === body.p_whatsapp); if (i < 0) return send(res, 200, { ok: false }); const [v] = VISITAS.splice(i, 1); const hh = v.quando.split(' às ')[1]; const dia = Object.keys(LIVRES).find(d => (DIA_DE[d] || d) === v.quando.split(' às ')[0]); if (dia && hh && !LIVRES[dia].includes(hh)) LIVRES[dia].push(hh); return send(res, 200, { ok: true, cancelada: v.quando }); }
    if (m[1] === 'ia_registrar_interessado') return send(res, 200, { ok: true, cliente_novo: true });
  }
  send(res, 404, { error: 'mock-ia: ' + u.pathname });
});
srv.listen(PORT, () => console.log(`Ollama + CRM simulados em http://localhost:${PORT}`));

// imita a IA no papel de assistente da equipe: resume, procura imóvel (ferramenta) ou escreve
// uma mensagem pronta (entre ---MENSAGEM--- e ---FIM---), conforme o que o atendente pediu
function assistenteMock(msgs, tools) {
  const ult = msgs[msgs.length - 1];
  if (ult.role === 'tool') {
    let d = {}; try { d = JSON.parse(ult.content); } catch {}
    const im = d.imoveis || [];
    return { role: 'assistant', content: im.length ? `Achei ${im.length} imóvel(is) disponível(is) pra ele: ${im.map(i => i.codigo || i.titulo || '?').join(', ')}.` : 'Não achei imóvel disponível com esses filtros.' };
  }
  const t = String(ult.content || '').toLowerCase(), sys = String(msgs[0].content || '');
  const cliente = (sys.match(/CLIENTE: [^\n]+/g) || []).pop()?.replace('CLIENTE: ', '') || '';
  if (/im[óo]vel|casa|parecid/.test(t) && (tools || []).some(x => x.function.name === 'buscar_imoveis'))
    return { role: 'assistant', content: '', tool_calls: [{ function: { name: 'buscar_imoveis', arguments: { finalidade: 'aluguel', bairro: 'Jardim Varginha', preco_max: 1500 } } }] };
  if (/escrev|resposta|mensagem/.test(t)) return { role: 'assistant', content: 'Sugiro responder assim:\n---MENSAGEM---\nOi! Recebi sua mensagem 😊 Já te ajudo com isso.\n---FIM---' };
  return { role: 'assistant', content: `O cliente disse por último: "${cliente}". Ele quer ajuda com isso.` };
}
