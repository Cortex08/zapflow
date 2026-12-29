/* Modo demonstração: simula a API em memória (use /?demo no navegador). Não é carregado em produção além deste arquivo estático. */
(() => {
if (!(window.__ZF_DEMO || /[?&]demo\b/.test(location.search))) return;
window.__ZF_DEMO = true;
const now = Date.now(), H = 3600e3, D = 24 * H;
let seed = 7; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rnd = (a, b) => a + Math.floor(R() * (b - a + 1)); const pick = a => a[Math.floor(R() * a.length)];
let seq = 1000; const nid = () => ++seq;
const bus = t => window.__zfBus && window.__zfBus({ type: t });
const FN = ['Mariana', 'João', 'Beatriz', 'Carlos', 'Fernanda', 'Rafael', 'Camila', 'Lucas', 'Juliana', 'Pedro', 'Aline', 'Thiago', 'Patrícia', 'Gustavo', 'Larissa', 'Bruno', 'Renata', 'Diego', 'Vanessa', 'Felipe'];
const LN = ['Costa', 'Lima', 'Souza', 'Alves', 'Rocha', 'Ribeiro', 'Martins', 'Barbosa', 'Nunes', 'Teixeira', 'Gomes', 'Araújo', 'Pereira', 'Melo'];
const CITY = ['São Paulo', 'Rio de Janeiro', 'Belo Horizonte', 'Curitiba', 'Niterói', 'Campinas', 'Recife', 'Goiânia'];
const DDD = ['11', '21', '31', '41', '19', '81', '62'];
const mkPhone = () => '55' + pick(DDD) + '9' + String(rnd(10000000, 99999999));

const instances = [
  { id: 1, name: 'comercial-1', label: 'Comercial 1', status: 'open', phone: '5511987654321', daily_limit: 200, sent_today: 142, enabled: 1 },
  { id: 2, name: 'comercial-2', label: 'Comercial 2', status: 'open', phone: '5521998765432', daily_limit: 200, sent_today: 96, enabled: 1 },
  { id: 3, name: 'suporte', label: 'Suporte', status: 'open', phone: '5531991234567', daily_limit: 150, sent_today: 31, enabled: 1 },
  { id: 4, name: 'celular-novo', label: 'Celular novo', status: 'connecting', phone: null, daily_limit: 50, sent_today: 0, enabled: 1 },
  { id: 5, name: 'ig-lojacentral', label: 'Loja Central', channel: 'instagram', ig_user: 'lojacentral', status: 'open', phone: 'lojacentral', daily_limit: 40, sent_today: 14, enabled: 1, note: '' },
  { id: 6, name: 'ig-studiobela', label: 'Studio Bela', channel: 'instagram', ig_user: 'studio.bela', status: 'close', phone: 'studio.bela', daily_limit: 30, sent_today: 0, enabled: 1, note: 'A sessão expirou. Entre novamente.' }
];
const lists = [{ id: 1, name: 'Clientes · Outubro' }, { id: 2, name: 'Leads do Site' }, { id: 3, name: 'Instagram · Lojas parceiras', channel: 'instagram' }];
const contacts = [];
[[1, 48], [2, 30]].forEach(([lid, n]) => { for (let i = 0; i < n; i++) { const fn = pick(FN); contacts.push({ id: nid(), list_id: lid, name: fn + ' ' + pick(LN), phone: mkPhone(), vars: { cidade: pick(CITY) }, opted_out: R() < .05 ? 1 : 0, valid: R() < .08 ? 0 : R() < .7 ? 1 : null }); } });
const IGH = ['papelaria.central', 'cantinho.criativo', 'loja.da.ana', 'estudio.mimo', 'casa.do.papel', 'bazar.luz', 'atelie.flor', 'mundo.presente', 'doce.lar.decor', 'lojinha.da.bia', 'papel.e.arte', 'caixinha.mimos'];
IGH.forEach((h, i) => contacts.push({ id: nid(), list_id: 3, name: i % 3 === 0 ? '' : h.replace(/\./g, ' ').replace(/^./, c => c.toUpperCase()), phone: h, vars: {}, opted_out: i === 7 ? 1 : 0, valid: i === 10 ? 0 : null }));
const templates = [
  { id: 1, name: 'Boas-vindas', body: '{Olá|Oi}, {{primeiro_nome}}! {{saudacao}} 👋\nSeja bem-vindo(a). Qualquer dúvida é só responder por aqui.' },
  { id: 2, name: 'Promoção relâmpago', body: '{{saudacao}}, {{primeiro_nome}}!\n\n*Só hoje:* 20% de desconto em toda a loja para clientes de {{cidade:sua cidade}}.\nResponda *QUERO* e eu envio o cupom.\n\nPara sair da lista, responda SAIR.' },
  { id: 3, name: 'Lembrete de pagamento', body: 'Oi, {{primeiro_nome}}. Passando para lembrar que seu boleto vence amanhã. Se já pagou, desconsidere. 🙂' }
];
const campaigns = [], messages = {};
function seedMsgs(cid, lid, doneRatio) {
  const igl = (lists.find(l => l.id === lid) || {}).channel === 'instagram';
  messages[cid] = contacts.filter(c => c.list_id === lid && !c.opted_out && c.valid !== 0).map((c, i, a) => {
    const done = i < a.length * doneRatio, fail = done && R() < .05; const st = !done ? 'pending' : fail ? 'failed' : igl ? (R() < .3 ? 'read' : 'sent') : R() < .45 ? 'read' : R() < .8 ? 'delivered' : 'sent';
    const ins = igl ? instances[4] : instances[i % 3];
    return { id: nid(), name: c.name, phone: c.phone, handle: igl ? c.phone : undefined, status: st, instance_id: done ? ins.id : null, instance_label: done ? ins.label : null, error: fail ? (igl ? 'Perfil não encontrado' : 'Número sem WhatsApp') : '', sent_at: done ? now - (a.length - i) * 55e3 : null };
  });
}
campaigns.push(
  { id: 1, name: 'Black Friday · Antecipada', message: '{{saudacao}}, {{primeiro_nome}}! 🖤\n\n*Black Friday chegou antes:* até 40% OFF até domingo.\nResponda *QUERO* para receber o link.\n\nPara sair da lista, responda SAIR.', list_id: 1, instance_ids: [1, 2, 3], delay_min: 15, delay_max: 40, batch_size: 20, batch_pause: 120, window_start: 8, window_end: 20, validate_numbers: 1, status: 'running', created_at: now - 2 * H, started_at: now - 25 * 60e3 },
  { id: 2, name: 'Aviso de manutenção', message: 'Olá, {{primeiro_nome}}. Amanhã das 2h às 4h o sistema ficará em manutenção.', list_id: 2, instance_ids: [1, 3], delay_min: 10, delay_max: 30, batch_size: 25, batch_pause: 90, window_start: 8, window_end: 20, validate_numbers: 1, status: 'done', created_at: now - 3 * D, started_at: now - 3 * D, finished_at: now - 3 * D + 50 * 60e3 },
  { id: 3, name: 'Recuperação de carrinho', message: '{Oi|Olá}, {{primeiro_nome}}! Você deixou itens no carrinho. Finalize hoje e ganhe frete grátis.', list_id: 2, instance_ids: [1, 2], delay_min: 20, delay_max: 45, batch_size: 20, batch_pause: 150, window_start: 9, window_end: 19, validate_numbers: 1, status: 'draft', created_at: now - 20 * 60e3 }
);
campaigns.push({ id: 4, name: 'DM · Lançamento da coleção', channel: 'instagram', message: '{Oi|Olá}, {{primeiro_nome}}! Vimos o perfil de vocês (@{{usuario}}) e queremos apresentar a nova coleção. Posso mandar o catálogo?', list_id: 3, instance_ids: [5], delay_min: 45, delay_max: 120, batch_size: 10, batch_pause: 600, window_start: 9, window_end: 19, validate_numbers: 0, status: 'done', created_at: now - D, started_at: now - D, finished_at: now - D + 40 * 60e3 });
seedMsgs(1, 1, .6); seedMsgs(2, 2, 1); seedMsgs(3, 2, 0); messages[3] = []; seedMsgs(4, 3, 1);
const cl = c => (lists.find(l => l.id === c.list_id) || {}).name;
function cview(c) {
  const m = messages[c.id] || []; const cnt = s => m.filter(x => s.includes(x.status)).length;
  const total = c.status === 'draft' ? contacts.filter(x => x.list_id === c.list_id && !x.opted_out).length : m.length;
  return { ...c, list_name: cl(c), total, sent: cnt(['sent', 'delivered', 'read']), delivered: cnt(['delivered', 'read']), read: cnt(['read']), failed: cnt(['failed']), note: '', instances: c.instance_ids.map(id => { const i = instances.find(x => x.id === id) || {}; return { label: i.label, status: i.status, sent: m.filter(x => x.instance_id === id && x.status !== 'pending' && x.status !== 'failed').length }; }) };
}
const autos = [
  { id: 1, instance_id: 5, type: 'comment', name: 'Comentário “QUERO” → catálogo', media_pk: null, media_label: 'Últimas 5 publicações', keyword: 'quero, eu quero, link', message: '{Oi|Olá}, {{primeiro_nome}}! Vi seu comentário 🖤 Aqui está o catálogo: exemplo.com/catalogo', active: true, triggered: 23, pend: 2, sent: 21, failed: 0 },
  { id: 2, instance_id: 5, type: 'like', name: 'Curtiu o vídeo → cupom', media_pk: '9002', media_label: 'Promo de outubro', keyword: '', message: 'Obrigado pela curtida, {{usuario}}! 🎁 Cupom de 10%: VIDEO10', active: true, triggered: 9, pend: 0, sent: 8, failed: 1 }
];
const autoView = a => { const i = instances.find(x => x.id === a.instance_id) || {}; return { ...a, instance_label: i.label, ig_user: i.ig_user, pending: a.pend }; };
const convs = [
  { instance_id: 1, phone: '5511955501234', name: 'Ana Paula', unread: 2, msgs: [{ dir: 'out', text: 'Boa tarde, Ana! 🖤 *Black Friday chegou antes:* até 40% OFF até domingo. Responda *QUERO* para receber o link.', ts: now - 50 * 60e3 }, { dir: 'in', text: 'QUERO!', ts: now - 12 * 60e3 }, { dir: 'in', text: 'Esse desconto vale para o plano anual também?', ts: now - 11 * 60e3 }] },
  { instance_id: 2, phone: '5521977771111', name: 'Ricardo Menezes', unread: 0, msgs: [{ dir: 'out', text: 'Oi, Ricardo! Passando para lembrar que seu boleto vence amanhã.', ts: now - 5 * H }, { dir: 'in', text: 'Já paguei ontem, obrigado!', ts: now - 4.8 * H }, { dir: 'out', text: 'Perfeito, obrigado pelo retorno! 🙂', ts: now - 4.7 * H }] },
  { instance_id: 3, phone: '5531933339999', name: 'Camila Duarte', unread: 1, msgs: [{ dir: 'in', text: 'Boa tarde, vocês entregam em Contagem?', ts: now - 30 * 60e3 }] },
  { instance_id: 5, phone: '1000123', name: '@ana.l', unread: 1, msgs: [{ dir: 'out', text: 'Oi, Ana! Vi seu comentário 🖤 Aqui está o catálogo: exemplo.com/catalogo', ts: now - 3 * H }, { dir: 'in', text: 'Amei! Vocês fazem envio para Recife?', ts: now - 2 * H }] },
  { instance_id: 1, phone: '5541922224444', name: '', unread: 0, msgs: [{ dir: 'in', text: 'SAIR', ts: now - 26 * H }] }
];
const logs = [];
const fjobs = [];
function fjv(x) { // simula o avanço da importação (25 seguidores por segundo) e, ao terminar, cria os contatos
  const total = x.limit_n || 1240;
  if (x.status === 'running') { x.found = Math.min(total, Math.floor((Date.now() - x.t0) / 40)); x.skipped = Math.floor(x.found * .03); x.added = x.found - x.skipped;
    if (x.found >= total) { x.status = 'done'; for (let k = 0; k < Math.min(x.added, 60); k++) contacts.push({ id: nid(), list_id: x.list_id, name: '', phone: 'seguidor' + (k + 1), vars: {}, valid: null, opted_out: 0 }); addLog('info', 'instagram', `Seguidores: concluído — ${x.added} novos na lista`); } }
  return { ...x, ig_user: (instances.find(i => i.id === x.instance_id) || {}).ig_user, list_name: (lists.find(l => l.id === x.list_id) || {}).name };
}
const addLog = (level, source, msg, ts) => { logs.unshift({ id: nid(), ts: ts || Date.now(), level, source, msg }); if (logs.length > 300) logs.pop(); };
[['info', 'sistema', 'Sistema iniciado. Evolution API em http://evolution:8080', 2 * H], ['info', 'conexão', 'Comercial 1 conectado (5511987654321)', 110 * 60e3], ['info', 'conexão', 'Comercial 2 conectado (5521998765432)', 105 * 60e3], ['info', 'conexão', 'Suporte conectado (5531991234567)', 100 * 60e3], ['info', 'campanha', 'Campanha “Black Friday · Antecipada” iniciada', 25 * 60e3], ['warn', 'envio', 'Comercial 2 atingiu 90% do limite diário', 12 * 60e3], ['error', 'envio', 'Falha para 5521988887777: número sem WhatsApp', 9 * 60e3], ['info', 'inbox', 'Nova resposta de Ana Paula', 11 * 60e3]].forEach(([l, s, m, ago]) => addLog(l, s, m, now - ago));
const settings = { ig_url: 'http://ig:8090', ig_key_set: true, google_maps_key_set: true, google_maps_key_hint: '••••x9Qa', evolution_url: 'http://evolution:8080', evolution_key_set: true, evolution_key_hint: '••••a91f', public_url: 'http://app:3000', webhook_url: 'http://app:3000/webhook/evolution?k=••••••••', default_country: '55', optout_keywords: 'sair,parar,stop,cancelar,remover', optout_reply: 'Tudo certo, você não receberá mais nossas mensagens.', delay_min: 15, delay_max: 40, batch_size: 20, batch_pause: 120, window_start: 8, window_end: 20, daily_limit: 200 };


/* ---- Buscar empresas (Google Maps) ---- */
const BAIRROS = ['Centro', 'Cambuí', 'Taquaral', 'Barão Geraldo', 'Vila Industrial', 'Jd. Proença', 'Bonfim', 'Ouro Verde', 'Guanabara', 'Nova Campinas'];
const RUAS = ['Barão de Jaguara', 'Dr. Quirino', 'Irmã Serafina', 'Conceição', 'Anchieta', 'Francisco Glicério', 'José Paulino', 'Moraes Sales', 'Coronel Quirino', 'Joaquim Nabuco'];
const SUFIXOS = ['Central', 'Express', 'do Bairro', 'Premium', 'Popular', 'Criativa', 'Nova', 'Avenida', 'Total', 'Brasil'];
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const mapsJobs = [], mapsLeads = {};
function mkLead(qy, loc) {
  const mobile = R() < .62, ddd = '19', a = rnd(10000000, 99999999), b7 = rnd(2000000, 9999999);
  return { id: nid(), place_id: 'p' + nid(), name: `${cap(qy.replace(/s$/i, ''))} ${pick(SUFIXOS)} ${pick(BAIRROS)}`, address: `Rua ${pick(RUAS)}, ${rnd(20, 980)} - ${pick(BAIRROS)}, ${loc}`,
    wa_phone: mobile ? `55${ddd}9${a}` : `55${ddd}3${b7}`, phone_label: mobile ? `(${ddd}) 9${String(a).slice(0, 4)}-${String(a).slice(4)}` : `(${ddd}) 3${String(b7).slice(0, 3)}-${String(b7).slice(3)}`,
    mobile: mobile ? 1 : 0, website: R() < .3 ? 'https://exemplo.com.br' : null, rating: (35 + rnd(0, 14)) / 10, ratings: rnd(4, 320), maps_uri: 'https://maps.google.com/', imported: 0 };
}
(() => { const id = nid(); mapsJobs.push({ id, query: 'papelarias', location: 'Campinas, SP', limit_n: 50, only_phone: 1, status: 'done', found: 42, scanned: 51, requests: 4, max_requests: 120, note: 'quantidade pedida atingida', created_at: now - 3 * H, finished_at: now - 3 * H + 21e3 });
  mapsLeads[id] = Array.from({ length: 42 }, () => mkLead('papelarias', 'Campinas, SP')).sort((a, b) => b.mobile - a.mobile); })();
function startMapsSim(job) {
  const target = job.limit_n || 87, t = setInterval(() => {
    if (job.status !== 'running') return clearInterval(t);
    const k = Math.min(rnd(4, 8), target - job.found); for (let i = 0; i < k; i++) mapsLeads[job.id].push(mkLead(job.query, job.location));
    mapsLeads[job.id].sort((a, b) => b.mobile - a.mobile); job.found += k; job.scanned += k + 1; job.requests += rnd(1, 2);
    if (job.found >= target) { job.status = 'done'; job.finished_at = Date.now(); job.note = job.limit_n ? 'quantidade pedida atingida' : ''; clearInterval(t); addLog('info', 'maps', `Busca “${job.query}” em ${job.location}: ${job.found} empresas`); }
    bus('maps');
  }, 1100);
}

function fakeQR(i, t) {
  let s2 = (i * 9301 + t * 49297) % 233280; const r = () => (s2 = (s2 * 9301 + 49297) % 233280) / 233280; const N = 29; let d = '';
  const fin = (x, y) => `M${x} ${y}h7v7h-7z M${x + 1} ${y + 1}v5h5v-5z M${x + 2} ${y + 2}h3v3h-3z`;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { if ((x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9)) continue; if (r() < .48) d += `M${x} ${y}h1v1h-1z`; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${N + 4} ${N + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${N + 4}" height="${N + 4}" fill="#fff"/><path fill-rule="evenodd" d="${fin(0, 0)} ${fin(N - 7, 0)} ${fin(0, N - 7)}" fill="#000"/><path d="${d}" fill="#000"/></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}
const iv = i => ({ ...i, connectAt: undefined });
const lview = l => { const cs = contacts.filter(c => c.list_id === l.id); return { ...l, total: cs.length, optout: cs.filter(c => c.opted_out).length, invalid: cs.filter(c => c.valid === 0).length }; };

function tickSim() {
  const c = campaigns.find(x => x.status === 'running'); const m = c && messages[c.id];
  if (c) {
    const open = instances.filter(i => c.instance_ids.includes(i.id) && i.status === 'open' && i.enabled);
    const nx = m.find(x => x.status === 'pending');
    if (nx && open.length) { const i = open[nx.id % open.length]; const f = R() < .06; nx.status = f ? 'failed' : 'sent'; nx.error = f ? 'Número sem WhatsApp' : ''; nx.instance_id = i.id; nx.instance_label = i.label; nx.sent_at = Date.now(); if (!f) i.sent_today++; addLog(f ? 'error' : 'info', 'envio', f ? `Falha para ${nx.phone}: número sem WhatsApp` : `${i.label} → ${nx.name}`); bus('campaign'); }
    else if (!nx) { c.status = 'done'; c.finished_at = Date.now(); addLog('info', 'campanha', `Campanha “${c.name}” concluída`); bus('campaign'); }
  }
  Object.values(messages).forEach(a => { const s = a.find(x => x.status === 'sent' && R() < .5); if (s) s.status = 'delivered'; const d = a.find(x => x.status === 'delivered' && R() < .3); if (d) d.status = 'read'; });
}
setInterval(tickSim, 2200);
setTimeout(() => { const cv = convs[1]; cv.msgs.push({ dir: 'in', text: 'Vocês têm esse produto em outra cor?', ts: Date.now() }); cv.unread++; addLog('info', 'inbox', 'Nova resposta de Ricardo Menezes'); bus('inbox'); }, 28000);

const j = (d, s = 200) => [s, d];
// ---- Atendente IA (demonstração: imóveis fictícios, nada é enviado) ----
const iaCfg = { ia_enabled: '1', ia_mode: 'copiloto', ia_instances: '1', ia_ignorar: '', ollama_url: 'http://ollama:11434', ollama_model: 'qwen2.5:7b', crm_url: 'https://seu-crm.supabase.co', crm_key: 'sb_publishable_demo', ia_nome: 'Estela', ia_agendar: '1', ia_empresa: 'Imobiliária Estrela de Davi', ia_instrucoes: 'Atendemos de segunda a sexta das 9h às 18h e sábado até 12h. Visitas só com corretor.', ia_pausa_horas: '12', ia_debounce: '8', ia_max_respostas: '30', crm_token_set: true, crm_token_hint: '••••b40' };
const iaMotor = { ativo: 'nuvem', modelo: 'claude-sonnet-5-5', quando: Date.now() - 4 * 60e3, ms: 2100, em_fallback: false, erro_nuvem: null, erro_quando: 0, respostas: { nuvem: 31, local: 2 }, configurado: 'nuvem', modelo_nuvem: 'claude-sonnet-5-5', modelo_local: 'qwen2.5:7b', nuvem_configurada: true, endereco_nuvem: 'https://api.nexxus-pro.site/v1' };
const IMV = [{ c: '012', t: 'casa 4 cômodos', b: 'Jardim Varginha', v: 1200, x: 'aceita pet' }, { c: '018', t: 'kitnet 1 cômodo', b: 'Jardim Varginha', v: 850, x: 'quintal' }, { c: '031', t: 'salão comercial 60 m²', b: 'Parelheiros', v: 650, x: 'porta de aço' }];
let iaSug = [
  { id: 9001, instance_id: 1, phone: '5511987650001', name: 'Carla Souza', pergunta: 'Oi, tem casa pra alugar no Jardim Varginha até 1300?', texto: 'Oi, Carla! Tenho sim 😊\nCód. 012 – casa 4 cômodos no Jardim Varginha – R$ 1.200/mês, aceita pet\nCód. 018 – kitnet 1 cômodo no Jardim Varginha – R$ 850/mês, quintal\nQuer ver as fotos de alguma?', fotos: [], ferramentas: [{ ferramenta: 'buscar_imoveis' }], status: 'pendente', created_at: Date.now() - 4 * 60e3 },
  { id: 9002, instance_id: 1, phone: '5511987650002', name: 'Marcos Lima', pergunta: 'Vocês têm salão comercial em Parelheiros?', texto: 'Oi, Marcos! Tenho este:\nCód. 031 – salão comercial 60 m² em Parelheiros – R$ 650/mês, porta de aço\nQuer que eu mande as fotos?', fotos: [], ferramentas: [{ ferramenta: 'buscar_imoveis' }], status: 'pendente', created_at: Date.now() - 11 * 60e3 }];
let iaConvs = [{ instance_id: 1, phone: '5511987650003', name: 'Juliana Prado', handoff: 1, paused_until: 0, motivo: 'quer visitar o imóvel 012 sábado de manhã' }];
const iaState = (iid, ph) => { const c = iaConvs.find(x => x.instance_id == iid && x.phone === ph); return { ativa: iaCfg.ia_enabled === '1', pausada: !!c && c.paused_until > Date.now(), ate: c?.paused_until || 0, handoff: !!c?.handoff, motivo: c?.motivo || '' }; };
function iaFake(msgs) {
  const t = (msgs[msgs.length - 1].content || '').toLowerCase(); const fmt = i => `Cód. ${i.c} – ${i.t} no ${i.b} – R$ ${i.v.toLocaleString('pt-BR')}/mês, ${i.x}`;
  const dt = k => { const d = new Date(Date.now() + k * 864e5); return ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0'); };
  const prox = [1, 2, 3, 4].map(dt).filter(x => !/^(sáb|dom)/.test(x));
  if (/document|papel|precis|caução|caucao|depósito|deposito|taxa/.test(t)) return { text: 'Para alugar a gente pede:\n• RG e CPF de todos os maiores de idade que vão morar\n• Comprovante de residência dos últimos 30 dias\n• Estado civil e profissão\n• Comprovante de renda dos últimos 3 meses (holerite ou extrato, se for autônomo)\n• 3 números de contato de familiares ou amigos\n\nAs condições: depósito de 2 aluguéis e taxa administrativa de R$ 75 (residencial). Contrato de 36 meses, com 12 obrigatórios. Quer que eu já marque uma visita?', trace: [], fotos: [], handoff: null };
  if (/pix|pagar|pagamento/.test(t)) return { text: 'O depósito e a taxa são pagos só via PIX, e sempre depois de falar com a nossa equipe de Finanças, tá? Vou chamar um corretor para te orientar certinho 😊', trace: [{ ferramenta: 'chamar_corretor' }], fotos: [], handoff: 'quer pagar' };
  if (/proposta|corretor|negoci/.test(t)) return { text: 'Perfeito! Já avisei um corretor, ele continua seu atendimento por aqui em instantes.', trace: [{ ferramenta: 'chamar_corretor' }], fotos: [], handoff: 'proposta' };
  if (/cancel/.test(t)) return { text: 'Cancelei sua visita, tudo bem! Se quiser marcar outro dia é só falar 😊', trace: [{ ferramenta: 'minhas_visitas' }, { ferramenta: 'cancelar_visita' }], fotos: [], handoff: null };
  if (/(\d{1,2})\s*(h|:)/.test(t) && msgs.some(m => /visit/i.test(m.content))) { const h = t.match(/(\d{1,2})\s*(h|:)/)[1].padStart(2, '0'); return { text: `Prontinho! ✅ Visita marcada para ${prox[0]} às ${h}:00 no imóvel 012 – Rua Ervin Fuhrmann, nº 11, Jardim Varginha. A Rubia vai te encontrar lá. Se não puder ir, me avisa por aqui!`, trace: [{ ferramenta: 'marcar_visita' }], fotos: [], handoff: null }; }
  if (/visit/.test(t)) return { text: `Claro! Para visitar a casa do Jardim Varginha (cód. 012) tenho: ${prox[0]} às 09:00, ${prox[0]} às 14:00 ou ${prox[1]} às 10:00. Qual fica melhor pra você?`, trace: [{ ferramenta: 'ver_horarios' }], fotos: [], handoff: null };
  if (/foto/.test(t)) return { text: 'Te mandei as fotos aqui embaixo 👇', trace: [{ ferramenta: 'enviar_fotos' }], fotos: [{ url: '#', legenda: 'Imóvel 012' }, { url: '#', legenda: 'Imóvel 012' }], handoff: null };
  if (/comerc|sal[aã]o|loja|ponto/.test(t)) return { text: 'Tenho este ponto comercial:\n' + fmt(IMV[2]) + '\nQuer ver as fotos?', trace: [{ ferramenta: 'buscar_imoveis' }], fotos: [], handoff: null };
  if (/moema|centro|pinheiros/.test(t)) return { text: 'Nesse bairro não tenho nada disponível agora 😕 Mais perto, no Jardim Varginha, tenho:\n' + fmt(IMV[0]) + '\nTe interessa?', trace: [{ ferramenta: 'buscar_imoveis' }], fotos: [], handoff: null };
  if (/alug|casa|apart|quarto|imóvel|imovel|comprar/.test(t)) return { text: 'Tenho estas opções:\n' + fmt(IMV[0]) + '\n' + fmt(IMV[1]) + '\nQuer ver as fotos de alguma?', trace: [{ ferramenta: 'buscar_imoveis' }], fotos: [], handoff: null };
  return { text: 'Oi! Aqui é a Estela, da Imobiliária Estrela de Davi 😊 Você procura imóvel para alugar ou comprar? Tem algum bairro em mente?', trace: [], fotos: [], handoff: null };
}

// ---- Atendimento (demonstração) ----
convs.push(
  { instance_id: 1, phone: '5511987650001', name: 'Carla Souza', unread: 1, msgs: [{ dir: 'in', text: 'Oi, tem casa pra alugar no Jardim Varginha até 1300?', ts: now - 4 * 60e3 }] },
  { instance_id: 1, phone: '5511987650002', name: 'Marcos Lima', unread: 1, msgs: [{ dir: 'in', text: 'Vocês têm salão comercial em Parelheiros?', ts: now - 11 * 60e3 }] },
  { instance_id: 1, phone: '5511987650003', name: 'Juliana Prado', unread: 1, msgs: [{ dir: 'in', text: 'Oi! Vi a casa 2 quartos do Jardim Varginha', ts: now - 40 * 60e3 }, { dir: 'out', text: 'Oi, Juliana! É a Cód. 012 – casa 2 quartos – R$ 1.200/mês, aceita pet. Quer ver as fotos?', ts: now - 39 * 60e3 }, { dir: 'in', text: 'Quero visitar sábado de manhã, pode ser?', ts: now - 18 * 60e3 }, { dir: 'out', text: 'Perfeito! Já avisei um corretor, ele continua seu atendimento por aqui em instantes.', ts: now - 18 * 60e3 }, { dir: 'in', text: 'Ok, fico no aguardo', ts: now - 17 * 60e3 }] });
const atSt = { '1|5511987650003': { status: 'aberto', tags: ['visita', 'aluguel'], nota: 'Quer visitar a 012 sábado de manhã. Tem 1 cachorro pequeno.' }, '1|5511955501234': { status: 'em_atendimento', responsavel: 'admin', tags: ['black friday'], nota: '', assumido_em: now - 10 * 60e3 }, '1|5541922224444': { status: 'finalizado', finalizado_em: now - 25 * H, tags: [] } };
const atGet = k => atSt[k] || (atSt[k] = { status: 'aberto', responsavel: '', tags: [], nota: '' });
const atAba = (c) => { const a = atGet(c.instance_id + '|' + c.phone); if (a.status === 'finalizado') return 'finalizados'; if (a.status === 'em_atendimento') return 'atendendo';
  const ic = iaConvs.find(x => x.instance_id === c.instance_id && x.phone === c.phone); const inst = instances.find(i => i.id === c.instance_id) || {};
  return iaCfg.ia_enabled === '1' && inst.channel !== 'instagram' && (!iaCfg.ia_instances || iaCfg.ia_instances.split(',').includes(String(c.instance_id))) && !(ic && (ic.handoff || ic.paused_until > Date.now())) ? 'ia' : 'fila'; };
function atRoute(method, p, body) {
  let m; const is = (me, re) => method === me && (m = p.match(re)); const [path, qs] = p.split('?');
  const rowOf = c => { const a = atGet(c.instance_id + '|' + c.phone), l = c.msgs[c.msgs.length - 1], li = [...c.msgs].reverse().find(x => x.dir === 'in'); const ic = iaConvs.find(x => x.instance_id === c.instance_id && x.phone === c.phone); const inst = instances.find(i => i.id === c.instance_id) || {};
    return { instance_id: c.instance_id, instance_label: inst.label, channel: inst.channel || 'whatsapp', phone: c.phone, name: c.name, last_text: l.text, last_dir: l.dir, last_ts: l.ts, unread: c.unread, esperando: a.status !== 'finalizado' && l.dir === 'in', espera_desde: li ? li.ts : null, responsavel: a.responsavel || '', tags: a.tags, handoff: !!ic?.handoff, motivo: ic?.motivo || '' }; };
  const all = () => convs.filter(c => c.msgs.some(x => x.dir === 'in'));
  const counts = () => { const k = { fila: 0, aguardando: 0, atendendo: 0, ia: 0, finalizados: 0 }; all().forEach(c => { const a = atAba(c); k[a]++; if (a === 'fila' && c.msgs[c.msgs.length - 1].dir === 'in') k.aguardando++; }); return k; };
  if (method === 'GET' && path === '/atendimento') { const aba = new URLSearchParams(qs || '').get('aba') || 'fila'; const rows = all().filter(c => aba === 'todas' || atAba(c) === aba).map(c => ({ ...rowOf(c), aba: atAba(c) })).sort((a, b) => (b.esperando - a.esperando) || (a.esperando ? a.espera_desde - b.espera_desde : b.last_ts - a.last_ts)); return j({ rows, counts: counts() }); }
  if (is('GET', /^\/atendimento\/contagem$/)) return j(counts());
  if (is('GET', /^\/atendimento\/tags$/)) return j([...new Set(Object.values(atSt).flatMap(a => a.tags || []).concat(['quente', 'frio', 'venda', 'retornar']))].sort());
  const conv = () => convs.find(c => c.instance_id == m[1] && c.phone === m[2]);
  const det = () => { const c = conv(), a = atGet(m[1] + '|' + m[2]); const sug = iaSug.find(x => x.instance_id == m[1] && x.phone === m[2]);
    return j({ status: a.status, aba: atAba(c), responsavel: a.responsavel || '', tags: a.tags, nota: a.nota || '', ia: iaState(m[1], m[2]), listas: c.phone.startsWith('55119876') ? ['Leads Facebook — imóveis'] : ['Clientes 2025'], campanhas: c.phone.startsWith('55119876') ? [] : [{ name: 'Black Friday', sent_at: now - 50 * 60e3 }], primeiro_contato: c.msgs[0].ts, mensagens: c.msgs.length, sugestao: sug ? { id: sug.id, texto: sug.texto } : null }); };
  const setIa = (pause) => { let ic = iaConvs.find(x => x.instance_id == m[1] && x.phone === m[2]); if (!ic) { ic = { instance_id: +m[1], phone: m[2], name: '', handoff: 0, paused_until: 0, motivo: '' }; iaConvs.push(ic); } ic.handoff = 0; ic.paused_until = pause ? Date.now() + 720 * 3600e3 : 0; ic.motivo = pause ? 'em atendimento humano' : ''; };
  if (is('GET', /^\/atendimento\/(\d+)\/(\w+)$/)) return det();
  if (is('PUT', /^\/atendimento\/(\d+)\/(\w+)$/)) { const a = atGet(m[1] + '|' + m[2]); if (body.tags) a.tags = [...new Set(body.tags.map(t => String(t).trim()).filter(Boolean))]; if (body.nota !== undefined) a.nota = body.nota; return det(); }
  if (is('POST', /^\/atendimento\/(\d+)\/(\w+)\/assumir$/)) { Object.assign(atGet(m[1] + '|' + m[2]), { status: 'em_atendimento', responsavel: 'admin', assumido_em: Date.now() }); setIa(true); iaSug = iaSug.filter(x => !(x.instance_id == m[1] && x.phone === m[2])); return det(); }
  if (is('POST', /^\/atendimento\/(\d+)\/(\w+)\/devolver-ia$/)) { Object.assign(atGet(m[1] + '|' + m[2]), { status: 'aberto', responsavel: '' }); setIa(false); return det(); }
  if (is('POST', /^\/atendimento\/(\d+)\/(\w+)\/finalizar$/)) { if (body.mensagem) conv().msgs.push({ dir: 'out', text: body.mensagem, ts: Date.now() }); Object.assign(atGet(m[1] + '|' + m[2]), { status: 'finalizado', finalizado_em: Date.now() }); setIa(false); addLog('info', 'atendimento', `Atendimento de ${conv().name || m[2]} finalizado`); return j({ ok: true }); }
  if (is('POST', /^\/conversations\/(\d+)\/(\d+)$/)) { const a = atGet(m[1] + '|' + m[2]); if (a.status !== 'em_atendimento') { Object.assign(a, { status: 'em_atendimento', responsavel: 'admin', assumido_em: Date.now() }); setIa(true); } }
  return null;
}

// ---- v12: equipe, resultados, saúde, sistema (demonstração) ----
const users = [{ id: 1, username: 'admin', nome: 'Luiz Felipe', role: 'admin', ativo: true, last_login: now - 5 * 60e3 }, { id: 2, username: 'rubia', nome: 'Rubia Araújo', role: 'atendente', ativo: true, last_login: now - 2 * H }, { id: 3, username: 'erika', nome: 'Erika Souza', role: 'atendente', ativo: true, last_login: now - 26 * H }];
const bks = [1, 2, 3].map(k => ({ nome: `zapflow-${new Date(now - k * 864e5).toISOString().slice(0, 10)}_0300.db`, bytes: 2.4e6 - k * 4e4, ts: now - k * 864e5 }));
function v12Route(method, p, body) {
  let m; const is = (me, re) => method === me && (m = p.split('?')[0].match(re));
  if (is('GET', /^\/ia\/nome$/)) return j({ nome: iaCfg.ia_nome });
  if (is('POST', /^\/ia\/whisper\/test$/)) return j({ ok: true });
  if (p.startsWith('/visitas-grupo')) {
    const MOD = '📅 *NOVA VISITA MARCADA*\n\n🗓️ *Dia:* {dia}\n📍 *Endereço:* {endereco}\n👤 *Cliente:* {cliente}\n🏠 *Imóvel:* {codigo} – {imovel}\n🔗 *Ver o imóvel:* {link}\n📱 *WhatsApp do cliente:* {whatsapp}\n🧑‍💼 *Corretor(a):* {corretor}\n\n_Marcada pela {ia} pelo WhatsApp._';
    window.__vg = window.__vg || { ativo: true, instancia: 1, jid: '120310@g.us', nome: 'Visitas Estrela de Davi', modelo: MOD, cancelar: true, site_url: 'https://crmestrela.vercel.app' };
    const ex = { dia: 'seg 30/11 às 10:00', endereco: 'Rua Ervin Fuhrmann, nº 11, Jardim Varginha, São Paulo', cliente: 'Carla Souza', codigo: '012', imovel: '4 COMODOS', link: window.__vg.site_url ? window.__vg.site_url + '/site/imovel/012' : '', whatsapp: '(11) 98765-0001 · wa.me/5511987650001', corretor: 'Rubia', ia: 'Estela' };
    const mont = t => String(t).split('\n').map(l => { let v = false; const o = l.replace(/\{(\w+)\}/g, (_, k) => { if (!ex[k]) { v = k in ex || ['link'].includes(k); return ''; } return ex[k]; }); return v ? null : o; }).filter(x => x !== null).join('\n');
    if (method === 'PUT') Object.assign(window.__vg, body);
    if (method === 'POST' && p.endsWith('/previa')) return j({ texto: mont(body.modelo || window.__vg.modelo) });
    if (method === 'POST' && p.endsWith('/testar')) return j({ ok: true });
    return j({ ...window.__vg, modelo_padrao: MOD, variaveis: ['dia', 'endereco', 'cliente', 'codigo', 'imovel', 'link', 'whatsapp', 'corretor', 'ia'], previa: mont(window.__vg.modelo) });
  }
  if (is('GET', /^\/equipe$/)) return j(users.filter(u => u.ativo).map(u => ({ username: u.username, nome: u.nome, role: u.role })));
  if (is('GET', /^\/users$/)) return j(users);
  if (is('POST', /^\/users$/)) { if (!/^[a-z0-9._-]{3,30}$/.test(body.username || '')) return err('Usuário: 3 a 30 letras minúsculas, números, ponto, traço ou _ (sem espaço)'); if (String(body.password || '').length < 8) return err('A senha precisa ter ao menos 8 caracteres'); const u = { id: nid(), username: body.username, nome: body.nome, role: body.role, ativo: true, last_login: 0 }; users.push(u); return j(u); }
  if (is('PATCH', /^\/users\/(\d+)$/)) { const u = users.find(x => x.id == m[1]); if (body.role === 'atendente' && u.role === 'admin' && users.filter(x => x.role === 'admin' && x.ativo).length <= 1) return err('Precisa sobrar pelo menos um administrador ativo'); Object.assign(u, Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'password'))); return j(u); }
  if (is('DELETE', /^\/users\/(\d+)$/)) { if (m[1] == 1) return err('Você não pode excluir a si mesmo'); users.splice(users.findIndex(x => x.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/resultados$/)) { const dias = +(new URLSearchParams(p.split('?')[1] || '').get('dias')) || 30, f = dias / 30;
    const serie = Array.from({ length: dias }, (_, k) => { const d = new Date(now - (dias - 1 - k) * 864e5); const w = d.getDay(); const c = Math.round((w === 0 ? 2 : w === 6 ? 6 : 9 + (k * 7) % 6) * (0.8 + ((k * 13) % 5) / 10)); return { dia: d.toISOString().slice(0, 10), conversas: c, visitas: (k * 5) % 7 === 0 ? 1 + (k % 2) : 0 }; });
    const conv = serie.reduce((a, x) => a + x.conversas, 0), vis = serie.reduce((a, x) => a + x.visitas, 0);
    return j({ dias, funil: { conversas: conv, respondidas: Math.round(conv * .96), pela_ia: Math.round(conv * .78), por_humano: Math.round(conv * .31), visitas: vis, visitas_canceladas: Math.round(vis * .1) },
      tempo: { geral: { mediana_s: 41, media_s: 190, ate5min: 88, n: conv }, ia: { mediana_s: 24, media_s: 31, ate5min: 99, n: Math.round(conv * .78) }, humano: { mediana_s: 540, media_s: 1260, ate5min: 41, n: Math.round(conv * .3) } },
      crm: { clientes_novos: Math.round(conv * .4), visitas: { marcadas: vis, realizadas: Math.round(vis * .7), canceladas: Math.round(vis * .1), faltaram: Math.round(vis * .1), pendentes: Math.round(vis * .1) }, contratos: Math.max(1, Math.round(4 * f)), valor_contratos: Math.round(5100 * f) },
      equipe: [{ quem: 'ia', nome: 'Estela', tipo: 'IA', mensagens: Math.round(conv * 3.1), tempo: { mediana_s: 24, ate5min: 99 }, assumiu: 0, finalizou: 0, visitas: vis }, { quem: 'rubia', nome: 'Rubia Araújo', tipo: 'Atendente', mensagens: Math.round(140 * f), tempo: { mediana_s: 420, ate5min: 52 }, assumiu: Math.round(38 * f), finalizou: Math.round(31 * f) }, { quem: 'erika', nome: 'Erika Souza', tipo: 'Atendente', mensagens: Math.round(96 * f), tempo: { mediana_s: 780, ate5min: 33 }, assumiu: Math.round(24 * f), finalizou: Math.round(19 * f) }, { quem: 'admin', nome: 'Luiz Felipe', tipo: 'Administrador', mensagens: Math.round(22 * f), tempo: { mediana_s: 300, ate5min: 60 }, assumiu: Math.round(6 * f), finalizou: Math.round(6 * f) }],
      campanhas: [{ name: 'Casas Jardim Varginha', enviados: Math.round(820 * f), responderam: Math.round(74 * f), taxa: 9, visitas: Math.round(9 * f) }, { name: 'Salões comerciais Parelheiros', enviados: Math.round(410 * f), responderam: Math.round(23 * f), taxa: 5.6, visitas: Math.round(3 * f) }, { name: 'Black Friday', enviados: Math.round(1200 * f), responderam: Math.round(31 * f), taxa: 2.6, visitas: 0 }], serie }); }
  if (is('GET', /^\/saude$/)) return j({ auto_pausar: true, chips: [
    { id: 1, label: 'Comercial 1', phone: '5511988181035', status: 'open', enabled: true, score: 94, nivel: 'ok', motivos: [], dicas: [], metricas: { enviados: 812, entrega: 97.4, resposta: 9.1, falhas: 1.2, descadastros: 4, quedas: 0, idade_dias: 210, max_dia: 160 }, limite: 200, limite_hoje: 200, recomendado: 200, enviados_hoje: 74, aquecer: false, aquecer_dia: 0, aquecer_conversas_24h: 0, auto_pausado: false },
    { id: 2, label: 'Comercial 2', phone: '5511977770000', status: 'open', enabled: true, score: 58, nivel: 'atencao', motivos: ['Quase ninguém responde (1,8%). Para o WhatsApp isso parece spam.', 'O número desconectou 1x nesta semana.'], dicas: ['Mensagem mais curta e pessoal, com pergunta no final, e lista mais qualificada.', 'Quedas seguidas podem ser bloqueio temporário: reduza o volume por alguns dias.'], metricas: { enviados: 1240, entrega: 93.1, resposta: 1.8, falhas: 3.9, descadastros: 9, quedas: 1, idade_dias: 64, max_dia: 240 }, limite: 250, limite_hoje: 250, recomendado: 180, enviados_hoje: 122, aquecer: false, aquecer_dia: 0, aquecer_conversas_24h: 0, auto_pausado: false },
    { id: 3, label: 'Chip novo', phone: '5511966660000', status: 'open', enabled: true, score: 100, nivel: 'ok', motivos: [], dicas: ['Pouco envio na semana: a nota fica mais precisa depois de 20+ mensagens.'], metricas: { enviados: 34, entrega: 100, resposta: 14.7, falhas: 0, descadastros: 0, quedas: 0, idade_dias: 4, max_dia: 20 }, limite: 200, limite_hoje: 50, recomendado: 60, enviados_hoje: 12, aquecer: true, aquecer_dia: 4, aquecer_conversas_24h: 9, auto_pausado: false },
    { id: 4, label: 'Suporte', phone: '5511955550000', status: 'open', enabled: false, score: 31, nivel: 'risco', motivos: ['Só 71% das mensagens chegaram (o normal é acima de 90%).', '3 pessoa(s) pediram para sair (4,1%). Denúncias vêm junto disso.', 'O número desconectou 2x nesta semana.'], dicas: ['Valide os números da lista antes de disparar (Contatos → Validar).'], metricas: { enviados: 73, entrega: 71.2, resposta: 2.7, falhas: 11.4, descadastros: 3, quedas: 2, idade_dias: 12, max_dia: 70 }, limite: 150, limite_hoje: 150, recomendado: 36, enviados_hoje: 0, aquecer: false, aquecer_dia: 0, aquecer_conversas_24h: 0, auto_pausado: true }] });
  if (method === 'PUT' && p === '/saude/config') return j({ ok: true });
  if (is('POST', /^\/saude\/(\d+)\/(aquecer|liberar|limite)$/)) return j({ ok: true });
  if (is('GET', /^\/sistema\/remoto$/)) return j({ ativo: true, url: 'https://exemplo-zapflow-demo.trycloudflare.com', voce_esta_fora: false });
  if (is('GET', /^\/sistema\/backups$/)) return j({ pasta: 'pasta "backups" dentro da pasta do ZapFlow, no computador', lista: bks });
  if (is('POST', /^\/sistema\/backups$/)) { const b = { nome: 'zapflow-agora-manual.db', bytes: 2.41e6, ts: Date.now() }; bks.unshift(b); return j(b); }
  return null;
}
function iaRoute(method, p, body) {
  let m; const is = (me, re) => method === me && (m = p.match(re));
  if (is('GET', /^\/ia\/motor$/)) return j(iaMotor);
  if (is('GET', /^\/ia\/prompt$/)) return j({
    prompt: 'Você é Estela, da Imobiliária Estrela de Davi (imobiliária na Zona Sul de São Paulo).\n\nCOMO VOCÊ TRABALHA\n1. Cliente pediu imóvel: chame buscar_imoveis na hora.\n\nEXEMPLOS\nCliente: tem casa pra alugar?\nVocê: Tenho sim! Cód. 016 – casa 4 cômodos, Jd. São Judas – R$ 850/mês',
    partes: { regras: '', corpo: 'Você é Estela, da Imobiliária Estrela de Davi…\n\nCOMO VOCÊ TRABALHA\n1. Cliente pediu imóvel: chame buscar_imoveis na hora.', corpo_customizado: false, informacoes: '- Quais documentos para alugar?\n  RG, CPF e comprovante de residência dos últimos 30 dias.' },
    tamanhos: { regras: 0, corpo: 120, informacoes: 95, total: 260 },
    contexto: { nome: 'Estela', empresa: 'Imobiliária Estrela de Davi', modelo: 'claude-sonnet-5-5', agendar: true }
  });
  if (is('GET', /^\/ia$/)) return j({ ...iaCfg, resumo: { pendentes: iaSug.length, corretor: iaConvs.filter(c => c.handoff).length, respondidas_24h: 37 }, motor: iaMotor });
  if (is('PUT', /^\/ia$/)) { Object.assign(iaCfg, body); delete iaCfg.crm_token; return iaRoute('GET', '/ia'); }
  if (is('GET', /^\/ia\/ollama$/)) return j({ ok: true, models: [{ name: 'qwen2.5:7b', gb: 4.7 }], model: iaCfg.ollama_model, has_model: iaCfg.ollama_model === 'qwen2.5:7b' });
  if (is('POST', /^\/ia\/ollama\/pull$/)) return j({ ok: true });
  if (is('POST', /^\/ia\/crm\/test$/)) return j({ ok: true, bairros: 14 });
  if (is('POST', /^\/ia\/nuvem\/test$/)) return j({ ok: true, ms: 1800, resposta: 'ok' });
  if (is('POST', /^\/ia\/local\/test$/)) return j({ ok: true, ms: 3200, resposta: 'ok' });
  if (is('POST', /^\/ia\/simular$/)) return j({ ...iaFake(body.messages || []), ms: 2300 + rnd(0, 2500) });
  if (is('GET', /^\/ia\/sugestoes$/)) return j(iaSug.map(s => ({ ...s, instance_label: (instances.find(i => i.id === s.instance_id) || instances[0] || {}).label })));
  if (is('POST', /^\/ia\/sugestoes\/(\d+)\/(aprovar|descartar)$/)) { const s = iaSug.find(x => x.id == m[1]); iaSug = iaSug.filter(x => x.id != m[1]); if (s && m[2] === 'aprovar') addLog('info', 'ia', `Resposta aprovada para ${s.name}`); return j({ ok: true }); }
  if (is('GET', /^\/ia\/conversas$/)) return j(iaConvs.filter(c => c.handoff || c.paused_until > Date.now()).map(c => ({ ...c, instance_label: (instances[0] || {}).label })));
  if (is('GET', /^\/ia\/conversas\/(\d+)\/(\w+)$/)) return j(iaState(m[1], m[2]));
  if (is('POST', /^\/ia\/conversas\/(\d+)\/(\w+)\/(pausar|retomar)$/)) { let c = iaConvs.find(x => x.instance_id == m[1] && x.phone === m[2]); if (!c) { c = { instance_id: +m[1], phone: m[2], name: '', handoff: 0, paused_until: 0, motivo: '' }; iaConvs.push(c); }
    if (m[3] === 'pausar') { c.paused_until = Date.now() + 24 * 3600e3; c.motivo = 'pausado no painel'; } else { c.paused_until = 0; c.handoff = 0; c.motivo = ''; } return j(iaState(m[1], m[2])); }
  return null;
}

const err = (m, s = 400) => [s, { error: m }];
function route(method, path, body, headers) {
  const [p, qs] = path.split('?'); const q = new URLSearchParams(qs || ''); let m;
  const is = (me, re) => method === me && (m = p.match(re));
  { const r = v12Route(method, path, body); if (r) return r; }
  if (p.startsWith('/ia')) { const r = iaRoute(method, p, body); if (r) return r; }
  if (p.startsWith('/atendimento') || p.startsWith('/conversations')) { const r = atRoute(method, path, body); if (r) return r; }
  if (is('POST', /^\/login$/)) return j({ token: 'demo', user: 'admin', nome: 'Luiz Felipe', role: 'admin' });
  if (is('GET', /^\/me$/)) return j({ user: 'admin', nome: 'Luiz Felipe', role: /atendente/.test(location.search) ? 'atendente' : 'admin' });
  if (is('GET', /^\/stats$/)) {
    const all = Object.values(messages).flat(); const sent = all.filter(x => ['sent', 'delivered', 'read'].includes(x.status)).length || 1;
    const today = instances.reduce((a, i) => a + i.sent_today, 0); const base = [182, 244, 318, 261, 427, 389]; const f = [4, 7, 12, 5, 9, 8, 3];
    const sent7 = base.map((v, k) => { const d = new Date(Date.now() - (6 - k) * D); return { date: d.toISOString().slice(0, 10), sent: v, failed: f[k] }; }); sent7.push({ date: new Date().toISOString().slice(0, 10), sent: today, failed: f[6] });
    return j({ instances: { total: instances.length, open: instances.filter(i => i.status === 'open').length }, contacts: contacts.length, campaigns: { running: campaigns.filter(c => c.status === 'running').length, total: campaigns.length }, sentToday: today, dailyCapacity: instances.filter(i => i.status === 'open').reduce((a, i) => a + i.daily_limit, 0), sent7, deliveredRate: Math.round(all.filter(x => ['delivered', 'read'].includes(x.status)).length * 100 / sent), readRate: Math.round(all.filter(x => x.status === 'read').length * 100 / sent) });
  }
  if (is('GET', /^\/instances$/)) return j(instances.map(iv));
  if (is('POST', /^\/instances$/)) { const i = { id: nid(), name: body.label.toLowerCase().replace(/\W+/g, '-'), label: body.label, status: 'connecting', phone: null, daily_limit: body.daily_limit || 200, sent_today: 0, enabled: 1, connectAt: Date.now() + 7000 + rnd(0, 9000) }; instances.push(i); addLog('info', 'conexão', `Conexão “${i.label}” criada, aguardando QR`); return j(iv(i)); }
  if (is('POST', /^\/instances\/sync$/)) return j({ imported: 0 });
  if (is('GET', /^\/instances\/(\d+)\/qr$/)) { const i = instances.find(x => x.id == m[1]); if (!i) return err('Conexão não encontrada', 404); if (i.status !== 'open' && !i.connectAt) i.connectAt = Date.now() + 9000;
    if (i.status !== 'open' && Date.now() >= i.connectAt) { i.status = 'open'; i.phone = mkPhone(); addLog('info', 'conexão', `${i.label} conectado (${i.phone})`); bus('instance'); }
    if (i.status === 'open') return j({ status: 'open', phone: i.phone }); return j({ status: 'connecting', qr: fakeQR(i.id, Math.floor(Date.now() / 20000)), pairingCode: q.get('number') ? 'ZAPF-' + rnd(1000, 9999) : null }); }
  if (is('PATCH', /^\/instances\/(\d+)$/)) { const i = instances.find(x => x.id == m[1]); Object.assign(i, body); return j(iv(i)); }
  if (is('POST', /^\/instances\/(\d+)\/logout$/)) { const i = instances.find(x => x.id == m[1]); i.status = 'close'; i.connectAt = null; i.phone = null; return j({ ok: true }); }
  if (is('DELETE', /^\/instances\/(\d+)$/)) { instances.splice(instances.findIndex(x => x.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/lists$/)) return j(lists.map(lview));
  if (is('POST', /^\/lists$/)) { const l = { id: nid(), name: body.name, channel: body.channel === 'instagram' ? 'instagram' : undefined }; lists.push(l); return j(lview(l)); }
  if (is('DELETE', /^\/lists\/(\d+)$/)) { lists.splice(lists.findIndex(x => x.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/lists\/(\d+)\/contacts$/)) { const per = 50, pg = +q.get('page') || 1, qq = (q.get('q') || '').toLowerCase(); const all = contacts.filter(c => c.list_id == m[1] && (!qq || (c.name + c.phone).toLowerCase().includes(qq))); return j({ rows: all.slice((pg - 1) * per, pg * per), total: all.length, per }); }
  if (is('POST', /^\/lists\/(\d+)\/import$/) && (lists.find(l => l.id == m[1]) || {}).channel === 'instagram') { let added = 0, invalid = 0; (body.text || '').split(/\n/).filter(x => x.trim()).forEach(ln => { const parts = ln.split(/[;\t|,]/).map(x => x.trim()); const hp = parts.filter(x => /^[@\w.]+$/.test(x) || /instagram\.com/.test(x)).pop(); const h = hp && hp.replace(/^.*instagram\.com\//, '').replace(/[@/]/g, '').toLowerCase(); if (!h || /^(usuario|nome|user)$/.test(h)) return invalid++; if (contacts.some(c => c.list_id == m[1] && c.phone === h)) return; contacts.push({ id: nid(), list_id: +m[1], name: parts.find(x => x && x !== hp) || '', phone: h, vars: {}, opted_out: 0, valid: null }); added++; }); return j({ added, duplicates: 0, invalid }); }
  if (is('POST', /^\/lists\/(\d+)\/import$/)) { let added = 0, invalid = 0; (body.text || '').split(/\n/).filter(x => x.trim()).forEach((ln, k) => { if (k === 0 && /nome|telefone|phone/i.test(ln)) return; const d = ln.replace(/\D/g, ''); if (d.length < 10) return invalid++; const p = d.startsWith('55') ? d : '55' + d; contacts.push({ id: nid(), list_id: +m[1], name: ln.split(/[;,\t|]/)[0].replace(/\d|[()\-\s]/g, '') ? ln.split(/[;,\t|]/)[0].trim() : '', phone: p, vars: {}, opted_out: 0, valid: null }); added++; }); return j({ added, duplicates: 0, invalid }); }
  if (is('POST', /^\/lists\/(\d+)\/validate$/)) { const cs = contacts.filter(c => c.list_id == m[1]); addLog('info', 'contatos', `Validando ${cs.length} números no WhatsApp`); setTimeout(() => cs.forEach(c => { if (c.valid == null) c.valid = R() < .1 ? 0 : 1; }), 3000); return j({ started: true, total: cs.length }); }
  if (is('PATCH', /^\/contacts\/(\d+)$/)) { Object.assign(contacts.find(c => c.id == m[1]), body); return j({ ok: true }); }
  if (is('DELETE', /^\/contacts\/(\d+)$/)) { contacts.splice(contacts.findIndex(c => c.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/templates$/)) return j(templates);
  if (is('POST', /^\/templates$/)) { const t = { id: nid(), ...body }; templates.push(t); return j(t); }
  if (is('PUT', /^\/templates\/(\d+)$/)) { Object.assign(templates.find(t => t.id == m[1]), body); return j({ ok: true }); }
  if (is('DELETE', /^\/templates\/(\d+)$/)) { templates.splice(templates.findIndex(t => t.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/campaigns$/)) return j(campaigns.map(cview).reverse());
  if (is('POST', /^\/campaigns$/)) { const c = { id: nid(), ...body, channel: (lists.find(l => l.id == body.list_id) || {}).channel || 'whatsapp', status: body.start ? (body.scheduled_at ? 'scheduled' : 'running') : 'draft', created_at: Date.now(), started_at: body.start ? Date.now() : null }; delete c.start; campaigns.push(c); if (body.start) { seedMsgs(c.id, c.list_id, 0); addLog('info', 'campanha', `Campanha “${c.name}” ${c.status === 'running' ? 'iniciada' : 'agendada'}`); } else messages[c.id] = []; return j(cview(c)); }
  if (is('GET', /^\/campaigns\/(\d+)$/)) return j(cview(campaigns.find(c => c.id == m[1])));
  if (is('GET', /^\/campaigns\/(\d+)\/messages$/)) { const f = q.get('status'), per = 50, pg = +q.get('page') || 1; let a = messages[m[1]] || []; if (f === 'sent') a = a.filter(x => ['sent', 'delivered', 'read'].includes(x.status)); else if (f) a = a.filter(x => x.status === f); return j({ rows: a.slice((pg - 1) * per, pg * per), total: a.length, per }); }
  if (is('POST', /^\/campaigns\/(\d+)\/(start|pause|resume|cancel|retry)$/)) { const c = campaigns.find(x => x.id == m[1]), a = m[2];
    if (a === 'start') { if (!(messages[c.id] || []).length) seedMsgs(c.id, c.list_id, 0); c.status = 'running'; } else if (a === 'pause') c.status = 'paused'; else if (a === 'resume') c.status = 'running'; else if (a === 'cancel') c.status = 'cancelled';
    else { let n = 0; (messages[c.id] || []).forEach(x => { if (x.status === 'failed') { x.status = 'pending'; n++; } }); if (n) c.status = 'running'; return j({ requeued: n }); }
    return j({ ok: true }); }
  if (is('DELETE', /^\/campaigns\/(\d+)$/)) { campaigns.splice(campaigns.findIndex(c => c.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/conversations$/)) return j(convs.map(c => { const l = c.msgs[c.msgs.length - 1]; return { instance_id: c.instance_id, instance_label: (instances.find(i => i.id === c.instance_id) || {}).label, channel: (instances.find(i => i.id === c.instance_id) || {}).channel, phone: c.phone, name: c.name, last_text: l.text, last_dir: l.dir, last_ts: l.ts, unread: c.unread }; }).sort((a, b) => b.last_ts - a.last_ts));
  if (is('GET', /^\/conversations\/(\d+)\/(\d+)$/)) { const c = convs.find(x => x.instance_id == m[1] && x.phone === m[2]); c.unread = 0; return j({ name: c.name, instance_label: (instances.find(i => i.id === c.instance_id) || {}).label, channel: (instances.find(i => i.id === c.instance_id) || {}).channel, messages: c.msgs.map((x, k) => ({ id: k, ...x })) }); }
  if (is('POST', /^\/conversations\/(\d+)\/(\d+)$/)) { const c = convs.find(x => x.instance_id == m[1] && x.phone === m[2]); c.msgs.push({ dir: 'out', text: body.text, ts: Date.now() }); return j({ ok: true }); }
  if (is('POST', /^\/send$/)) { const ns = (body.numbers || '').split(/\n/).map(s => s.replace(/\D/g, '')).filter(Boolean); const open = instances.filter(i => i.status === 'open'); return j({ results: ns.map((n, k) => ({ phone: n.startsWith('55') ? n : '55' + n, ok: true, instance: (body.instance_id ? instances.find(i => i.id === body.instance_id) : open[k % open.length]).label })) }); }
  if (is('GET', /^\/instances\/(\d+)\/groups$/)) { const nm = ['Visitas Estrela de Davi', 'Clientes VIP', 'Promoções da Semana', 'Fornecedores', 'Equipe de Vendas', 'Papelarias de Campinas', 'Escola Nova — Pais', 'Revendedores SP', 'Ofertas Relâmpago']; const rows = nm.map((n, k) => ({ jid: `1203${m[1]}${k}@g.us`, name: n, size: 12 + ((k * 37 + +m[1] * 11) % 240), owner: '5511999990000', created: Date.now() - (k + 1) * 86400e3 * 40, announce: k % 4 === 1, desc: '' })); return j({ rows, total: rows.length, members: rows.reduce((a, g) => a + g.size, 0) }); }
  if (is('POST', /^\/instances\/(\d+)\/groups\/import$/)) { let lid = body.list_id; if (!lid) { lid = nid(); lists.push({ id: lid, name: body.list_name }); } const n = body.jids.length * 9; for (let k = 0; k < n; k++) contacts.push({ id: nid(), list_id: lid, name: '', phone: '55119' + String(80000000 + rnd(0, 9999999)), vars: {}, valid: null, opted_out: 0 }); addLog('info', 'contatos', `Membros de ${body.jids.length} grupo(s): ${n} novos`); return j({ added: n, duplicates: 0, skipped: body.jids.length, list_id: lid }); }
  if (is('POST', /^\/instances\/(\d+)\/groups\/send$/)) { body.jids.forEach((x, k) => setTimeout(() => addLog('info', 'grupos', `Mensagem enviada ao grupo ${k + 1}`), 1500 * (k + 1))); return j({ started: true, total: body.jids.length }); }
  if (is('GET', /^\/setup$/)) return j({ version: '1.0.0', files: [{ name: 'zapflow.zip', label: 'Projeto completo', file: 'zapflow.zip', size: 125000, approx: false }, { name: 'iniciar.bat', label: 'Instalador Windows', file: 'iniciar.bat', size: 4900 }, { name: 'iniciar.sh', label: 'Instalador Linux / Mac', file: 'iniciar.sh', size: 4000 }, { name: 'docker-compose.yml', label: 'docker-compose.yml', file: 'docker-compose.yml', size: 3900 }, { name: 'zapflow.env', label: '.env pronto', file: 'zapflow.env', size: 520 }] });
  if (is('GET', /^\/ig\/accounts\/(\d+)\/me$/)) { const i = instances.find(x => x.id == m[1]); return j({ username: i.ig_user, followers: 1240, following: 310, media: 48, daily_limit: i.daily_limit }); }
  if (is('GET', /^\/ig\/follow-jobs$/)) return j(fjobs.map(fjv));
  if (is('GET', /^\/ig\/follow-jobs\/(\d+)$/)) return j(fjv(fjobs.find(x => x.id == m[1])));
  if (is('POST', /^\/ig\/follow-jobs\/(\d+)\/cancel$/)) { const x = fjobs.find(y => y.id == m[1]); fjv(x); if (x.status === 'running') { x.status = 'cancelled'; x.note = 'Interrompida'; } return j({ ok: true }); }
  if (is('POST', /^\/ig\/follow-jobs\/(\d+)\/resume$/)) { const x = fjobs.find(y => y.id == m[1]); x.status = 'running'; x.note = ''; x.t0 = Date.now() - x.found * 40; return j(fjv(x)); }
  if (is('POST', /^\/ig\/accounts\/(\d+)\/followers$/)) {
    let lid = body.list_id; if (!lid) { lid = nid(); lists.push({ id: lid, name: body.list_name, channel: 'instagram' }); }
    const x = { id: nid(), instance_id: +m[1], list_id: lid, limit_n: body.limit || 0, skip_sent: 1, status: 'running', found: 0, added: 0, skipped: 0, note: '', t0: Date.now(), created_at: Date.now() }; fjobs.unshift(x); addLog('info', 'instagram', 'Importando seguidores (demonstração)'); return j(fjv(x));
  }
  if (is('GET', /^\/ig\/health$/)) return j({ ok: true, accounts: instances.filter(i => i.channel === 'instagram' && i.status === 'open').length });
  if (is('POST', /^\/ig\/accounts$/)) {
    const u = String(body.username || '').replace(/^@/, '').toLowerCase(); if (!u) return err('Informe o usuário do Instagram'); if (!body.password) return err('Informe a senha');
    if (instances.some(i => i.ig_user === u)) return err('Essa conta já está cadastrada');
    const i = { id: nid(), name: 'ig-' + u, label: body.label || '@' + u, channel: 'instagram', ig_user: u, status: u === 'user2fa' ? 'connecting' : 'open', phone: u, daily_limit: body.daily_limit || 40, sent_today: 0, enabled: 1, note: '' }; instances.push(i);
    addLog('info', 'conexão', `Instagram @${u} adicionado`);
    return u === 'user2fa' ? j({ account: iv(i), login: { status: '2fa', message: 'Digite o código do app autenticador (no demo, qualquer código serve).' } }) : j({ account: iv(i), login: { status: 'open' } });
  }
  if (is('POST', /^\/ig\/accounts\/(\d+)\/login$/)) { const i = instances.find(x => x.id == m[1]); if (!i) return err('Conta não encontrada', 404); i.status = 'open'; i.note = ''; return j({ account: iv(i), login: { status: 'open' } }); }
  if (is('GET', /^\/ig\/accounts\/(\d+)\/media$/)) return j([{ pk: '9001', code: 'AAA', caption: 'Lançamento da coleção de outubro', like_count: 312, comment_count: 48 }, { pk: '9002', code: 'BBB', caption: 'Promo de outubro', like_count: 540, comment_count: 71 }, { pk: '9003', code: 'CCC', caption: 'Bastidores do ateliê', like_count: 128, comment_count: 12 }]);
  if (is('GET', /^\/ig\/automations$/)) return j(autos.map(autoView).reverse());
  if (is('POST', /^\/ig\/automations$/)) { const a = { id: nid(), instance_id: body.instance_id, type: body.type, name: body.type === 'comment' ? 'Comentário → DM' : 'Curtida → DM', media_pk: body.media_pk || null, media_label: body.media_label || body.media_url || 'Últimas 5 publicações', keyword: body.keyword || '', message: body.message, active: true, triggered: 0, pend: 0, sent: 0, failed: 0 }; autos.push(a); addLog('info', 'automação', `Automação “${a.name}” criada`); return j(autoView(a)); }
  if (is('PATCH', /^\/ig\/automations\/(\d+)$/)) { const a = autos.find(x => x.id == m[1]); Object.assign(a, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined))); return j(autoView(a)); }
  if (is('DELETE', /^\/ig\/automations\/(\d+)$/)) { autos.splice(autos.findIndex(x => x.id == m[1]), 1); return j({ ok: true }); }
  if (is('GET', /^\/ig\/automations\/(\d+)\/messages$/)) { const a = autos.find(x => x.id == m[1]); const hs = ['ana.l', 'bruno_foto', 'carla.m', 'dudu.santos', 'fe.lima', 'gabi.costa']; return j(hs.slice(0, Math.min(6, a.sent + a.failed)).map((h, k) => ({ id: k, handle: h, status: k === 5 && a.failed ? 'failed' : 'sent', error: k === 5 && a.failed ? 'Ação bloqueada pelo Instagram' : '', sent_at: now - (k + 1) * 17 * 60e3 }))); }
  if (is('GET', /^\/logs$/)) return j(logs.slice(0, +q.get('limit') || 100));
  if (is('GET', /^\/settings$/)) return j(settings);
  if (is('PUT', /^\/settings$/)) { Object.assign(settings, body); return j(settings); }
  if (is('POST', /^\/settings\/test$/)) return j({ version: 'v2.2.3', instances: instances.length });
  if (is('POST', /^\/password$/)) return j({ ok: true });
  if (is('POST', /^\/upload$/)) { const n = decodeURIComponent((headers && (headers['x-filename'] || headers['X-Filename'])) || 'arquivo.jpg'); return j({ url: '/uploads/demo-' + n, type: /\.(mp4|mov)$/i.test(n) ? 'video' : /\.pdf$/i.test(n) ? 'document' : 'image', name: n, mimetype: 'application/octet-stream' }); }
  if (is('POST', /^\/settings\/test-maps$/)) return j({ ok: true });
  if (is('POST', /^\/maps\/search$/)) { const job = { id: nid(), query: body.query, location: body.location, limit_n: body.limit || 0, only_phone: body.only_phone === false ? 0 : 1, status: 'running', found: 0, scanned: 0, requests: 1, max_requests: body.max_requests || 120, note: '', created_at: Date.now(), finished_at: null }; mapsJobs.unshift(job); mapsLeads[job.id] = []; addLog('info', 'maps', `Busca iniciada: “${job.query}” em ${job.location}`); startMapsSim(job); return j(job); }
  if (is('GET', /^\/maps\/jobs$/)) return j(mapsJobs);
  if (is('GET', /^\/maps\/jobs\/(\d+)$/)) { const job = mapsJobs.find(x => x.id == m[1]); return job ? j({ job, leads: mapsLeads[job.id] }) : err('Busca não encontrada', 404); }
  if (is('POST', /^\/maps\/jobs\/(\d+)\/cancel$/)) { const job = mapsJobs.find(x => x.id == m[1]); if (job && job.status === 'running') { job.status = 'cancelled'; job.note = 'interrompida'; } return j({ ok: true }); }
  if (is('DELETE', /^\/maps\/jobs\/(\d+)$/)) { const i = mapsJobs.findIndex(x => x.id == m[1]); if (i >= 0) mapsJobs.splice(i, 1); return j({ ok: true }); }
  if (is('POST', /^\/maps\/jobs\/(\d+)\/import$/)) {
    const job = mapsJobs.find(x => x.id == m[1]); let lid = body.list_id; if (!lid) { lid = nid(); lists.push({ id: lid, name: body.new_list_name || job.query }); }
    const sel = (mapsLeads[job.id] || []).filter(l => (body.ids || []).includes(l.id)); let added = 0;
    sel.forEach(l => { contacts.push({ id: nid(), list_id: lid, name: l.name, phone: l.wa_phone, vars: { endereco: l.address, categoria: job.query, cidade: job.location }, opted_out: 0, valid: null }); l.imported = 1; added++; });
    if (body.validate && added) { addLog('info', 'contatos', `Validando ${added} números no WhatsApp`); setTimeout(() => contacts.forEach(c => { if (c.list_id === lid && c.valid == null) c.valid = /^55\d\d9/.test(c.phone) && R() < .85 ? 1 : 0; }), 2500); }
    return j({ added, duplicates: 0, list_id: lid, validation: body.validate && added ? { started: true, total: added } : null });
  }
  return err('Rota não encontrada: ' + method + ' ' + p, 404);
}
const realFetch = window.fetch.bind(window);
window.fetch = (url, init = {}) => {
  if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, init);
  let body = {}; try { if (typeof init.body === 'string') body = JSON.parse(init.body); } catch {}
  const [status, data] = route((init.method || 'GET').toUpperCase(), url.slice(4), body, init.headers);
  return new Promise(res => setTimeout(() => res(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })), 90 + Math.random() * 120));
};
})();
