/* ZapFlow — painel (JS puro, sem dependências) */
'use strict';
const DEMO = !!window.__ZF_DEMO;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
// tema claro/escuro — cada pessoa escolhe o dela (fica salvo só neste navegador)
const applyTheme = t => { document.documentElement.dataset.theme = t; };
applyTheme(ls.get('zf_theme') === 'light' ? 'light' : 'dark');
// menu lateral fechado/aberto — cada pessoa escolhe a dela (fica salvo só neste navegador)
const applyNav = fechado => { document.documentElement.classList.toggle('navfechado', fechado); };
applyNav(ls.get('zf_nav') === 'fechado');
const applyAcessivel = on => { document.documentElement.classList.toggle('acessivel', on); };
applyAcessivel(ls.get('zf_acessivel') === '1');
const fdt = ts => { if (!ts) return '—'; const d = new Date(ts); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const ftm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const num = n => Number(n || 0).toLocaleString('pt-BR');
const fphone = p => { p = String(p || ''); const m = p.match(/^55(\d{2})(9?\d{4})(\d{4})$/); return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : (p ? '+' + p : '—'); };
const who = (ch, p) => ch === 'instagram' ? '@' + p : ch === 'messenger' ? 'Messenger · ' + String(p || '').slice(-8) : fphone(p);
const canalNome = ch => ch === 'instagram' ? 'Instagram' : ch === 'messenger' ? 'Messenger' : '';
const initials = s => String(s || '?').trim().replace(/^@/, '').split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
// avatar com a foto de perfil do WhatsApp (busca sob demanda e troca as iniciais pela foto quando chega; com cache no navegador pra não repetir a cada render)
const AV_CACHE = new Map(); // "iid|phone" -> url (string) | null (sem foto) | undefined (ainda não buscou)
const avatarDiv = (iid, phone, nome, channel, extraStyle = '', extraClass = '') => {
  const key = iid + '|' + phone; const cached = AV_CACHE.get(key); const cls = ('av ' + extraClass).trim();
  if (channel && channel !== 'whatsapp') return `<div class="${cls}" style="${extraStyle}">${esc(initials(nome || phone))}</div>`;
  if (cached) return `<div class="${cls}" style="padding:0;overflow:hidden;${extraStyle}" data-avkey="${esc(key)}"><img src="${esc(cached)}" alt="" style="width:100%;height:100%;object-fit:cover" data-avimg="${esc(key)}" data-avfb="${esc(initials(nome || phone))}"></div>`;
  return `<div class="${cls}" style="${extraStyle}" data-avkey="${esc(key)}" data-avfallback="${esc(initials(nome || phone))}">${esc(initials(nome || phone))}</div>`;
};
// foto de perfil que não abre (o link do WhatsApp expira depois de uns dias): volta pras
// iniciais. Antes isso era um onerror="..." escrito no HTML — que a política de segurança da
// página (CSP) bloqueia, então ficava o ícone de imagem quebrada no lugar da foto.
document.addEventListener('error', ev => {
  const img = ev.target; if (!img || img.tagName !== 'IMG' || !img.dataset.avimg) return;
  AV_CACHE.set(img.dataset.avimg, null);
  const box = img.parentElement; if (!box) return;
  box.style.padding = ''; box.style.overflow = ''; box.textContent = img.dataset.avfb || '?';
}, true);
async function cuidarAvatares(root = document) {
  const pend = [...root.querySelectorAll('[data-avkey]')].filter(el => !AV_CACHE.has(el.dataset.avkey));
  const vistos = new Set();
  for (const el of pend) {
    const key = el.dataset.avkey; if (vistos.has(key)) continue; vistos.add(key);
    const [iid, phone] = key.split('|');
    api(`/avatar/${iid}/${phone}`).then(({ url }) => {
      AV_CACHE.set(key, url || null);
      if (!url) return;
      $$(`[data-avkey="${CSS.escape(key)}"]`).forEach(e => { e.style.padding = '0'; e.style.overflow = 'hidden'; e.innerHTML = `<img src="${esc(url)}" alt="" style="width:100%;height:100%;object-fit:cover" data-avimg="${esc(key)}" data-avfb="${esc(e.dataset.avfallback || '?')}">`; });
    }).catch(() => AV_CACHE.set(key, null));
  }
}

const ICONS = {
  dash: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  phone: 'M7 2h10a1 1 0 011 1v18a1 1 0 01-1 1H7a1 1 0 01-1-1V3a1 1 0 011-1zM11 18h2',
  users: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  chat: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z',
  ask: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2zM9.6 8.4a2.4 2.4 0 014.7.6c0 1.6-2.3 2-2.3 3.4M12 14.6v.01',
  file: 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M8 13h8M8 17h8',
  log: 'M4 6h16M4 12h16M4 18h10',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  insta: 'M7 2h10a5 5 0 015 5v10a5 5 0 01-5 5H7a5 5 0 01-5-5V7a5 5 0 015-5zM12 16a4 4 0 100-8 4 4 0 000 8zM17.5 6.5v.01',
  plus: 'M12 5v14M5 12h14', qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v.01M14 20h3M20 17v4',
  trash: 'M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6',
  play: 'M6 4l14 8-14 8z', pause: 'M7 4h3v16H7zM14 4h3v16h-3z', refresh: 'M21 12a9 9 0 11-3-6.7M21 4v5h-5',
  logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9', check: 'M5 12l5 5L20 7', x: 'M6 6l12 12M18 6L6 18',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3', upload: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12',
  menu: 'M3 6h18M3 12h18M3 18h18', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', copy: 'M9 9h11v11H9zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z', download: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  team: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  headset: 'M3 14v-2a9 9 0 0118 0v2M3 14a2 2 0 012-2h1v6H5a2 2 0 01-2-2zM21 14a2 2 0 00-2-2h-1v6h1a2 2 0 002-2zM18 18a4 4 0 01-4 3h-2',
  bot: 'M12 8V4M8 4h8M5 8h14a1 1 0 011 1v9a2 2 0 01-2 2H6a2 2 0 01-2-2V9a1 1 0 011-1zM9 13v1M15 13v1M2 12v3M22 12v3',
  back: 'M19 12H5M12 19l-7-7 7-7', edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z', stop: 'M6 6h12v12H6z', shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  cloud: 'M18 10h-1.26A8 8 0 109 20h9a5 5 0 000-10z',
  cpu: 'M4 4h16v16H4zM9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3',
  image: 'M3 5h18v14H3zM8.5 10.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 16l-5.5-5.5L6 19',
  mic: 'M12 15a3 3 0 003-3V6a3 3 0 00-6 0v6a3 3 0 003 3zM19 11a7 7 0 01-14 0M12 18v3M8 21h8',
  sun: 'M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1111.2 3 7 7 0 0021 12.8z',
  info: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-5M12 8h.01', more: 'M5 12h.01M12 12h.01M19 12h.01',
  clip: 'M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66L9.64 17.07a2 2 0 01-2.83-2.83l8.49-8.49',
  eye: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7zM12 15a3 3 0 100-6 3 3 0 000 6z'
};
const ic = (n, c = '') => `<svg class="ico ${c}" viewBox="0 0 24 24"><path d="${ICONS[n] || ''}"/></svg>`;

/* ---------------- api ---------------- */
let TOKEN = DEMO ? 'demo' : ls.get('zf_token');
async function api(path, opt = {}) {
  const r = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) },
    body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/login')) { doLogout(true); throw new Error('Sessão expirada. Entre novamente.'); }
  if (!r.ok) throw new Error(data.error || ('Erro ' + r.status));
  return data;
}
const POST = (p, b = {}) => api(p, { method: 'POST', body: b });
const PUT = (p, b = {}) => api(p, { method: 'PUT', body: b });
const PATCH = (p, b = {}) => api(p, { method: 'PATCH', body: b });
const DEL = p => api(p, { method: 'DELETE' });

function toast(msg, bad) {
  const el = document.createElement('div'); el.className = 'toast' + (bad ? ' bad' : ''); el.textContent = msg;
  $('#toasts').append(el); setTimeout(() => el.remove(), bad ? 6000 : 3500);
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message || String(e), true); } };
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copiado'); } catch { toast('Não foi possível copiar. Selecione e copie manualmente.', true); } }

/* ---------------- modal ---------------- */
let MODAL = null, ON_CLOSE = null;
function openModal(title, body, foot = '', wide = false, onClose = null) {
  closeModal(true);
  const el = document.createElement('div'); el.className = 'mback';
  el.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="mh"><h2>${title}</h2><span class="right"></span><button class="btn icon ghost sm" data-act="close" aria-label="Fechar">${ic('x')}</button></div><div class="mb">${body}</div>${foot ? `<div class="mf">${foot}</div>` : ''}</div>`;
  el.addEventListener('mousedown', e => { if (e.target === el) closeModal(); });
  $('#modal-root').append(el); MODAL = el; ON_CLOSE = onClose; return el.firstElementChild;
}
function closeModal(silent) { if (MODAL) { MODAL.remove(); MODAL = null; const f = ON_CLOSE; ON_CLOSE = null; if (f && !silent) f(); } }
function confirmBox(title, text, ok = 'Confirmar', danger = true) {
  return new Promise(res => {
    const m = openModal(esc(title), `<p style="margin:0" class="mut">${text}</p>`, `<button class="btn ghost" data-k="0">Cancelar</button><button class="btn ${danger ? 'dng' : 'pri'}" data-k="1">${esc(ok)}</button>`, false, () => res(false));
    $$('[data-k]', m).forEach(b => b.onclick = () => { ON_CLOSE = null; closeModal(true); res(b.dataset.k === '1'); });
  });
}

/* ---------------- state / router ---------------- */
const S = { page: 'dashboard', unread: 0, user: null, listId: null, contactPage: 1, contactQ: '', campId: null, msgFilter: '', msgPage: 1, conv: null, settings: null, tab: {}, slaAlertados: new Set(), slaPrimeira: true };
// mensagens ANTIGAS carregadas rolando pra cima (além da janela das 400 mais recentes que o
// servidor já manda) — por conversa, sobrevive a cada atualização de 15 em 15s da tela
// (senão o /conversations normal, que só traz as recentes, ia "esquecer" o que foi carregado).
const atOlder = new Map(); // "iid|phone" -> { msgs:[...asc], fim:bool, loading:bool }
/* A navegação é um MAPA do negócio, não uma lista. Cada grupo responde a uma pergunta
   e as abas separam o que é do mesmo assunto (WhatsApp tem números E saúde do chip;
   Instagram tem contas E automações). */
const NAV_GROUPS = [
  { id: 'geral', sec: 'Visão geral', items: [
    ['dashboard', 'Painel', 'dash'], ['resultados', 'Resultados', 'chart'], ['logs', 'Atividade', 'log'] ] },
  { id: 'canais', sec: 'Canais', canal: true, items: [
    ['instances', 'WhatsApp', 'phone'], ['instagram', 'Instagram', 'insta'], ['messenger', 'Messenger', 'chat'] ] },
  { id: 'disparo', sec: 'Disparo', items: [
    ['campaigns', 'Campanhas', 'send'], ['contacts', 'Contatos', 'users'], ['templates', 'Modelos', 'file'],
    ['quick', 'Envio rápido', 'bolt'], ['maps', 'Buscar empresas', 'pin'] ] },
  { id: 'atendimento', sec: 'Atendimento', items: [
    ['atendimento', 'Atendimento', 'headset'], ['inbox', 'Conversas', 'chat'], ['ia', 'Atendente IA', 'bot'] ] },
  { id: 'sistema', sec: 'Sistema', items: [
    ['equipe', 'Equipe', 'team'], ['install', 'Instalação', 'download'], ['settings', 'Configurações', 'gear'], ['conta', 'Minha conta', 'user'] ] },
];
/* abas dentro da página */
const TABS = {
  instances: [['numeros', 'Números'], ['saude', 'Saúde dos chips']],
  instagram: [['contas', 'Contas'], ['automacoes', 'Automações']],
  messenger: [['contas', 'Contas'], ['conversas', 'Conversas'], ['auto', 'Mensagem automática']],
};
const TEAM_PAGES = ['atendimento', 'inbox', 'conta'];
const canSee = k => S.role === 'admin' ? k !== 'conta' : TEAM_PAGES.includes(k);
const TITLES = { resultados: ['Resultados', 'Do primeiro contato ao contrato'], saude: ['Saúde dos chips', 'Risco de bloqueio, aquecimento e limites de cada número'], equipe: ['Equipe', 'Logins dos atendentes e administradores'], conta: ['Minha conta', 'Foto de perfil e tutorial'], dashboard: ['Painel', 'Visão geral dos seus disparos'], instances: ['WhatsApp', 'Celulares conectados à Evolution API'], instagram: ['Instagram', 'Contas, automações de comentário e curtida'], messenger: ['Messenger', 'Contas e mensagem automática de quem escreve pela página'], campaigns: ['Campanhas', 'Disparos em massa com rodízio de números'], contacts: ['Contatos', 'Listas, importação e validação'], maps: ['Buscar empresas', 'Pegue telefones de empresas pelo Google Maps'], atendimento: ['Atendimento', 'Fila, conversas em andamento e finalizadas'], inbox: ['Conversas', 'Respostas recebidas pelos seus números'], ia: ['Atendente IA', 'Responde clientes, mostra imóveis do CRM e marca visitas'], templates: ['Modelos', 'Mensagens prontas para reutilizar'], quick: ['Envio rápido', 'Mande uma mensagem avulsa agora'], install: ['Instalação', 'Baixe tudo que precisa para rodar o ZapFlow'], logs: ['Atividade', 'Registro em tempo real do sistema'], settings: ['Configurações', 'Evolution API, padrões e segurança'] };

const HASH_OF = { settings: 'configuracoes' }, PAGE_OF = { configuracoes: 'settings' };
function go(page, params = {}) {
  // sair do Atendimento pelo menu lateral (não só trocando de conversa, que já tratava isso em
  // at-open/at-voltar) deixava a gravação de áudio rodando escondida — o microfone continuava
  // ligado em segundo plano mesmo depois de navegar pra outra tela (bug corrigido em dez/2026)
  if (S.atRec && page !== S.page) atMicParar(true);
  if (!canSee(page)) page = S.role === 'admin' ? 'dashboard' : 'atendimento';
  Object.assign(S, params); S.page = page;
  try { history.replaceState(null, '', '#' + (HASH_OF[page] || page)); } catch {}  // #settings é reservado pelo claude.ai
  $('#side')?.classList.remove('open'); $('#scrim')?.classList.remove('open');
  render(); marcarPresenca();
  atIaMontar();   // a janela "Perguntar à IA" só existe no Atendimento (esconde na hora ao trocar de tela)
}
// avisa "ainda estou aqui, nessa tela" — pra um admin ver ao vivo quem está online e onde.
// de propósito não avisa nada com a aba em segundo plano (document.hidden): depois de um
// tempo sem avisar, a pessoa aparece como ausente sozinha, sem precisar de lógica extra.
function marcarPresenca() { if (TOKEN && !document.hidden) POST('/presenca', { pagina: S.page }).catch(() => {}); }
let RENDER_SEQ = 0;
async function render(soft, auto) {
  const content = $('#content'); if (!content) return;
  if (auto && typing(content) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;   // não atrapalha quem está digitando
  const seq = ++RENDER_SEQ;
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.page === S.page));
  const t = TITLES[S.page] || ['', '']; $('#ptitle').textContent = t[0]; $('#psub').textContent = t[1];
  pintarAbas();
  try {
    const html = await PAGES[S.page](soft);
    if (seq !== RENDER_SEQ) return;
    if (html != null) content.innerHTML = html;
    AFTER[S.page]?.(soft);
    if (!soft) atIaMontar();   // a janela "Perguntar à IA" acompanha a tela/conversa aberta
  } catch (e) { if (seq === RENDER_SEQ) content.innerHTML = `<div class="empty"><b>Não foi possível carregar</b>${esc(e.message)}</div>`; }
  refreshUnread();
}
// abas da página atual (WhatsApp: números/saúde · Instagram: contas/automações)
function pintarAbas() {
  const el = $('#ptabs'); if (!el) return;
  const tabs = TABS[S.page];
  if (!tabs) { el.hidden = true; el.innerHTML = ''; return; }
  const cur = S.tab[S.page] = tabs.some(([k]) => k === S.tab[S.page]) ? S.tab[S.page] : tabs[0][0];
  el.hidden = false;
  el.innerHTML = tabs.map(([k, l]) => `<button class="${cur === k ? 'on' : ''}" data-act="tab" data-id="${k}" data-page="${S.page}">${l}</button>`).join('');
}
// refreshUnread() é chamada de vários lugares, às vezes em sequência rápida (troca de aba,
// evento SSE, polling de 15s) — sem nenhuma proteção contra ordem de chegada, uma chamada mais
// velha que demorasse mais pra responder (rede lenta nesse instante) podia voltar DEPOIS de
// uma chamada mais nova já ter atualizado o badge/alerta de SLA, sobrescrevendo com dado
// desatualizado (ex.: voltava a mostrar "sem mensagem não lida" por um tempo mesmo já tendo
// chegado mensagem nova). Agora cada chamada carimba um número de sequência e só aplica o
// resultado se ainda for a chamada mais recente em andamento (bug corrigido em dez/2026).
let _ruSeq = 0;
async function refreshUnread() {
  const seq = ++_ruSeq;
  api('/atendimento/contagem').then(c => { if (seq !== _ruSeq) return; atBadge(c); checarSla(c); }).catch(() => {});
  checarDisco();
  pintarMotor();
  try { const c = await api('/conversations'); if (seq !== _ruSeq) return; S.unread = c.reduce((a, x) => a + (x.unread || 0), 0); const el = $('#nav [data-page="inbox"] .cnt'); if (el) { el.textContent = S.unread; el.hidden = !S.unread; } } catch {}
}

// Espaço em disco: o Docker usa o mesmo disco do Windows. Quando enche, os containers caem
// e o WhatsApp desconecta sozinho — por isso o aviso fica na tela, não só no log.
async function checarDisco() {
  const el = $('#disco-warn'); if (!el) return;
  try {
    const d = await api('/sistema/disco');
    if (!d || d.erro) return;
    const gb = v => String(v).replace('.', ',');
    if (d.critico) {
      el.className = 'disco-warn'; el.hidden = false;
      el.innerHTML = `${ic('bolt', 'sm')}<span>Espaço em disco crítico: <b>${gb(d.livre_gb)} GB livres</b> de ${gb(d.total_gb)} GB (${d.pct}% usado). O Docker está neste mesmo disco — se encher, o WhatsApp desconecta sozinho. Libere espaço ou mova o Docker para outro disco.</span>`;
    } else if (d.aviso) {
      el.className = 'disco-warn aviso'; el.hidden = false;
      el.innerHTML = `${ic('bolt', 'sm')}<span>Espaço em disco baixo: <b>${gb(d.livre_gb)} GB livres</b> de ${gb(d.total_gb)} GB (${d.pct}% usado).</span>`;
    } else { el.hidden = true; el.innerHTML = ''; }
  } catch {}
}

// ---------------- motor da IA: quem está respondendo agora ----------------
// A IA tenta a nuvem primeiro e, se ela falhar, cai para o Ollama deste computador.
// O painel mostra quem respondeu DE FATO na última conversa — não só o que está configurado.
function motorHTML(m) {
  if (!m) return `<span class="hint">—</span>`;
  const quando = m.quando ? fdt(m.quando) : 'nenhuma resposta ainda';
  const ms = m.ms ? ` · ${(m.ms / 1000).toFixed(1).replace('.', ',')} s` : '';
  const cadeado = m.travado_na_nuvem ? ` 🔒` : '';
  if (m.ativo === 'nuvem') {
    return `<span class="pill ok">Nuvem${cadeado}</span> <span class="hint">${esc(m.modelo || '')} · última resposta ${quando}${ms}${m.travado_na_nuvem ? ' — só a nuvem (não cai para o local)' : ''}</span>`;
  }
  if (m.ativo === 'local') {
    return `<span class="pill ${m.em_fallback ? 'err' : 'ok'}">${m.em_fallback ? 'Local (fallback)' : 'Local'}</span> <span class="hint">${esc(m.modelo || '')} · última resposta ${quando}${ms}${m.em_fallback ? ' — a nuvem falhou' : ''}</span>`;
  }
  if (m.travado_na_nuvem) {
    return `<span class="pill off">Só a nuvem</span> <span class="hint">preferência: nuvem${(() => {
      const t = m.teste_nuvem; let x = '';
      if (t) x += (t.ok ? 'nuvem testada e ok' : `nuvem com falha: ${t.erro}`) + ` (${fdt(t.quando)})`;
      return x ? ' · ' + esc(x) : '';
    })()}</span>`;
  }
  return `<span class="pill off">Sem resposta ainda</span> <span class="hint">preferência: ${m.configurado === 'nuvem' ? 'nuvem' : 'este computador'}${(() => {
    const t = m.teste_nuvem, tl = m.teste_local; let x = '';
    if (t) x += (t.ok ? 'nuvem testada e ok' : `nuvem com falha: ${t.erro}`) + ` (${fdt(t.quando)})`;
    if (tl) x += (x ? ' · ' : '') + (tl.ok ? 'IA local ok' : `IA local com falha: ${tl.erro}`) + ` (${fdt(tl.quando)})`;
    return x ? ' · ' + esc(x) : '';
  })()}</span>`;
}
async function pintarMotor() {
  const el = $('#motor-badge'); if (!el) return;
  try {
    const m = await api('/ia/motor');
    if (m && m.ativo) {
      el.innerHTML = `<span class="pill ${m.em_fallback ? 'err' : 'ok'}" title="${esc(m.modelo || '')}">${m.ativo === 'nuvem' ? 'Nuvem' : (m.em_fallback ? 'Local (fallback)' : 'Local')}</span>`;
    } else {
      el.innerHTML = `<span class="pill off">IA sem resposta</span>`;
    }
    const k = $('#ia-motor'); if (k) k.innerHTML = motorHTML(m);
    const k2 = $('#ia-motor-cfg'); if (k2) k2.innerHTML = motorHTML(m);
  } catch {}
}

/* ---------------- shell ---------------- */
// o menu lateral: grupos com nome, e dentro de cada grupo o que faz parte dele
function menuLateral() {
  return NAV_GROUPS.map(g => {
    const itens = g.items.filter(([k]) => canSee(k));
    if (!itens.length) return '';
    return `<div class="grp ${g.canal ? 'canais' : ''}">${S.role === 'admin' ? `<div class="sec">${g.sec}</div>` : ''}`
      + itens.map(([k, l, i]) => `<a data-page="${k}" data-act="nav" tabindex="0" role="link" title="${esc(l)}">${ic(i)}<span>${l}</span>${k === 'inbox' || k === 'atendimento' ? '<span class="cnt" hidden></span>' : ''}</a>`).join('')
      + `</div>`;
  }).join('');
}
function shell() {
  $('#root').innerHTML = `
  ${DEMO ? `<div class="demo-bar"><span>● MODO DEMONSTRAÇÃO</span><span class="mut">Dados fictícios e QR de exemplo. A versão instalada conecta de verdade na Evolution API.</span></div>` : ''}
  <div class="app" style="${DEMO ? 'height:calc(100% - 33px)' : ''}">
    <aside class="side" id="side">
      <div class="brand"><i>${ic('bolt')}</i><div>ZapFlow<small>Disparos</small></div><button class="btn icon ghost sm navclose" data-act="nav-toggle" title="${document.documentElement.classList.contains('navfechado') ? 'Abrir menu' : 'Fechar menu'}">${ic('back')}</button></div>
      <div class="motor-badge" id="motor-badge" title="Qual IA está respondendo agora"></div>
      <button class="navsearch" data-act="cmdk">${ic('search', 'sm')}<span>Ir para…</span><span class="kbd">Ctrl K</span></button>
      <nav class="nav" id="nav">${menuLateral()}</nav>
      <div class="me"><div class="av" style="width:34px;height:34px;border-radius:10px;font-size:13px${S.avatar_url ? ';padding:0;overflow:hidden' : ''}">${S.avatar_url ? `<img src="${esc(S.avatar_url)}" alt="" style="width:100%;height:100%;object-fit:cover">` : esc(initials(S.user || 'A'))}</div><div class="grow" style="min-width:0"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(S.nome || S.user || 'admin')}</div><div class="hint">${S.role === 'admin' ? 'Administrador' : 'Atendente'}</div></div><button class="btn icon ghost sm" data-act="theme-toggle" title="${document.documentElement.dataset.theme === 'light' ? 'Mudar para escuro' : 'Mudar para claro'}">${ic(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun')}</button><button class="btn icon ghost sm${document.documentElement.classList.contains('acessivel') ? ' on' : ''}" data-act="acessivel-toggle" title="Alto contraste e fonte maior">${ic('eye')}</button><button class="btn icon ghost sm" data-act="logout" title="Sair">${ic('logout')}</button></div>
    </aside>
    <div class="scrim" id="scrim" data-act="menu"></div>
    <main class="main">
      <div id="disco-warn" class="disco-warn" hidden></div>
      <header class="top">
        <div class="trow"><button class="btn icon ghost burger" data-act="menu" aria-label="Menu">${ic('menu')}</button><div class="grow"><h1 id="ptitle"></h1><div class="sub" id="psub"></div></div><span id="topact" class="row"></span></div>
        <div class="tabs" id="ptabs" hidden></div>
      </header>
      <div class="content" id="content"></div>
    </main>
  </div>`;
}

// avatar colorido (estilo Netflix) quando a pessoa ainda não tem foto — cor fixa por nome
const AV_CORES = ['#e8590c', '#2f9e44', '#1971c2', '#c2255c', '#9c36b5', '#0c8599', '#e67700', '#5c940d'];
const avatarCor = s => AV_CORES[[...String(s || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AV_CORES.length];
const avatarHtml = (nome, url, extra = '') => url
  ? `<span class="lp-av ${extra}"><img src="${esc(url)}" alt=""></span>`
  : `<span class="lp-av ${extra}" style="background:${avatarCor(nome)}">${esc(initials(nome))}</span>`;

async function loginView() {
  $('#root').innerHTML = `<div class="login"><div class="box" style="text-align:center"><div class="brand" style="justify-content:center">${ic('bolt')}<div>ZapFlow</div></div></div></div>`;
  let perfis = []; try { perfis = await api('/perfis'); } catch {}
  (Array.isArray(perfis) && perfis.length) ? perfilPicker(perfis) : loginForm();
}
// "Quem está atendendo?" — igual à telinha de perfis do Netflix: clica no seu, ele dá uma
// animaçãozinha de selecionado e cai direto na senha (sem precisar digitar o usuário).
function perfilPicker(perfis) {
  $('#root').innerHTML = `<div class="login lp">
    <div class="lp-wrap">
      <div class="brand"><i>${ic('bolt')}</i><div>ZapFlow</div></div>
      <h2>Quem está atendendo?</h2>
      <div class="lp-grid">
        ${perfis.map(p => `<button type="button" class="lp-card" data-u="${esc(p.username)}">
            ${avatarHtml(p.nome || p.username, p.avatar_url)}
            <span class="lp-nome">${esc(p.nome || p.username)}</span>
          </button>`).join('')}
        <button type="button" class="lp-card" data-act="lp-outro">
          <span class="lp-av lp-av-outro">${ic('user')}</span>
          <span class="lp-nome">Outro usuário</span>
        </button>
      </div>
    </div>
  </div>`;
  $$('.lp-card[data-u]').forEach(b => b.onclick = () => {
    if (b.classList.contains('sel')) return;
    $$('.lp-card', b.parentElement).forEach(x => x.classList.toggle('fade', x !== b));
    b.classList.add('sel');
    const p = perfis.find(x => x.username === b.dataset.u);
    setTimeout(() => loginForm(p), 420);
  });
  $('[data-act="lp-outro"]').onclick = () => loginForm();
}
function loginForm(perfil) {
  $('#root').innerHTML = `<div class="login"><form class="box" id="lf">
    ${perfil ? `<button type="button" class="lp-back" data-act="lp-voltar" title="Trocar de perfil">${ic('back', 'sm')}</button>` : ''}
    <div class="brand"><i>${ic('bolt')}</i><div>ZapFlow</div></div>
    ${perfil
      ? `<div class="lp-chosen">${avatarHtml(perfil.nome || perfil.username, perfil.avatar_url, 'lp-av-md')}<b>${esc(perfil.nome || perfil.username)}</b></div>`
      : `<p>Entre para gerenciar seus números e disparos.</p><div class="field"><label for="lu">Usuário</label><input class="in" id="lu" autocomplete="username" required></div>`}
    <div class="field"><label for="lp">Senha</label><input class="in" id="lp" type="password" autocomplete="current-password" required></div>
    <div class="bad" id="lerr" style="min-height:18px"></div>
    <button class="btn pri" style="justify-content:center;padding:11px">Entrar</button>
  </form></div>`;
  (perfil ? $('#lp') : $('#lu'))?.focus();
  $('[data-act="lp-voltar"]')?.addEventListener('click', () => loginView());
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const username = perfil ? perfil.username : $('#lu').value.trim();
    try { const r = await POST('/login', { username, password: $('#lp').value }); TOKEN = r.token; ls.set('zf_token', TOKEN); S.user = r.user; S.role = r.role; S.nome = r.nome; S.avatar_url = r.avatar_url || ''; start(); }
    catch (er) { $('#lerr').textContent = er.message; }
  };
}
function doLogout(expired) { TOKEN = null; ls.set('zf_token', null); closeModal(true); sse?.close(); if (expired) toast('Sessão expirada', true); loginView(); }

/* ---------------- realtime ---------------- */
let sse = null, bumpT = null, sseOk = false;
function connectEvents() {
  if (DEMO) { window.__zfBus = ev => bump(ev); return; }
  try { sse?.close(); sse = new EventSource('/api/events?token=' + encodeURIComponent(TOKEN)); sse.onopen = () => { sseOk = true; }; sse.onerror = () => { sseOk = false; }; sse.onmessage = e => { try { const ev = JSON.parse(e.data); if (ev?.type === 'digitando') mostrarDigitando(ev); else bump(ev); } catch {} }; } catch {}
}
// "fulana está digitando…": só mexe na tela se for a conversa que já está aberta (Atendimento ou
// Conversas); some sozinho depois de alguns segundos (a Evolution avisa quando para, mas isso é
// uma rede de segurança caso esse aviso não chegue).
const DIGITANDO_T = {};
function mostrarDigitando(ev) {
  const key = ev.instance_id + '|' + ev.phone; const txt = ev.tipo === 'audio' ? 'gravando áudio…' : 'digitando…';
  for (const [sel, chave] of [['#atthread .hd', S.atSel], ['#cthread .hd', S.conv]]) {
    if (chave !== key) continue;
    const hd = $(sel); if (!hd) continue;
    let b = hd.querySelector('.digitando'); if (!b) { b = document.createElement('span'); b.className = 'digitando hint'; hd.querySelector('.athd-l2, .hint.mono')?.insertAdjacentElement('afterend', b) || hd.appendChild(b); }
    b.textContent = txt; b.hidden = false;
    clearTimeout(DIGITANDO_T[key]); DIGITANDO_T[key] = setTimeout(() => { b.hidden = true; }, 6000);
  }
}
function bump(ev) {
  clearTimeout(bumpT);
  bumpT = setTimeout(() => {
    const t = ev?.type;
    if (S.page === 'atendimento' && ['inbox', 'ia', 'atendimento'].includes(t)) { atRefresh(); if (S.atSel && !MODAL) atLoad(false); if (t !== 'inbox') return; }
    if (t === 'atendimento') { refreshUnread(); return; }
    if (t === 'inbox') { refreshUnread(); if (S.page === 'inbox') inboxRefresh(); if (S.page === 'ia' && S.iaTab !== 'teste' && !MODAL) render(true, 'auto'); return; }
    if (t === 'ia') { pintarMotor(); if (S.page === 'ia' && S.iaTab !== 'teste' && S.iaTab !== 'cfg' && S.iaTab !== 'cerebro' && !MODAL) render(true, 'auto'); if (S.page === 'ia' && S.iaTab === 'cerebro') cerebroCard().catch(() => {}); if (S.page === 'inbox' && S.conv) loadThread(false); return; }
    const live = { saude: 1, dashboard: 1, instances: 1, instagram: 1, campaigns: 1, logs: 1, maps: 1 };
    if (live[S.page] && !MODAL) render(true, 'auto');
  }, 500);
}

/* ---------------- helpers shared ---------------- */
const STATUS_C = { draft: ['Rascunho', 'off'], scheduled: ['Agendada', 'wait'], running: ['Em andamento', 'ok run'], paused: ['Pausada', 'wait'], done: ['Concluída', 'ok'], cancelled: ['Cancelada', 'err'] };
const cpill = s => { const [l, c] = STATUS_C[s] || [s, 'off']; return `<span class="pill ${c}">${l}</span>`; };
const ISTATE = { open: ['Conectado', 'ok'], connecting: ['Aguardando QR', 'wait'], close: ['Desconectado', 'off'] };
const ipill = s => { const [l, c] = ISTATE[s] || ISTATE.close; return `<span class="pill ${c}">${l}</span>`; };
const pct = (a, b) => b ? Math.min(100, Math.round(a * 100 / b)) : 0;
function previewText(t, ctx = {}) {
  const c = { nome: 'Mariana Costa', primeiro_nome: 'Mariana', telefone: '5511987654321', saudacao: 'Boa tarde', usuario: 'maria_s', comentario: 'eu quero!', ...ctx };
  let s = String(t || '').split(/\n-{3,}\n/)[0];
  s = s.replace(/\{\{\s*(\w+)\s*(?::([^}]*))?\}\}/g, (_, k, d) => (c[k.toLowerCase()] ?? d ?? '[' + k + ']'));
  for (let i = 0; i < 20 && /\{[^{}|]*\|[^{}]*\}/.test(s); i++) s = s.replace(/\{([^{}|]*\|[^{}]*)\}/, (_, o) => o.split('|')[0]);
  return s;
}
const fmtWA = t => esc(t).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>');
/* A foto que o cliente mandou (a casa do anúncio) aparece na conversa: o arquivo fica
   no disco do servidor e o painel só precisa do id. */
const mediaUrl = id => `/api/media/${id}?token=${encodeURIComponent(TOKEN || '')}`;
// anexo enviado por nós (atendente/IA): URL externa (ex.: foto do CRM) passa direto; arquivo nosso (/uploads/)
// pede login, então vai com o token na querystring (é o que <img>/<audio>/<a> conseguem mandar).
const upUrl = u => (!u || !u.startsWith('/uploads/')) ? u : `${u}?token=${encodeURIComponent(TOKEN || '')}`;
// tiquinhos de confirmação (estilo WhatsApp): só para mensagem NOSSA e só no canal WhatsApp —
// Instagram/Messenger/simulador não têm essa confirmação (a Evolution não manda pra eles).
const ackTicks = (m, canal) => {
  if (m.dir !== 'out' || (canal && canal !== 'whatsapp')) return '';
  const lida = m.ack === 'read', dupla = lida || m.ack === 'delivered';
  return `<span class="ack${dupla ? ' dup' : ''}${lida ? ' read' : ''}" title="${lida ? 'Lida' : dupla ? 'Entregue' : 'Enviada'}">${ic('check', 'sm')}${dupla ? ic('check', 'sm') : ''}</span>`;
};
const msgBody = m => {
  // anexo ENVIADO (atendente ou IA): foto, áudio ou arquivo. Preferimos sempre a cópia local
  // (media_id, servida por /api/media/:id) quando existe — é a que o ZapFlow guarda e controla;
  // media_url (link externo, ex.: foto de imóvel do CRM) só é usada quando não há cópia local
  // (fotos enviadas antes de dez/2026, ou os poucos casos em que o download da cópia falhou) —
  // e nesse caso ela pode estar quebrada se o link externo já não existir mais.
  if (m.media_url || (m.dir === 'out' && m.media_id)) {
    const cap = String(m.text || ''), rodape = cap ? `<div>${fmtWA(cap)}</div>` : '';
    const src = m.media_id ? mediaUrl(m.media_id) : upUrl(m.media_url);
    if (m.media_tipo === 'image') return `<img class="fotoMsg" src="${esc(src)}" alt="Foto enviada" loading="lazy">` + rodape;
    if (m.media_tipo === 'audio') return `<audio controls preload="none" src="${esc(src)}" style="max-width:260px;display:block"></audio>` + rodape;
    if (m.media_tipo === 'video') return `<video controls src="${esc(src)}" style="max-width:100%;border-radius:10px;display:block"></video>` + rodape;
    return `<a class="anexoChip" href="${esc(src)}" target="_blank" rel="noopener">${ic('file', 'sm')}${esc(m.media_nome || 'arquivo')}</a>` + rodape;
  }
  if (!m.media_id) return fmtWA(m.text);
  if (m.media_tipo === 'audio') return audioRecebido(m);
  const t = String(m.text || '');
  const img = `<img class="fotoMsg" src="${mediaUrl(m.media_id)}" alt="Foto recebida" loading="lazy">`;
  return img + (/^\s*\[(imagem|vídeo|video)\]/i.test(t) ? '' : `<div>${fmtWA(t)}</div>`);
};
// Áudio que o cliente mandou: toca tranquilo; a transcrição só aparece se a atendente clicar
// no botão (ou já aparece pronta se o Whisper automático tiver transcrito antes).
function audioRecebido(m) {
  const jaTem = /^🎤\s*/.test(m.text || '');
  const texto = jaTem ? fmtWA(m.text.replace(/^🎤\s*/, '')) : '';
  return `<audio controls preload="none" src="${mediaUrl(m.media_id)}" style="max-width:260px;display:block"></audio>
    <div class="audtrans">
      <button type="button" class="btn sm ghost audbtn" data-act="audio-transcrever" data-media="${m.media_id}"${jaTem ? ' hidden' : ''}>Transcrever áudio</button>
      <div class="audtxt"${jaTem ? '' : ' hidden'}>${texto}</div>
    </div>`;
}

const PAGES = {}, AFTER = {}, ACT = {};

/* ================= DASHBOARD ================= */
PAGES.dashboard = async () => {
  const [st, ins, cps, logs, fila, saude] = await Promise.all([api('/stats'), api('/instances'), api('/campaigns'), api('/logs?limit=14'), api('/atendimento/contagem'), api('/saude')]);
  const run = cps.filter(c => c.status === 'running');
  const chips = saude.chips.filter(c => c.nivel === 'risco' || c.nivel === 'atencao').sort((a, b) => a.score - b.score).slice(0, 5);
  return `
  <div class="kpis">
    <div class="kpi hero"><span class="l">Enviadas hoje</span><span class="v mono">${num(st.sentToday)}</span><span class="s">limite somado: ${num(st.dailyCapacity)} / dia</span></div>
    <div class="kpi"><span class="l">Números online</span><span class="v mono">${st.instances.open}<span class="dim" style="font-size:20px"> / ${st.instances.total}</span></span><span class="s">${st.instances.total - st.instances.open ? (st.instances.total - st.instances.open) + ' precisam de atenção' : 'tudo conectado'}</span></div>
    <div class="kpi"><span class="l">Campanhas ativas</span><span class="v mono">${st.campaigns.running}</span><span class="s">${st.campaigns.total} no total</span></div>
    <div class="kpi"><span class="l">Taxa de leitura</span><span class="v mono">${st.readRate}%</span><span class="s">entrega ${st.deliveredRate}% · ${num(st.contacts)} contatos</span></div>
    <div class="kpi" style="cursor:pointer" data-act="goto" data-id="atendimento"><span class="l">Clientes esperando</span><span class="v mono${fila.alertas?.length ? ' bad' : ''}">${num(fila.aguardando)}</span><span class="s">${fila.alertas?.length ? fila.alertas.length + ' há mais de ' + fila.sla_alerta_min + 'min' : 'dentro do esperado'}</span></div>
    <div class="kpi" style="cursor:pointer" data-act="goto-saude"><span class="l">Chips em risco</span><span class="v mono${chips.length ? ' warn' : ''}">${chips.length}</span><span class="s">${chips.length ? chips.map(c => esc(c.label)).join(', ') : 'nenhum em risco agora'}</span></div>
  </div>
  <div class="dash">
    <div class="stack">
      <div class="card"><h3>Envios nos últimos 7 dias <span class="right legend"><span><i style="background:var(--silver)"></i>Enviadas</span><span><i style="background:var(--bad)"></i>Falhas</span></span></h3>${chart(st.sent7)}</div>
      <div class="card"><h3>Campanhas em andamento</h3>
        ${run.length ? run.map(c => `<div style="padding:10px 0;border-top:1px solid var(--line)" class="stack" ><div class="row nw"><b class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</b>${cpill(c.status)}<button class="btn sm" data-act="camp-open" data-id="${c.id}">Abrir</button></div><div class="bar"><i style="width:${pct(c.sent + c.failed, c.total)}%"></i></div><div class="hint mono">${num(c.sent)} enviadas · ${num(c.failed)} falhas · ${num(c.total - c.sent - c.failed)} na fila</div></div>`).join('') : `<div class="empty" style="padding:22px"><b>Nenhum disparo rodando</b>Crie uma campanha para começar.</div>`}
      </div>
    </div>
    <div class="stack">
      <div class="card"><h3>Seus números</h3>
        ${ins.length ? ins.map(i => `<div class="row nw" style="padding:9px 0;border-top:1px solid var(--line)"><div class="av ${i.status === 'open' ? '' : 'off'}" style="width:34px;height:34px;font-size:13px">${esc(initials(i.label))}</div><div class="grow"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</div><div class="bar ${i.sent_today / i.daily_limit > .85 ? 'warn' : ''}" style="margin-top:5px"><i style="width:${pct(i.sent_today, i.daily_limit)}%"></i></div></div><div style="text-align:right">${ipill(i.status)}<div class="hint mono">${i.sent_today}/${i.daily_limit}</div></div></div>`).join('') : `<div class="empty" style="padding:22px"><b>Nenhum número conectado</b><button class="btn pri" style="margin-top:10px" data-act="goto" data-id="instances">Conectar agora</button></div>`}
      </div>
      <div class="card"><h3>Atividade recente</h3><div class="feed">${logs.map(l => `<div class="it"><span class="t">${ftm(l.ts)}</span><span class="${l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}">${esc(l.msg)}</span></div>`).join('') || '<span class="mut">Sem atividade ainda.</span>'}</div></div>
    </div>
  </div>`;
};
function chart(d) {
  const W = 640, H = 230, L = 38, B = 28, T = 16, R = 8;
  const tot = d.map(x => x.sent + x.failed), mx = Math.max(10, ...tot);
  const step = Math.pow(10, Math.floor(Math.log10(mx / 4))) * ([1, 2, 5, 10].find(m => mx / 4 <= m * Math.pow(10, Math.floor(Math.log10(mx / 4)))) || 10);
  const top = Math.ceil(mx / step) * step, ph = H - B - T, bw = (W - L - R) / d.length;
  const y = v => T + ph - v / top * ph; const days = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Envios por dia">`;
  for (let v = 0; v <= top; v += step) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  d.forEach((x, i) => {
    const cx = L + i * bw + bw / 2, w = Math.min(34, bw * .55), dt = new Date(x.date + 'T12:00:00');
    s += `<rect class="b1" x="${cx - w / 2}" y="${y(x.sent)}" width="${w}" height="${Math.max(0, ph + T - y(x.sent))}" rx="3"/>`;
    if (x.failed) s += `<rect class="b2" x="${cx - w / 2}" y="${y(x.sent + x.failed)}" width="${w}" height="${Math.max(0, y(x.sent) - y(x.sent + x.failed))}" rx="3"/>`;
    if (tot[i]) s += `<text x="${cx}" y="${y(tot[i]) - 6}" text-anchor="middle" style="fill:var(--fg)">${tot[i]}</text>`;
    s += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${days[dt.getDay()]} ${pad(dt.getDate())}</text>`;
  });
  return s + '</svg>';
}

/* ================= INSTANCES ================= */
PAGES.instances = async () => {
  // a aba "Saúde dos chips" mora aqui dentro do WhatsApp
  if ((S.tab.instances || 'numeros') === 'saude') return PAGES.saude();
  const ins = (await api('/instances')).filter(i => i.channel !== 'instagram');
  $('#topact').innerHTML = `<button class="btn" data-act="inst-sync">${ic('refresh', 'sm')}Sincronizar</button><button class="btn pri" data-act="inst-new">${ic('plus', 'sm')}Conectar celulares</button>`;
  if (!ins.length) return `<div class="empty"><b>Conecte seu primeiro celular</b>Crie quantas conexões precisar e leia o QR code de cada uma, tudo de uma vez.<br><button class="btn pri" style="margin-top:14px" data-act="inst-new">${ic('qr', 'sm')}Conectar celulares</button></div>`;
  const pending = ins.filter(i => i.status !== 'open');
  return `${pending.length ? `<div class="card" style="margin-bottom:14px;border-color:var(--gline)"><div class="row"><div class="grow"><b>${pending.length} ${pending.length > 1 ? 'conexões aguardando' : 'conexão aguardando'} leitura do QR</b><div class="hint">Abra os QR codes lado a lado e leia um por celular.</div></div><button class="btn pri" data-act="qr-pending">${ic('qr', 'sm')}Mostrar QR codes</button></div></div>` : ''}
  <div class="cards">${ins.map(i => `
    <div class="card inst">
      <div class="row nw"><div class="av ${i.status === 'open' ? '' : 'off'}">${esc(initials(i.label))}</div><div class="grow"><div class="ttl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</div><div class="hint mono">${i.phone ? fphone(i.phone) : esc(i.name)}</div></div>${ipill(i.status)}</div>
      <div><div class="row nw hint" style="justify-content:space-between;margin-bottom:5px"><span>Envios hoje</span><span class="mono">${i.sent_today} / ${i.daily_limit}</span></div><div class="bar ${i.sent_today / i.daily_limit > .85 ? 'warn' : ''}"><i style="width:${pct(i.sent_today, i.daily_limit)}%"></i></div></div>
      <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" data-act="inst-toggle" data-id="${i.id}" ${i.enabled ? 'checked' : ''}><span></span></span><span class="grow">Usar nas campanhas</span></label>
      <div class="acts">
        ${i.status === 'open' ? `<button class="btn sm" data-act="inst-groups" data-id="${i.id}">${ic('users', 'sm')}Grupos</button><button class="btn sm" data-act="inst-logout" data-id="${i.id}">Desconectar</button>` : `<button class="btn sm pri" data-act="qr-one" data-id="${i.id}">${ic('qr', 'sm')}Ler QR</button>`}
        <button class="btn sm ghost" data-act="inst-edit" data-id="${i.id}">${ic('edit', 'sm')}Editar</button>
        <button class="btn sm dng right" data-act="inst-del" data-id="${i.id}" aria-label="Excluir">${ic('trash', 'sm')}</button>
      </div>
    </div>`).join('')}</div>`;
};
let INST_CACHE = [];
A_inst();
function A_inst() {
  Object.assign(ACT, {
    'inst-new': () => {
      const m = openModal('Conectar celulares', `
        <p class="mut" style="margin:0">Crie várias conexões de uma vez. Cada uma gera um QR code próprio e fica logada no sistema.</p>
        <form id="fi" class="stack">
          <div class="grid2"><div class="field"><label for="i_name">Nome base</label><input class="in" id="i_name" value="Celular" required></div>
          <div class="field"><label for="i_qty">Quantidade</label><input class="in" id="i_qty" type="number" min="1" max="30" value="3" required></div></div>
          <div class="field"><label for="i_lim">Limite de envios por dia (cada número)</label><input class="in" id="i_lim" type="number" min="1" value="200"><span class="hint">Números novos rendem mais com limites baixos nos primeiros dias.</span></div>
          <button class="btn pri" style="justify-content:center">${ic('qr', 'sm')}Criar e mostrar QR codes</button>
        </form>`);
      $('#fi', m).onsubmit = guard(async e => {
        e.preventDefault(); const q = +$('#i_qty').value, base = $('#i_name').value.trim(), lim = +$('#i_lim').value || 200; const ids = [];
        e.target.querySelector('button').disabled = true;
        for (let n = 1; n <= q; n++) { const i = await POST('/instances', { label: q > 1 ? `${base} ${n}` : base, daily_limit: lim }); ids.push(i.id); }
        qrWall(ids);
      });
    },
    'qr-one': e => qrWall([+e.dataset.id]),
    'qr-pending': guard(async () => qrWall((await api('/instances')).filter(i => i.channel !== 'instagram' && i.status !== 'open').map(i => i.id))),
    'inst-sync': guard(async () => { const r = await POST('/instances/sync'); toast(`Sincronizado: ${r.imported} nova(s) importada(s)`); render(); }),
    'inst-toggle': guard(async e => { await PATCH('/instances/' + e.dataset.id, { enabled: e.checked ? 1 : 0 }); toast(e.checked ? 'Número liberado para campanhas' : 'Número fora das campanhas'); }),
    'inst-logout': guard(async e => { if (!await confirmBox('Desconectar número', 'O celular será deslogado. Para usar de novo será preciso ler um novo QR code.', 'Desconectar')) return; await POST(`/instances/${e.dataset.id}/logout`); toast('Número desconectado'); render(); }),
    'inst-del': guard(async e => { if (!await confirmBox('Excluir conexão', 'A conexão será removida do sistema e da Evolution API. O histórico de campanhas é mantido.', 'Excluir')) return; await DEL('/instances/' + e.dataset.id); toast('Conexão excluída'); render(); }),
    'inst-groups': guard(async e => {
      const id = e.dataset.id; let G = null, F = '', SEL = new Set();
      const m = openModal('Grupos do número', '<div class="empty" style="padding:30px">Carregando grupos…</div>', '', true);
      const draw = () => {
        const rows = G.rows.filter(g => !F || g.name.toLowerCase().includes(F)), allOn = rows.length && rows.every(g => SEL.has(g.jid));
        $('.mb', m).innerHTML = `<div class="row nw" style="margin-bottom:10px"><div class="grow"><b>${num(G.total)} grupos</b> <span class="hint">· ${num(G.members)} participantes no total</span></div><button class="btn sm" id="g_ref">${ic('refresh', 'sm')}Atualizar</button></div>
          <input class="in" id="g_q" placeholder="Buscar grupo…" value="${esc(F)}" style="margin-bottom:10px">
          ${rows.length ? `<div class="tblwrap" style="max-height:46vh;overflow:auto"><table><thead><tr><th style="width:34px"><input type="checkbox" id="g_all" ${allOn ? 'checked' : ''} aria-label="Selecionar todos"></th><th>Grupo</th><th>Membros</th><th>Criado</th><th>Envio</th></tr></thead><tbody>${rows.map(g => `<tr><td><input type="checkbox" class="g_c" data-j="${esc(g.jid)}" ${SEL.has(g.jid) ? 'checked' : ''}></td><td>${esc(g.name)}</td><td class="mono">${num(g.size)}</td><td class="hint">${g.created ? new Date(g.created).toLocaleDateString('pt-BR') : '—'}</td><td>${g.announce ? '<span class="pill off">Só admins</span>' : '<span class="pill ok">Livre</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty" style="padding:24px"><b>Nenhum grupo encontrado</b></div>'}
          <div class="row" style="margin-top:12px"><span class="grow hint" id="g_n">${SEL.size} selecionado(s)</span><button class="btn" id="g_imp" ${SEL.size ? '' : 'disabled'}>${ic('users', 'sm')}Importar membros</button><button class="btn pri" id="g_snd" ${SEL.size ? '' : 'disabled'}>${ic('send', 'sm')}Enviar mensagem</button></div>`;
        const q = $('#g_q', m); q.oninput = () => { F = q.value.trim().toLowerCase(); draw(); const n = $('#g_q', m); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
        $('#g_all', m) && ($('#g_all', m).onchange = ev => { rows.forEach(g => ev.target.checked ? SEL.add(g.jid) : SEL.delete(g.jid)); draw(); });
        m.querySelectorAll('.g_c').forEach(c => c.onchange = () => { c.checked ? SEL.add(c.dataset.j) : SEL.delete(c.dataset.j); draw(); });
        $('#g_ref', m).onclick = guard(async () => { G = await api(`/instances/${id}/groups?refresh=1`); draw(); toast('Lista atualizada'); });
        $('#g_imp', m).onclick = guard(async () => {
          const lists = (await api('/lists')).filter(l => l.channel !== 'instagram');
          const m2 = openModal('Importar membros dos grupos', `<form id="gi" class="stack"><p class="mut" style="margin:0">${SEL.size} grupo(s) selecionado(s). Os números dos participantes entram como contatos.</p>
            <div class="field"><label for="gi_l">Salvar em</label><select class="in" id="gi_l"><option value="">Nova lista…</option>${lists.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
            <div class="field" id="gi_nw"><label for="gi_n">Nome da nova lista</label><input class="in" id="gi_n" value="Grupos — ${new Date().toLocaleDateString('pt-BR')}"></div>
            <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="gi_a"><span></span></span><span class="grow">Importar só os administradores</span></label>
            <span class="hint">Participantes que escondem o número (identificador anônimo) não podem ser importados.</span>
            <button class="btn pri" style="justify-content:center">Importar</button></form>`);
          $('#gi_l', m2).onchange = ev => { $('#gi_nw', m2).hidden = !!ev.target.value; };
          $('#gi', m2).onsubmit = guard(async ev => { ev.preventDefault(); ev.target.querySelector('button').disabled = true;
            const r = await POST(`/instances/${id}/groups/import`, { jids: [...SEL], list_id: +$('#gi_l', m2).value || undefined, list_name: $('#gi_n', m2).value, only_admins: $('#gi_a', m2).checked });
            closeModal(); toast(`${num(r.added)} contatos novos (${num(r.duplicates)} repetidos, ${num(r.skipped)} ignorados)`); });
        });
        $('#g_snd', m).onclick = guard(async () => {
          const m2 = openModal('Enviar mensagem aos grupos', `<form id="gs" class="stack"><p class="mut" style="margin:0">A mensagem vai para ${SEL.size} grupo(s), com pausa de alguns segundos entre um e outro. Não use variáveis aqui.</p>
            <div class="field"><label for="gs_t">Mensagem</label><textarea class="in" id="gs_t" rows="5" required></textarea></div>
            <span class="hint">Cuidado: mandar o mesmo texto em muitos grupos seguidos pode levar a denúncias. Máximo de 30 grupos por envio.</span>
            <button class="btn pri" style="justify-content:center">${ic('send', 'sm')}Enviar agora</button></form>`);
          $('#gs', m2).onsubmit = guard(async ev => { ev.preventDefault(); const r = await POST(`/instances/${id}/groups/send`, { jids: [...SEL].slice(0, 30), text: $('#gs_t', m2).value }); closeModal(); toast(`Enviando para ${r.total} grupo(s)… acompanhe em Atividade`); });
        });
      };
      G = await api(`/instances/${id}/groups`); $('.mb', m).innerHTML = ''; draw();
    }),
    'inst-edit': guard(async e => {
      const i = (await api('/instances')).find(x => x.id == e.dataset.id);
      const m = openModal('Editar conexão', `<form id="fe" class="stack"><div class="field"><label for="e_l">Nome</label><input class="in" id="e_l" value="${esc(i.label)}" required></div><div class="field"><label for="e_d">Limite de envios por dia</label><input class="in" id="e_d" type="number" min="1" value="${i.daily_limit}"></div><button class="btn pri" style="justify-content:center">Salvar</button></form>`);
      $('#fe', m).onsubmit = guard(async ev => { ev.preventDefault(); await PATCH('/instances/' + i.id, { label: $('#e_l').value.trim(), daily_limit: +$('#e_d').value }); closeModal(); toast('Salvo'); render(); });
    })
  });
}

/* ---- QR wall: vários celulares de uma vez ---- */
let qrTimer = null;
async function qrWall(ids) {
  if (!ids.length) { toast('Nenhuma conexão aguardando QR'); return; }
  const all = await api('/instances'); const items = ids.map(id => all.find(i => i.id === id)).filter(Boolean);
  const m = openModal('Ler QR codes', `
    <div class="row"><div class="grow mut">No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho. Leia um QR por celular.</div><span class="pill wait" id="qsum">0 / ${items.length} conectados</span></div>
    <div class="qrwall">${items.map(i => `<div class="card qrcard" id="qc${i.id}"><div class="row nw"><b class="grow" style="text-align:left">${esc(i.label)}</b><span id="qs${i.id}">${ipill(i.status)}</span></div><div class="qrbox ph" id="qb${i.id}">Gerando QR…</div><div id="qp${i.id}"><button class="btn sm ghost" data-act="pair-ask" data-id="${i.id}">Conectar com código</button></div></div>`).join('')}</div>`,
    `<button class="btn pri" data-act="close">Concluir</button>`, true, () => { clearInterval(qrTimer); render(); });
  const state = {};
  const tick = async (first) => {
    let ok = 0;
    for (const i of items) {
      if (state[i.id] === 'open') { ok++; continue; }
      try {
        const r = await api(`/instances/${i.id}/qr`);
        if (!MODAL) return;
        if (r.status === 'open') { state[i.id] = 'open'; ok++; $('#qb' + i.id).className = 'qrbox'; $('#qb' + i.id).innerHTML = `<div class="okmark">${ic('check')}<span style="margin-left:6px;font-weight:700">Conectado</span></div>`; $('#qs' + i.id).innerHTML = ipill('open'); $('#qp' + i.id).innerHTML = `<span class="hint mono">${fphone(r.phone)}</span>`; }
        else if (r.qr) { const b = $('#qb' + i.id); if (b.dataset.q !== r.qr) { b.dataset.q = r.qr; b.className = 'qrbox'; b.innerHTML = `<img alt="QR code" src="${r.qr}">`; } }
      } catch (e) { const b = $('#qb' + i.id); if (b && !b.dataset.q) b.textContent = e.message; }
    }
    const s = $('#qsum'); if (s) { s.textContent = `${ok} / ${items.length} conectados`; s.className = 'pill ' + (ok === items.length ? 'ok' : 'wait'); }
    if (ok === items.length && !first) { clearInterval(qrTimer); toast('Todos os celulares conectados'); }
  };
  await tick(true); clearInterval(qrTimer); qrTimer = setInterval(() => tick(false), DEMO ? 2500 : 5000);
}

Object.assign(ACT, {
  'pair-ask': e => {
    const id = e.dataset.id, box = $('#qp' + id);
    box.innerHTML = `<form class="row nw" id="pf${id}"><input class="in" id="pn${id}" placeholder="5511999998888" inputmode="numeric" style="padding:6px 10px"><button class="btn sm pri">Gerar</button></form>`;
    $('#pf' + id).onsubmit = guard(async ev => { ev.preventDefault(); const r = await api(`/instances/${id}/qr?number=${encodeURIComponent($('#pn' + id).value.replace(/\D/g, ''))}`); box.innerHTML = r.pairingCode ? `<div class="mono" style="font-size:22px;letter-spacing:.15em;color:var(--g)">${esc(r.pairingCode)}</div><div class="hint">No WhatsApp: Aparelhos conectados → Conectar com número de telefone</div>` : `<span class="bad">Não foi possível gerar o código</span>`; });
  }
});

/* ================= CONTACTS ================= */
PAGES.contacts = async () => {
  const lists = await api('/lists');
  if (!S.listId || !lists.find(l => l.id == S.listId)) S.listId = lists[0]?.id || null;
  $('#topact').innerHTML = `<button class="btn pri" data-act="list-new">${ic('plus', 'sm')}Nova lista</button>`;
  if (!lists.length) return `<div class="empty"><b>Crie sua primeira lista</b>Importe contatos de uma planilha (CSV) ou cole os números.<br><button class="btn pri" style="margin-top:14px" data-act="list-new">Nova lista</button></div>`;
  const cur = lists.find(l => l.id == S.listId); S.listCh = cur.channel || 'whatsapp'; const IGL = S.listCh === 'instagram';
  return `<div style="display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:14px" class="ctgrid">
    <div class="card" style="padding:8px;align-self:start">${lists.map(l => `<div class="conv ${l.id == S.listId ? 'on' : ''}" data-act="list-pick" data-id="${l.id}" style="border-radius:10px;border:0"><div class="grow"><div class="nm">${l.channel === 'instagram' ? ic('insta', 'sm') + ' ' : ''}${esc(l.name)}</div><div class="tx">${num(l.total)} contatos${l.optout ? ' · ' + l.optout + ' saíram' : ''}</div></div></div>`).join('')}</div>
    <div class="stack">
      <div class="row"><div class="grow"><h2 style="font-size:20px">${esc(cur.name)}</h2><div class="hint">${num(cur.total)} contatos · ${num(cur.optout)} pediram para sair · ${num(cur.invalid)} ${IGL ? 'perfis não encontrados' : 'sem WhatsApp'}</div></div>
        <button class="btn" data-act="list-import">${ic('upload', 'sm')}Importar</button>${IGL ? '' : `<button class="btn" data-act="list-validate">${ic('shield', 'sm')}Validar WhatsApp</button>`}<button class="btn dng" data-act="list-del" aria-label="Excluir lista">${ic('trash', 'sm')}</button></div>
      <div class="field"><input class="in" id="cq" placeholder="Buscar por nome ou ${IGL ? 'perfil' : 'número'}…" value="${esc(S.contactQ)}"></div>
      <div id="ctable"></div>
    </div></div><style>@media(max-width:800px){.ctgrid{grid-template-columns:minmax(0,1fr)!important}}</style>`;
};
AFTER.contacts = () => {
  let t; $('#cq')?.addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { S.contactQ = e.target.value; S.contactPage = 1; loadContacts(); }, 300); });
  loadContacts();
};
const loadContacts = guard(async () => {
  if (!S.listId) return; const el = $('#ctable'); if (!el) return;
  const r = await api(`/lists/${S.listId}/contacts?q=${encodeURIComponent(S.contactQ)}&page=${S.contactPage}`);
  const pages = Math.max(1, Math.ceil(r.total / r.per));
  el.innerHTML = r.rows.length ? `<div class="tblwrap"><table><thead><tr><th>Nome</th><th>${S.listCh === 'instagram' ? 'Perfil' : 'Número'}</th><th>Variáveis</th><th>${S.listCh === 'instagram' ? 'Perfil' : 'WhatsApp'}</th><th>Recebe</th><th></th></tr></thead><tbody>${r.rows.map(c => `<tr><td>${esc(c.name || '—')}</td><td class="mono">${esc(who(S.listCh, c.phone))}</td><td class="hint mono">${esc(Object.entries(c.vars || {}).map(([k, v]) => k + '=' + v).join(' · '))}</td><td>${S.listCh === 'instagram' ? (c.valid === 0 ? '<span class="pill err">Não existe</span>' : '<span class="pill off">—</span>') : c.valid === 1 ? '<span class="pill ok">Ativo</span>' : c.valid === 0 ? '<span class="pill err">Sem conta</span>' : '<span class="pill off">Não validado</span>'}</td><td><label class="switch"><input type="checkbox" data-act="ct-optout" data-id="${c.id}" ${c.opted_out ? '' : 'checked'}><span></span></label></td><td><button class="btn sm dng ghost" data-act="ct-del" data-id="${c.id}" aria-label="Remover">${ic('trash', 'sm')}</button></td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="justify-content:space-between;margin-top:12px"><span class="hint">${num(r.total)} resultado(s)</span><span class="row"><button class="btn sm" data-act="ct-page" data-id="-1" ${S.contactPage <= 1 ? 'disabled' : ''}>Anterior</button><span class="mono hint">${S.contactPage} / ${pages}</span><button class="btn sm" data-act="ct-page" data-id="1" ${S.contactPage >= pages ? 'disabled' : ''}>Próxima</button></span></div>` : `<div class="empty"><b>Nenhum contato</b>Use “Importar” para adicionar números a esta lista.</div>`;
});
Object.assign(ACT, {
  'list-pick': e => { S.listId = +e.dataset.id; S.contactPage = 1; S.contactQ = ''; render(); },
  'ct-page': e => { S.contactPage += +e.dataset.id; loadContacts(); },
  'ct-optout': guard(async e => { await PATCH('/contacts/' + e.dataset.id, { opted_out: e.checked ? 0 : 1 }); toast(e.checked ? 'Voltou a receber' : 'Não receberá mais mensagens'); }),
  'ct-del': guard(async e => { await DEL('/contacts/' + e.dataset.id); loadContacts(); }),
  'list-new': () => {
    const m = openModal('Nova lista', `<form id="fl" class="stack"><div class="field"><label for="l_n">Nome da lista</label><input class="in" id="l_n" placeholder="Ex.: Clientes de outubro" required></div><div class="field"><label for="l_c">Canal</label><select class="in" id="l_c"><option value="whatsapp">WhatsApp (números de telefone)</option><option value="instagram">Instagram (perfis @usuario)</option></select></div><button class="btn pri" style="justify-content:center">Criar lista</button></form>`);
    $('#fl', m).onsubmit = guard(async e => { e.preventDefault(); const l = await POST('/lists', { name: $('#l_n').value.trim(), channel: $('#l_c').value }); S.listId = l.id; closeModal(); render(); });
  },
  'list-del': guard(async () => { if (!await confirmBox('Excluir lista', 'A lista e todos os contatos dela serão removidos. Campanhas já feitas continuam no histórico.', 'Excluir')) return; await DEL('/lists/' + S.listId); S.listId = null; render(); }),
  'list-import': () => {
    const IGI = S.listCh === 'instagram';
    const m = openModal('Importar contatos', IGI ? `<form id="fm" class="stack">
      <p class="mut" style="margin:0">Cole os perfis, um por linha: <span class="mono g">@usuario</span>, o link do perfil, ou <span class="mono g">nome;@usuario</span>.</p>
      <div class="field"><label for="m_t">Perfis</label><textarea class="in mono" id="m_t" style="min-height:170px;font-size:12.5px" placeholder="@papelaria_central&#10;Maria Souza;@maria_s&#10;https://www.instagram.com/loja.exemplo/"></textarea></div>
      <div class="field"><label for="m_f">Ou arquivo</label><input class="in" id="m_f" type="file" accept=".csv,.txt,.tsv"></div>
      <button class="btn pri" style="justify-content:center">${ic('upload', 'sm')}Importar</button></form>` : `<form id="fm" class="stack">
      <p class="mut" style="margin:0">Cole os contatos ou escolha um arquivo CSV/TXT. Uma linha por contato. Colunas extras viram variáveis, como <span class="mono g">{{cidade}}</span>.</p>
      <div class="field"><label for="m_t">Contatos</label><textarea class="in mono" id="m_t" style="min-height:170px;font-size:12.5px" placeholder="nome;telefone;cidade&#10;Mariana Costa;(11) 98765-4321;São Paulo&#10;João Lima;21 99876-5432;Niterói"></textarea><span class="hint">Aceita ; , tab ou | como separador. Sem código do país, assumimos o padrão das configurações (Brasil, 55).</span></div>
      <div class="field"><label for="m_f">Ou arquivo</label><input class="in" id="m_f" type="file" accept=".csv,.txt,.tsv"></div>
      <button class="btn pri" style="justify-content:center">${ic('upload', 'sm')}Importar</button></form>`);
    $('#m_f', m).onchange = async e => { const f = e.target.files[0]; if (f) $('#m_t').value = await f.text(); };
    $('#fm', m).onsubmit = guard(async e => { e.preventDefault(); const r = await POST(`/lists/${S.listId}/import`, { text: $('#m_t').value }); closeModal(); toast(`${num(r.added)} adicionados · ${num(r.duplicates)} repetidos · ${num(r.invalid)} inválidos`); render(); });
  },
  'list-validate': guard(async () => {
    const ins = (await api('/instances')).filter(i => i.status === 'open' && i.channel !== 'instagram');
    if (!ins.length) return toast('Conecte ao menos um número para validar', true);
    const r = await POST(`/lists/${S.listId}/validate`, { instance_id: ins[0].id });
    toast(`Validando ${num(r.total)} números em segundo plano. Acompanhe em Atividade.`); setTimeout(() => render(), 4000);
  })
});

/* ================= CAMPAIGNS ================= */
PAGES.campaigns = async () => {
  if (S.campId) return campDetail();
  const cps = await api('/campaigns');
  $('#topact').innerHTML = `<button class="btn pri" data-act="camp-new">${ic('plus', 'sm')}Nova campanha</button>`;
  if (!cps.length) return `<div class="empty"><b>Nenhuma campanha ainda</b>Escolha uma lista, redija a mensagem e dispare com rodízio entre seus números.<br><button class="btn pri" style="margin-top:14px" data-act="camp-new">Nova campanha</button></div>`;
  return `<div class="tblwrap"><table><thead><tr><th>Campanha</th><th>Status</th><th style="min-width:180px">Progresso</th><th>Entregues</th><th>Lidas</th><th>Falhas</th><th>Criada</th><th></th></tr></thead><tbody>
  ${cps.map(c => `<tr><td><b>${esc(c.name)}</b><div class="hint">${c.channel === 'instagram' ? 'Instagram · ' : ''}${esc(c.list_name || '')} · ${c.instance_ids.length} ${c.channel === 'instagram' ? 'conta(s)' : 'número(s)'}</div></td><td>${cpill(c.status)}</td>
  <td><div class="bar"><i style="width:${pct(c.sent + c.failed, c.total)}%"></i></div><div class="hint mono" style="margin-top:4px">${num(c.sent + c.failed)} / ${num(c.total)}</div></td>
  <td class="mono">${num(c.delivered)}</td><td class="mono">${num(c.read)}</td><td class="mono ${c.failed ? 'bad' : ''}">${num(c.failed)}</td><td class="hint mono">${fdt(c.created_at)}</td>
  <td><button class="btn sm" data-act="camp-open" data-id="${c.id}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`;
};
async function campDetail() {
  const c = await api('/campaigns/' + S.campId);
  const msgs = await api(`/campaigns/${c.id}/messages?status=${S.msgFilter}&page=${S.msgPage}`);
  const queue = c.total - c.sent - c.failed;
  $('#topact').innerHTML = `<button class="btn ghost" data-act="camp-back">${ic('back', 'sm')}Campanhas</button>`;
  const acts = { draft: ['start|Iniciar|pri|play'], scheduled: ['pause|Pausar||pause', 'cancel|Cancelar|dng|stop'], running: ['pause|Pausar||pause', 'cancel|Cancelar|dng|stop'], paused: ['resume|Retomar|pri|play', 'cancel|Cancelar|dng|stop'], done: [], cancelled: [] }[c.status] || [];
  const pages = Math.max(1, Math.ceil(msgs.total / msgs.per));
  return `<div class="stack">
    <div class="row"><div class="grow"><h2 style="font-size:22px">${esc(c.name)}</h2><div class="hint">${esc(c.list_name || '')} · ${c.instance_ids.length} número(s) · intervalo ${c.delay_min}–${c.delay_max}s · ${c.batch_size > 0 ? `pausa de ${c.batch_pause}s a cada ${c.batch_size}` : 'sem pausas'} · janela ${pad(c.window_start)}h–${pad(c.window_end)}h</div></div>${cpill(c.status)}
      ${acts.map(a => { const [k, l, cl, i] = a.split('|'); return `<button class="btn ${cl}" data-act="camp-${k}" data-id="${c.id}">${ic(i, 'sm')}${l}</button>`; }).join('')}
      ${c.failed ? `<button class="btn" data-act="camp-retry" data-id="${c.id}">${ic('refresh', 'sm')}Reenviar falhas</button>` : ''}
      <button class="btn ghost" data-act="camp-dup" data-id="${c.id}">Duplicar</button><button class="btn dng ghost" data-act="camp-del" data-id="${c.id}" aria-label="Excluir">${ic('trash', 'sm')}</button></div>
    ${c.note ? `<div class="card" style="border-color:rgba(240,183,72,.4)"><span class="warn">${esc(c.note)}</span></div>` : ''}
    <div class="card"><div class="row nw" style="margin-bottom:10px"><b class="grow">Progresso</b><span class="mono g">${pct(c.sent + c.failed, c.total)}%</span></div><div class="bar" style="height:10px"><i style="width:${pct(c.sent + c.failed, c.total)}%"></i></div></div>
    <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
      ${[['Total', c.total], ['Na fila', queue], ['Enviadas', c.sent], ['Entregues', c.delivered], ['Lidas', c.read], ['Falhas', c.failed]].map(([l, v]) => `<div class="kpi"><span class="l">${l}</span><span class="v mono" style="font-size:26px">${num(v)}</span></div>`).join('')}
    </div>
    <div class="grid2"><div class="card"><h3>Mensagem</h3><div class="bub out" style="max-width:100%;align-self:stretch">${fmtWA(previewText(c.message))}</div></div>
    <div class="card"><h3>Números usados</h3><div class="stack" style="gap:8px">${(c.instances || []).map(i => `<div class="row nw">${ipill(i.status)}<span class="grow">${esc(i.label)}</span><span class="mono hint">${num(i.sent)} enviadas</span></div>`).join('') || '<span class="mut">—</span>'}</div></div></div>
    <div class="row"><h3 class="grow" style="font-size:16px">Mensagens</h3>${[['', 'Todas'], ['pending', 'Fila'], ['sent', 'Enviadas'], ['failed', 'Falhas']].map(([k, l]) => `<span class="chip ${S.msgFilter === k ? 'on' : ''}" data-act="msg-filter" data-id="${k}">${l}</span>`).join('')}</div>
    ${msgs.rows.length ? `<div class="tblwrap"><table><thead><tr><th>Contato</th><th>Número</th><th>Status</th><th>Enviado por</th><th>Quando</th><th>Detalhe</th></tr></thead><tbody>${msgs.rows.map(m => `<tr><td>${esc(m.name || '—')}</td><td class="mono">${esc(m.handle ? '@' + m.handle : who(c.channel, m.phone))}</td><td>${mpill(m.status)}</td><td class="hint">${esc(m.instance_label || '—')}</td><td class="hint mono">${fdt(m.sent_at)}</td><td class="hint" style="max-width:280px">${esc(m.error || '')}</td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="justify-content:flex-end"><button class="btn sm" data-act="msg-page" data-id="-1" ${S.msgPage <= 1 ? 'disabled' : ''}>Anterior</button><span class="mono hint">${S.msgPage} / ${pages}</span><button class="btn sm" data-act="msg-page" data-id="1" ${S.msgPage >= pages ? 'disabled' : ''}>Próxima</button></div>` : `<div class="empty">Nenhuma mensagem neste filtro.</div>`}
  </div>`;
}
const MP = { pending: ['Na fila', 'off'], sending: ['Enviando', 'wait'], sent: ['Enviada', 'ok'], delivered: ['Entregue', 'ok'], read: ['Lida', 'ok'], failed: ['Falhou', 'err'], skipped: ['Ignorada', 'off'] };
const mpill = s => { const [l, c] = MP[s] || [s, 'off']; return `<span class="pill ${c}">${l}</span>`; };

let WIZ_MEDIA = null;
async function upload(file) {
  const r = await fetch('/api/upload', { method: 'POST', headers: { 'x-filename': encodeURIComponent(file.name), 'Content-Type': file.type || 'application/octet-stream', ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) }, body: file });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Falha ao enviar o arquivo'); return d;
}
// importa o .txt exportado do WhatsApp (histórico de antes de conectar aqui) — igual ao
// /api/upload, corpo cru, mas com o nome do cliente (pra saber quem é quem) na query string
async function importarHistTxt(iid, phone, texto, nome) {
  const r = await fetch(`/api/atendimento/${iid}/${phone}/importar-historico?nome=${encodeURIComponent(nome || '')}`,
    { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) }, body: texto });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Falha ao importar'); return d;
}
async function wizard(base) {
  const [lists, ins, tpls, set] = await Promise.all([api('/lists'), api('/instances'), api('/templates'), api('/settings')]);
  if (!lists.length) return toast('Crie uma lista de contatos primeiro', true);
  const open = ins.filter(i => i.status === 'open' && i.enabled);
  WIZ_MEDIA = base?.media_url ? { url: base.media_url, type: base.media_type, name: base.media_name } : null;
  const v = base || {};
  const lch = id => lists.find(l => l.id == id)?.channel || 'whatsapp';
  const chipsFor = (ch, sel) => { const arr = ins.filter(i => (i.channel || 'whatsapp') === ch); return arr.length ? arr.map(i => { const ok = i.status === 'open' && i.enabled, on = ok && (!sel || sel.includes(i.id)); return `<label class="chip ${on ? 'on' : ''}" style="${ok ? '' : 'opacity:.45'}"><input type="checkbox" value="${i.id}" ${on ? 'checked' : ''} ${ok ? '' : 'disabled'}>${esc(i.label)}${ok ? '' : ' · offline'}</label>`; }).join('') : `<span class="bad">Nenhuma conta conectada. Conecte em “${ch === 'instagram' ? 'Instagram' : 'WhatsApp'}”.</span>`; };
  const m = openModal(base ? 'Duplicar campanha' : 'Nova campanha', `
  <div class="wiz"><form id="fc" class="stack">
    <div class="sect">Quem recebe</div>
    <div class="grid2"><div class="field"><label for="c_n">Nome da campanha</label><input class="in" id="c_n" value="${esc(v.name ? v.name + ' (cópia)' : '')}" placeholder="Ex.: Promoção de outubro" required></div>
    <div class="field"><label for="c_l">Lista de contatos</label><select class="in" id="c_l">${lists.map(l => `<option value="${l.id}" data-ch="${l.channel || 'whatsapp'}" data-n="${l.total - l.optout - l.invalid}" ${v.list_id == l.id ? 'selected' : ''}>${l.channel === 'instagram' ? '[Instagram] ' : ''}${esc(l.name)} (${num(l.total)})</option>`).join('')}</select></div></div>
    <div id="c_ig" class="hint warn" hidden>Instagram não oficial: risco de bloqueio da conta. Use contas secundárias, intervalos longos e poucas DMs por dia.</div>
    <div class="field"><label>Contas / números que vão enviar (rodízio)</label><div class="row" id="c_i">${chipsFor(lch(v.list_id || lists[0].id), v.instance_ids)}</div></div>
    <div class="sect">Mensagem</div>
    <div class="field"><label for="c_t">Usar modelo</label><select class="in" id="c_t"><option value="">— escrever do zero —</option>${tpls.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="c_m">Texto</label><textarea class="in" id="c_m" style="min-height:150px" placeholder="{Olá|Oi}, {{primeiro_nome}}! {{saudacao}}..." required>${esc(v.message || '')}</textarea>
      <div class="vars">${['{{nome}}', '{{primeiro_nome}}', '{{usuario}}', '{{saudacao}}', '{{nome:amigo(a)}}', '{Oi|Olá|E aí}'].map(x => `<button type="button" data-act="var-ins" data-id="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <span class="hint">Chaves com barra viram variação aleatória, como {Oi|Olá}. Separe várias versões da mensagem com uma linha contendo apenas ---. Use *negrito* e _itálico_.</span></div>
    <div class="field" id="c_mf"><label for="c_f">Imagem, vídeo, áudio ou PDF (opcional)</label><input class="in" id="c_f" type="file" accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx"><span class="hint" id="c_fi">${WIZ_MEDIA ? 'Anexo: ' + esc(WIZ_MEDIA.name || WIZ_MEDIA.url) : 'O texto vai como legenda do arquivo.'}</span></div>
    <div class="sect">Cadência e segurança</div>
    <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr))">
      <div class="field"><label for="c_dmin">Intervalo mín. (s)</label><input class="in" id="c_dmin" type="number" min="1" value="${v.delay_min ?? set.delay_min}"></div>
      <div class="field"><label for="c_dmax">Intervalo máx. (s)</label><input class="in" id="c_dmax" type="number" min="1" value="${v.delay_max ?? set.delay_max}"></div>
      <div class="field"><label for="c_bs">Pausa a cada (msgs)</label><input class="in" id="c_bs" type="number" min="0" value="${v.batch_size ?? set.batch_size}"></div>
      <div class="field"><label for="c_bp">Duração da pausa (s)</label><input class="in" id="c_bp" type="number" min="0" value="${v.batch_pause ?? set.batch_pause}"></div>
      <div class="field"><label for="c_ws">Enviar a partir das (h)</label><input class="in" id="c_ws" type="number" min="0" max="23" value="${v.window_start ?? set.window_start}"></div>
      <div class="field"><label for="c_we">Parar às (h)</label><input class="in" id="c_we" type="number" min="1" max="24" value="${v.window_end ?? set.window_end}"></div>
    </div>
    <div class="grid2"><div class="field"><label for="c_s">Agendar para (opcional)</label><input class="in" id="c_s" type="datetime-local"></div>
    <label class="row nw" id="c_vw" style="cursor:pointer;align-self:end;padding-bottom:8px"><span class="switch"><input type="checkbox" id="c_v" ${v.validate_numbers ?? 1 ? 'checked' : ''}><span></span></span><span class="grow">Checar se o número tem WhatsApp antes de enviar</span></label></div>
  </form>
  <div class="stack"><div class="phone"><div class="top2"><div class="av" style="width:30px;height:30px;font-size:12px">MC</div>Mariana Costa</div><div class="scr"><div class="bub out" id="c_pv" style="max-width:100%"></div></div></div>
  <div class="card" style="padding:14px"><div class="lbl">Estimativa</div><div id="c_est" class="mono" style="margin-top:6px"></div></div></div></div>`,
    `<button class="btn ghost" data-act="close">Cancelar</button><button class="btn" id="c_draft">Salvar rascunho</button><button class="btn pri" id="c_go">${ic('play', 'sm')}<span id="c_gol">Iniciar disparo</span></button>`, true);
  const upd = () => {
    $('#c_pv').innerHTML = fmtWA(previewText($('#c_m').value || $('#c_m').placeholder.replace('...','')) || ' ') + `<small>${new Date().toTimeString().slice(0, 5)} ✓✓</small>`;
    const n = +($('#c_l').selectedOptions[0]?.dataset.n || 0), k = $$('#c_i input:checked', m).length || 1, avg = (+$('#c_dmin').value + +$('#c_dmax').value) / 2, bs = +$('#c_bs').value, bp = +$('#c_bp').value;
    const secs = Math.ceil(n / k) * avg + (bs ? Math.floor(n / k / bs) * bp : 0); const h = Math.floor(secs / 3600), mi = Math.round(secs % 3600 / 60);
    $('#c_est').innerHTML = `${num(n)} destinatários<br>${k} número(s)<br><span class="g">≈ ${h ? h + 'h ' : ''}${mi}min</span>`;
    $('#c_gol').textContent = $('#c_s').value ? 'Agendar disparo' : 'Iniciar disparo';
  };
  const applyCh = (first) => {
    const ch = lch($('#c_l').value), ig = ch === 'instagram';
    if (!first) $('#c_i').innerHTML = chipsFor(ch);
    $('#c_ig').hidden = !ig; $('#c_mf').hidden = ig; $('#c_vw').hidden = ig;
    if (ig && (!first || !base)) { WIZ_MEDIA = null; $('#c_dmin').value = 45; $('#c_dmax').value = 120; $('#c_bs').value = 10; $('#c_bp').value = 600; }
    if (!ig && !first) { $('#c_dmin').value = set.delay_min; $('#c_dmax').value = set.delay_max; $('#c_bs').value = set.batch_size; $('#c_bp').value = set.batch_pause; }
  };
  m.addEventListener('input', upd); m.addEventListener('change', e => { if (e.target.id === 'c_l') applyCh(); if (e.target.closest('#c_i') && e.target.closest('.chip')) e.target.closest('.chip').classList.toggle('on', e.target.checked); upd(); });
  $('#c_t', m).onchange = e => { const t = tpls.find(x => x.id == e.target.value); if (t) { $('#c_m').value = t.body; upd(); } };
  $('#c_f', m).onchange = guard(async e => { const f = e.target.files[0]; if (!f) return; $('#c_fi').textContent = 'Enviando arquivo…'; WIZ_MEDIA = await upload(f); $('#c_fi').textContent = 'Anexo: ' + WIZ_MEDIA.name; });
  const submit = guard(async go => {
    const ids = $$('#c_i input:checked', m).map(x => +x.value); if (!$('#c_n').value.trim() || !$('#c_m').value.trim()) return toast('Preencha nome e mensagem', true); if (!ids.length) return toast('Escolha ao menos um número', true);
    const sched = $('#c_s').value ? new Date($('#c_s').value).getTime() : null;
    const body = { name: $('#c_n').value.trim(), list_id: +$('#c_l').value, instance_ids: ids, message: $('#c_m').value, media_url: lch($('#c_l').value) === 'instagram' ? null : (WIZ_MEDIA?.url || null), media_type: WIZ_MEDIA?.type || null, media_name: WIZ_MEDIA?.name || null, media_mimetype: WIZ_MEDIA?.mimetype || null, delay_min: +$('#c_dmin').value, delay_max: +$('#c_dmax').value, batch_size: +$('#c_bs').value, batch_pause: +$('#c_bp').value, window_start: +$('#c_ws').value, window_end: +$('#c_we').value, validate_numbers: $('#c_v').checked ? 1 : 0, scheduled_at: sched, start: go };
    const c = await POST('/campaigns', body); closeModal(); toast(go ? (sched ? 'Campanha agendada' : 'Disparo iniciado') : 'Rascunho salvo'); S.campId = c.id; S.msgFilter = ''; S.msgPage = 1; go_('campaigns');
  });
  $('#c_draft', m).onclick = () => submit(false); $('#c_go', m).onclick = () => submit(true); applyCh(true); upd();
}
const go_ = p => go(p);
Object.assign(ACT, {
  'camp-new': () => guard(wizard)(),
  'camp-open': e => { S.campId = +e.dataset.id; S.msgFilter = ''; S.msgPage = 1; go('campaigns'); },
  'camp-back': () => { S.campId = null; render(); },
  'camp-start': guard(async e => { await POST(`/campaigns/${e.dataset.id}/start`); toast('Disparo iniciado'); render(); }),
  'camp-pause': guard(async e => { await POST(`/campaigns/${e.dataset.id}/pause`); toast('Campanha pausada'); render(); }),
  'camp-resume': guard(async e => { await POST(`/campaigns/${e.dataset.id}/resume`); toast('Campanha retomada'); render(); }),
  'camp-cancel': guard(async e => { if (!await confirmBox('Cancelar campanha', 'As mensagens que ainda estão na fila não serão enviadas.', 'Cancelar campanha')) return; await POST(`/campaigns/${e.dataset.id}/cancel`); render(); }),
  'camp-retry': guard(async e => { const r = await POST(`/campaigns/${e.dataset.id}/retry`); toast(`${r.requeued} mensagens voltaram para a fila`); render(); }),
  'camp-del': guard(async e => { if (!await confirmBox('Excluir campanha', 'A campanha e o histórico de mensagens serão apagados.', 'Excluir')) return; await DEL('/campaigns/' + e.dataset.id); S.campId = null; render(); }),
  'camp-dup': guard(async e => wizard(await api('/campaigns/' + e.dataset.id))),
  'msg-filter': e => { S.msgFilter = e.dataset.id; S.msgPage = 1; render(); },
  'msg-page': e => { S.msgPage += +e.dataset.id; render(); },
  'var-ins': e => { const t = $('#c_m'); const a = t.selectionStart ?? t.value.length; t.setRangeText(e.dataset.id, a, t.selectionEnd ?? a, 'end'); t.focus(); t.dispatchEvent(new Event('input', { bubbles: true })); }
});

/* ================= INBOX ================= */
PAGES.inbox = async () => {
  $('#topact').innerHTML = '';
  return `<div class="inbox"><div class="lst" id="clist"></div><div class="thread" id="cthread"><div class="empty" style="margin:auto;border:0"><b>Selecione uma conversa</b>As respostas dos seus contatos aparecem aqui.</div></div></div>`;
};
AFTER.inbox = () => inboxRefresh();
const convKey = c => c.instance_id + '|' + c.phone;
const AT_PILL = { fila: ['Fila', 'wait'], atendendo: ['Em atendimento', 'ok'], ia: ['IA', 'ok run'], finalizados: ['Finalizado', 'off'] };
const convRow = (c, stOf) => `<div class="conv ${S.conv === convKey(c) ? 'on' : ''}" data-act="conv-open" data-id="${convKey(c)}">${avatarDiv(c.instance_id, c.phone, c.name, c.channel, 'width:38px;height:38px;font-size:13px', c.unread ? '' : 'off')}<div class="grow"><div class="row nw"><span class="nm grow">${esc(c.name || who(c.channel, c.phone))}</span><span class="hint mono">${fdt(c.last_ts)}</span></div><div class="tx">${c.last_dir === 'out' ? 'Você: ' : ''}${esc(c.last_text)}</div><div class="row" style="gap:4px;margin-top:3px">${(r => r ? `<span class="pill ${AT_PILL[r.aba][1]}" style="font-size:9.5px;padding:0 7px">${AT_PILL[r.aba][0]}</span>${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}` : '')(stOf[convKey(c)])}<span class="hint">${canalNome(c.channel) ? canalNome(c.channel) + ' · ' : ''}${esc(c.instance_label)}</span></div></div>${c.unread ? '<span class="dot"></span>' : ''}</div>`;
const inboxRefresh = guard(async () => {
  const [list, at] = await Promise.all([api('/conversations'), api('/atendimento?aba=todas').catch(() => ({ rows: [] }))]); const el = $('#clist'); if (!el) return;
  const stOf = Object.fromEntries(at.rows.map(r => [r.instance_id + '|' + r.phone, r]));
  el.innerHTML = list.length ? list.map(c => convRow(c, stOf)).join('') : `<div class="empty" style="border:0"><b>Sem conversas</b>Quando alguém responder, aparece aqui.</div>`;
  cuidarAvatares(el);
  if (S.conv) loadThread(false);
});
// mesma lista/conversa de Conversas, só que só com o Messenger — usada na aba "Conversas" do painel dele
const msnInboxRefresh = guard(async () => {
  const [list, at] = await Promise.all([api('/conversations'), api('/atendimento?aba=todas').catch(() => ({ rows: [] }))]);
  const msn = list.filter(c => c.channel === 'messenger'); const el = $('#clist'); if (!el) return;
  const stOf = Object.fromEntries(at.rows.map(r => [r.instance_id + '|' + r.phone, r]));
  el.innerHTML = msn.length ? msn.map(c => convRow(c, stOf)).join('') : `<div class="empty" style="border:0"><b>Nenhuma conversa ainda</b>Quando alguém escrever pela página, aparece aqui.</div>`;
  cuidarAvatares(el);
  if (S.conv && msn.some(c => convKey(c) === S.conv)) loadThread(false); else if (S.conv && !msn.some(c => convKey(c) === S.conv)) S.conv = null;
});
// status do atendimento + botões (usado em Conversas)
function atHead(d, id, channel) {
  const st = d.status === 'em_atendimento' ? `<span class="pill ok">Em atendimento${d.responsavel ? ' · ' + esc(d.responsavel) : ''}</span>` : d.status === 'finalizado' ? '<span class="pill off">Finalizado</span>' : d.aba === 'ia' ? '<span class="pill ok run">IA atendendo</span>' : d.ia.handoff ? '<span class="pill err">Pediu corretor</span>' : '<span class="pill wait">Na fila</span>';
  const meu = d.responsavel === S.user;
  const acts = d.status === 'em_atendimento' ? `${!meu && d.responsavel ? `<button class="btn sm" data-act="at-pegar" data-id="${id}">${ic('users', 'sm')}Pegar para mim</button>` : ''}<button class="btn sm ghost" data-act="at-transf" data-id="${id}">${ic('send', 'sm')}Transferir</button><button class="btn sm ghost" data-act="at-ia" data-id="${id}" ${channel === 'instagram' ? 'hidden' : ''}>${ic('bot', 'sm')}Devolver à IA</button><button class="btn sm pri" data-act="at-fin" data-id="${id}">${ic('check', 'sm')}Finalizar</button>`
    : d.status === 'finalizado' ? `<button class="btn sm" data-act="at-assumir" data-id="${id}">${ic('refresh', 'sm')}Reabrir</button>`
    : `<button class="btn sm pri" data-act="at-assumir" data-id="${id}">${ic('users', 'sm')}Assumir</button><button class="btn sm ghost" data-act="at-fin" data-id="${id}">${ic('check', 'sm')}Finalizar</button>`;
  return st + acts;
}
const typing = el => !!el && document.activeElement && el.contains(document.activeElement);
// anexo (foto/arquivo escolhido OU áudio gravado) esperando pra ser enviado na resposta —
// uma coisa por vez, igual WhatsApp Web; REC guarda a gravação em andamento, se tiver.
let REPLY_ANEXO = null, REC = null;
function stopRec(cancel) {
  if (!REC) return;
  try { REC.stream.getTracks().forEach(t => t.stop()); } catch {}
  if (cancel) REC.onstopCancel = true;
  try { REC.rec.state !== 'inactive' && REC.rec.stop(); } catch {}
  REC = null;
}
function anexoPreview() {
  const el = $('#rf_anexo'); if (!el) return;
  if (!REPLY_ANEXO) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<span class="row nw" style="gap:6px">${ic(REPLY_ANEXO.type === 'audio' ? 'mic' : REPLY_ANEXO.type === 'image' ? 'image' : 'file', 'sm')}<span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(REPLY_ANEXO.name)}</span><button type="button" class="btn icon ghost sm" id="rf_anexo_x" aria-label="Remover anexo">${ic('x', 'sm')}</button></span>`;
  $('#rf_anexo_x').onclick = () => { REPLY_ANEXO = null; anexoPreview(); };
}
const loadThread = guard(async (scroll = true) => {
  const key = S.conv; const [iid, phone] = key.split('|');
  const [th, d] = await Promise.all([api(`/conversations/${iid}/${phone}`), api(`/atendimento/${iid}/${phone}`).catch(() => null)]);
  const box = $('#cthread'); if (!box || S.conv !== key) return;
  const id = esc(key); const ms0 = $('#msgs'); const atBottom = !ms0 || ms0.scrollHeight - ms0.scrollTop - ms0.clientHeight < 80;
  const hd = `${avatarDiv(iid, phone, th.name, th.channel, 'width:36px;height:36px;font-size:13px')}<div class="grow" style="min-width:0"><b>${esc(th.name || who(th.channel, phone))}</b><div class="hint mono">${canalNome(th.channel) || esc(fphone(phone))} · via ${esc(th.instance_label)}</div></div>${d ? atHead(d, id, th.channel) : ''}`;
  const msgs = th.messages.map(m => `<div class="bub ${m.dir}">${msgBody(m)}<small>${fdt(m.ts)}${m.ts_envio && (m.ts - m.ts_envio) > 300e3 ? ` · escrito ${fdt(m.ts_envio)}` : ''}${ackTicks(m, th.channel)}</small></div>`).join('');
  if (box.dataset.conv === key && $('#rf')) {           // mesma conversa: só atualiza cabeçalho e mensagens (a caixa de texto e o anexo pendente ficam intactos)
    $('#cthread .hd').innerHTML = hd; $('#msgs').innerHTML = msgs; cuidarAvatares($('#cthread .hd'));
  } else {
    stopRec(true); REPLY_ANEXO = null;
    box.dataset.conv = key;
    const semAnexo = th.channel === 'instagram'; // Instagram ainda só manda texto por aqui
    box.innerHTML = `<div class="hd row nw">${hd}</div><div class="msgs" id="msgs">${msgs}</div>
    <div class="hint" id="rf_anexo" hidden></div>
    <form id="rf" class="row nw">
      <input type="file" id="rf_file" hidden accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip">
      <button type="button" class="btn icon ghost" id="rf_att" aria-label="Anexar arquivo" ${semAnexo ? 'disabled title="Esse canal ainda só manda texto"' : ''}>${ic('clip', 'sm')}</button>
      <button type="button" class="btn icon ghost" id="rf_mic" aria-label="Gravar áudio" ${semAnexo ? 'disabled title="Esse canal ainda só manda texto"' : ''}>${ic('mic', 'sm')}</button>
      <input class="in grow" id="rt" placeholder="Escreva uma resposta…" autocomplete="off">
      <button class="btn pri">${ic('send', 'sm')}Enviar</button>
    </form>`;
    cuidarAvatares(box);
    $('#rf_file').onchange = guard(async e => { const f = e.target.files[0]; if (!f) return; e.target.value = '';
      const st = $('#rf_anexo'); st.hidden = false; st.innerHTML = 'Enviando arquivo…';
      REPLY_ANEXO = await upload(f); anexoPreview(); });
    $('#rf_att').onclick = () => { stopRec(true); $('#rf_file').click(); };
    $('#rf_mic').onclick = guard(async () => {
      const btn = $('#rf_mic');
      if (REC) { btn.classList.remove('dng'); return stopRec(); }   // clicou nele de novo: para e manda
      let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Não consegui acessar o microfone — confira a permissão do navegador', true); }
      const chunks = []; const rec = new MediaRecorder(stream); REC = { stream, rec, onstopCancel: false };
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      rec.onstop = async () => { const cancelado = REC?.onstopCancel; REC = null; btn.classList.remove('dng');
        if (cancelado || !chunks.length) return;
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const st = $('#rf_anexo'); if (st) { st.hidden = false; st.innerHTML = 'Enviando áudio…'; }
        try { REPLY_ANEXO = await upload(new File([blob], 'audio.weba', { type: 'audio/webm' })); anexoPreview(); } catch (e) { toast(e.message, true); }
      };
      rec.start(); btn.classList.add('dng');
    });
    $('#rf').onsubmit = guard(async e => { e.preventDefault(); const inp = $('#rt'); const t = inp.value.trim(); const anexo = REPLY_ANEXO; if (!t && !anexo) return;
      inp.value = ''; REPLY_ANEXO = null; anexoPreview();
      const corpo = { text: t }; if (anexo) corpo.anexo = { url: anexo.url, tipo: anexo.type, nome: anexo.name, mimetype: anexo.mimetype };
      try { await POST(`/conversations/${iid}/${phone}`, corpo); } catch (err) { inp.value = t; REPLY_ANEXO = anexo; anexoPreview(); throw err; } loadThread(); inboxRefresh(); });
    scroll = true;
  }
  const ms = $('#msgs'); if (scroll || atBottom) ms.scrollTop = ms.scrollHeight;
  $$('.conv', $('#clist')).forEach(c => c.classList.toggle('on', c.dataset.id === S.conv)); refreshUnread();
});
ACT['conv-open'] = e => { stopRec(true); REPLY_ANEXO = null; S.conv = e.dataset.id; loadThread(); $$('#clist .conv').forEach(c => c.classList.toggle('on', c.dataset.id === S.conv)); };

/* ================= RESULTADOS ================= */
S.resDias = 30;
const fdur = s => s == null ? '—' : s < 60 ? s + ' s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1).replace('.', ',') + ' h';
function chartDias(d) {
  const W = 760, H = 220, L = 34, B = 26, T = 14, R = 8, mx = Math.max(4, ...d.map(x => x.conversas)), top = Math.ceil(mx / 4) * 4, step = top / 4;
  const ph = H - B - T, bw = (W - L - R) / d.length, y = v => T + ph - v / top * ph, cada = Math.ceil(d.length / 10);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Conversas e visitas por dia">`;
  for (let v = 0; v <= top; v += step) s += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
  d.forEach((x, i) => {
    const cx = L + i * bw + bw / 2, w = Math.max(2, Math.min(26, bw * .6)), dt = new Date(x.dia + 'T12:00:00');
    s += `<rect class="b1" x="${cx - w / 2}" y="${y(x.conversas)}" width="${w}" height="${Math.max(0, ph + T - y(x.conversas))}" rx="2"><title>${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}: ${x.conversas} conversa(s), ${x.visitas} visita(s)</title></rect>`;
    if (x.visitas) s += `<circle cx="${cx}" cy="${y(x.conversas) - 8}" r="4.5" style="fill:var(--warn)"/>`;
    if (i % cada === 0) s += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}</text>`;
  });
  return s + '</svg>';
}
PAGES.resultados = async () => {
  $('#topact').innerHTML = `<span class="seg">${[7, 30, 90].map(n => `<button class="${S.resDias === n ? 'on' : ''}" data-act="res-dias" data-id="${n}">${n} dias</button>`).join('')}</span>`;
  const r = await api('/resultados?dias=' + S.resDias); const f = r.funil, c = r.crm;
  const etapas = [['Conversas recebidas', f.conversas, 'Pessoas que mandaram mensagem'], ['Respondidas', f.respondidas, `${f.pela_ia} pela IA · ${f.por_humano} por pessoas`],
    ['Visitas marcadas', c ? c.visitas.marcadas : f.visitas, c ? `${c.visitas.canceladas} cancelada(s) · ${c.visitas.pendentes} a acontecer` : 'pela IA'],
    ...(c ? [['Visitas realizadas', c.visitas.realizadas, `${c.visitas.faltaram} cliente(s) não foram`], ['Contratos', c.contratos, c.valor_contratos ? 'R$ ' + Number(c.valor_contratos).toLocaleString('pt-BR') : 'clientes vindos da IA']] : [])];
  const base = etapas[0][1];   // base=0 (nenhuma conversa) não pode virar "200%" numa etapa depois: pct() já trava em 0-100%
  const funil = etapas.map(([l, v, h], k) => `<div class="fun"><div class="fl"><b>${l}</b><span class="hint">${esc(h)}</span></div><div class="fb"><i style="width:${Math.max(v ? 2 : 0, pct(v, base))}%"></i></div><div class="fv"><b>${num(v)}</b>${k ? `<span class="hint">${pct(v, base)}%</span>` : ''}</div></div>`).join('');
  const tr = (x, nome) => `<td>${fdur(x.mediana_s)}</td><td>${x.ate5min == null ? '—' : x.ate5min + '%'}</td>`;
  return `<div class="kpis" style="margin-bottom:16px">
    <div class="kpi"><div class="l">Conversas</div><div class="v">${num(f.conversas)}</div><div class="hint">últimos ${r.dias} dias</div></div>
    <div class="kpi"><div class="l">Tempo de resposta</div><div class="v">${fdur(r.tempo.geral.mediana_s)}</div><div class="hint">mediana · ${r.tempo.geral.ate5min ?? 0}% em até 5 min</div></div>
    <div class="kpi"><div class="l">IA × pessoas</div><div class="v" style="font-size:22px">${fdur(r.tempo.ia.mediana_s)} <span class="mut" style="font-size:14px">×</span> ${fdur(r.tempo.humano.mediana_s)}</div><div class="hint">tempo mediano de cada um</div></div>
    <div class="kpi"><div class="l">Visitas marcadas</div><div class="v">${num(c ? c.visitas.marcadas : f.visitas)}</div><div class="hint">${c ? num(c.contratos) + ' contrato(s)' : 'conecte o CRM para ver contratos'}</div></div></div>
  <div class="grid2" style="align-items:start">
    <div class="card"><h3>${ic('chart', 'sm')}Funil</h3><div class="stack" style="gap:12px;margin-top:10px">${funil}</div>${c ? '' : '<p class="hint" style="margin:12px 0 0">Visitas realizadas e contratos aparecem quando o CRM está conectado (Atendente IA → Configurar).</p>'}</div>
    <div class="card"><h3>Conversas por dia <span class="right legend"><span><i style="background:var(--g)"></i>Conversas</span><span><i style="background:var(--warn);border-radius:50%"></i>Visita marcada</span></span></h3>${chartDias(r.serie)}</div>
  </div>
  <div class="card tblwrap" style="margin-top:16px"><h3 style="padding:14px 16px 0">${ic('team', 'sm')}Equipe</h3><table><thead><tr><th>Quem</th><th>Mensagens</th><th>Tempo de resposta</th><th>Em até 5 min</th><th>Assumiu</th><th>Finalizou</th></tr></thead><tbody>
    ${r.equipe.map(e => `<tr><td><b>${esc(e.nome)}</b><div class="hint">${esc(e.tipo)}${e.visitas ? ` · ${e.visitas} visita(s) marcada(s)` : ''}</div></td><td>${num(e.mensagens)}</td>${tr(e.tempo)}<td>${e.tipo === 'IA' ? '—' : num(e.assumiu)}</td><td>${e.tipo === 'IA' ? '—' : num(e.finalizou)}</td></tr>`).join('')}</tbody></table></div>
  <div class="card tblwrap" style="margin-top:16px"><h3 style="padding:14px 16px 0">${ic('send', 'sm')}Campanhas que mais trouxeram conversa</h3>${r.campanhas.length ? `<table><thead><tr><th>Campanha</th><th>Enviadas</th><th>Responderam (7 dias)</th><th>Taxa</th><th>Viraram visita</th></tr></thead><tbody>
    ${r.campanhas.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${num(x.enviados)}</td><td>${num(x.responderam)}</td><td><div class="row nw"><div class="bar" style="width:80px"><i style="width:${Math.min(100, x.taxa * 4)}%"></i></div>${String(x.taxa).replace('.', ',')}%</div></td><td>${num(x.visitas)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty" style="border:0"><b>Nenhuma campanha no período</b></div>'}</div>`;
};
ACT['res-dias'] = e => { S.resDias = +e.dataset.id; render(); };

/* ================= SAÚDE DOS CHIPS ================= */
const pctBR = v => String(v).replace('.', ',') + '%';
const NIVEL = { ok: ['Saudável', 'ok', 'var(--g)'], atencao: ['Atenção', 'wait', 'var(--warn)'], risco: ['Risco alto', 'err', 'var(--bad)'], off: ['Desconectado', 'off', 'var(--dim)'] };
const ring = (v, cor) => `<svg viewBox="0 0 64 64" width="72" height="72" aria-label="nota ${v}"><circle cx="32" cy="32" r="27" fill="none" stroke="var(--line)" stroke-width="6"/><circle cx="32" cy="32" r="27" fill="none" stroke="${cor}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(v / 100 * 169.6).toFixed(1)} 169.6" transform="rotate(-90 32 32)"/><text x="32" y="38" text-anchor="middle" style="fill:var(--fg);font:700 18px var(--f-display)">${v}</text></svg>`;
PAGES.saude = async () => {
  const d = await api('/saude');
  $('#topact').innerHTML = `<label class="row nw" style="cursor:pointer" title="Se a nota cair abaixo de 40, o número sai das campanhas sozinho"><span class="switch"><input type="checkbox" data-act="sd-auto" ${d.auto_pausar ? 'checked' : ''}><span></span></span><span class="hint">Pausar sozinho em risco alto</span></label>`;
  if (!d.chips.length) return `<div class="empty"><b>Nenhum número de WhatsApp</b>Conecte um número em WhatsApp para acompanhar a saúde dele.</div>`;
  const m = (l, v) => `<div class="kv"><span>${l}</span><b>${v}</b></div>`;
  return `<div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(360px,1fr))">${d.chips.map(c => { const [nl, cls, cor] = NIVEL[c.nivel]; const mt = c.metricas; return `<div class="card stack">
    <div class="row nw" style="gap:14px">${ring(c.status === 'open' ? c.score : 0, cor)}<div class="grow" style="min-width:0"><b style="font-size:15px">${esc(c.label)}</b><div class="hint mono">${c.phone ? esc(fphone(c.phone)) : 'sem número'}</div>
      <div class="row" style="gap:6px;margin-top:6px"><span class="pill ${cls}">${nl}</span>${c.aquecer ? `<span class="pill wait">Aquecendo · dia ${c.aquecer_dia}/14</span>` : ''}${c.auto_pausado ? '<span class="pill err">Fora das campanhas</span>' : !c.enabled ? '<span class="pill off">Fora das campanhas</span>' : ''}</div></div></div>
    ${c.motivos.length ? `<div class="stack" style="gap:6px">${c.motivos.map(x => `<div class="row nw" style="gap:8px;align-items:flex-start"><span style="color:${cor}">●</span><span class="grow" style="font-size:13px">${esc(x)}</span></div>`).join('')}</div>` : `<div class="hint">${c.status === 'open' ? 'Nenhum sinal de risco nos últimos 7 dias.' : 'Conecte o número para acompanhar.'}</div>`}
    <div>${m('Enviadas (7 dias)', num(mt.enviados))}${m('Chegaram', mt.entrega == null ? '—' : pctBR(mt.entrega))}${m('Responderam', mt.resposta == null ? '—' : pctBR(mt.resposta))}${m('Falhas', pctBR(mt.falhas))}${m('Pediram para sair', num(mt.descadastros))}${m('Quedas de conexão', num(mt.quedas))}${m('Idade do chip', mt.idade_dias + ' dia(s)')}</div>
    <div class="row nw" style="gap:10px"><div class="grow"><div class="hint">Hoje: ${num(c.enviados_hoje)} de ${num(c.limite_hoje)}${c.limite_hoje !== c.limite ? ` <span class="mut">(limite ${num(c.limite)}, rampa do aquecimento)</span>` : ''}</div><div class="bar ${c.enviados_hoje / Math.max(1, c.limite_hoje) > .85 ? 'warn' : ''}" style="margin-top:6px"><i style="width:${Math.min(100, c.enviados_hoje * 100 / Math.max(1, c.limite_hoje))}%"></i></div></div></div>
    ${c.dicas.length ? `<div class="hint" style="line-height:1.5">💡 ${c.dicas.map(esc).join('<br>💡 ')}</div>` : ''}
    <div class="row" style="gap:8px">
      <button class="btn sm ${c.aquecer ? '' : c.metricas.idade_dias < 30 ? 'pri' : 'ghost'}" data-act="sd-aq" data-id="${c.id}" data-on="${c.aquecer ? 0 : 1}">${ic('bolt', 'sm')}${c.aquecer ? 'Parar aquecimento' : 'Aquecer chip (14 dias)'}</button>
      ${c.recomendado !== c.limite ? `<button class="btn sm ghost" data-act="sd-lim" data-id="${c.id}" data-n="${c.recomendado}">Usar limite ${c.recomendado}/dia</button>` : ''}
      ${c.auto_pausado || !c.enabled ? `<button class="btn sm ghost" data-act="sd-lib" data-id="${c.id}">${ic('play', 'sm')}Voltar para campanhas</button>` : ''}
    </div>${c.aquecer ? `<div class="hint">Conversas de aquecimento nas últimas 24h: ${c.aquecer_conversas_24h}. ${d.chips.filter(x => x.status === 'open' && x.phone).length < 2 ? '<b>Conecte outro chip</b> para o aquecimento também trocar mensagens.' : 'Troca mensagens com seus outros chips entre 9h e 20h.'}</div>` : ''}
  </div>`; }).join('')}</div>
  <div class="card" style="margin-top:16px"><h3>${ic('shield', 'sm')}Como a nota funciona</h3><p class="mut" style="margin:6px 0 0;line-height:1.6">Começa em 100 e perde pontos quando, nos últimos 7 dias: poucas mensagens chegam, há muitas falhas, quase ninguém responde, muita gente pede para sair, o número cai, ou um chip novo manda mais do que aguenta. <b>Aquecer</b> limita o envio em rampa (20 → 260 por dia em 14 dias) e faz seus chips conversarem entre si em horário comercial. Abaixo de 40, com “Pausar sozinho” ligado, o número sai das campanhas para não ser bloqueado.</p></div>`;
};
Object.assign(ACT, {
  'sd-auto': guard(async e => { await PUT('/saude/config', { auto_pausar: e.checked }); toast(e.checked ? 'Proteção automática ligada' : 'Proteção automática desligada'); }),
  'sd-aq': guard(async e => { await POST(`/saude/${e.dataset.id}/aquecer`, { ativo: e.dataset.on === '1' }); toast(e.dataset.on === '1' ? 'Aquecimento ligado' : 'Aquecimento desligado'); render(true); }),
  'sd-lim': guard(async e => { await POST(`/saude/${e.dataset.id}/limite`, { limite: +e.dataset.n }); toast('Limite diário ajustado'); render(true); }),
  'sd-lib': guard(async e => { await POST(`/saude/${e.dataset.id}/liberar`); toast('Número de volta às campanhas'); render(true); })
});

/* ================= EQUIPE ================= */
PAGES.equipe = async () => {
  $('#topact').innerHTML = `<button class="btn pri" data-act="u-new">${ic('plus', 'sm')}Novo usuário</button>`;
  const [us, pres, insts] = await Promise.all([api('/users'), api('/equipe/presenca'), api('/instances')]);
  S.equipeInsts = insts; S.equipeUsers = us; // guardado pra abrir o seletor de conexões sem buscar de novo
  const presDe = u => pres.find(p => p.username === u.username);
  const agora = u => { const p = presDe(u); return p?.online
    ? `<span class="row nw" style="gap:6px"><span style="width:8px;height:8px;border-radius:50%;background:var(--g);flex:none;box-shadow:0 0 0 3px var(--ok-soft)"></span>${esc(p.pagina || 'Online')}</span>`
    : `<span class="row nw" style="gap:6px;color:var(--dim)"><span style="width:8px;height:8px;border-radius:50%;background:var(--dim);flex:none"></span>Offline</span>`; };
  const conexoesDe = u => {
    if (!u.instances.length) return '<span class="hint">Todas</span>';
    const nomes = u.instances.map(id => insts.find(i => i.id === id)?.label).filter(Boolean);
    return nomes.length ? esc(nomes.join(', ')) : '<span class="hint">Todas</span>';
  };
  return `<div class="card tblwrap"><table><thead><tr><th>Pessoa</th><th>Agora</th><th>Papel</th><th>Conexões</th><th>Último acesso</th><th>Situação</th><th></th></tr></thead><tbody>${us.map(u => `<tr>
    <td><b>${esc(u.nome || u.username)}</b><div class="hint mono">${esc(u.username)}${u.username === S.user ? ' · você' : ''}</div></td>
    <td>${agora(u)}</td>
    <td><select class="in" style="width:auto;padding:5px 30px 5px 10px" data-uid="${u.id}" data-k="role"><option value="atendente" ${u.role !== 'admin' ? 'selected' : ''}>Atendente</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Administrador</option></select></td>
    <td><button class="btn sm ghost" data-act="u-conexoes" data-id="${u.id}" title="Em quais conexões ele vê conversa">${ic('phone', 'sm')}${conexoesDe(u)}</button></td>
    <td class="mut">${u.last_login ? fdt(u.last_login) : 'nunca entrou'}</td>
    <td><label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" data-uid="${u.id}" data-k="ativo" ${u.ativo ? 'checked' : ''}><span></span></span><span class="hint">${u.ativo ? 'Ativo' : 'Desativado'}</span></label></td>
    <td style="text-align:right;white-space:nowrap"><button class="btn sm ghost" data-act="u-pass" data-id="${u.id}" data-name="${esc(u.nome || u.username)}">${ic('shield', 'sm')}Nova senha</button> <button class="btn sm ghost icon" data-act="u-del" data-id="${u.id}" data-name="${esc(u.nome || u.username)}" aria-label="Excluir">${ic('trash', 'sm')}</button></td></tr>`).join('')}</tbody></table></div>
  <div class="card" style="margin-top:14px"><h3>${ic('headset', 'sm')}O que o atendente vê</h3><p class="mut" style="margin:6px 0 0">Só <b>Atendimento</b>, <b>Conversas</b> e <b>Minha conta</b>. Ele assume, responde, finaliza e transfere conversas, aprova sugestões da IA e usa as respostas rápidas. Campanhas, números, contatos, configurações e a IA ficam só com o administrador. Desativar ou trocar a senha derruba a sessão na hora.</p></div>
  <div class="card" style="margin-top:14px"><h3>${ic('phone', 'sm')}Conexões por pessoa</h3><p class="mut" style="margin:6px 0 0">Por padrão todo mundo vê a fila inteira. Se alguém só deve cuidar de um WhatsApp específico (ex.: cada atendente com o próprio número), use o botão <b>Conexões</b> na linha dela e marque só aquele(s) — ela deixa de ver as conversas dos outros números, em qualquer tela (Atendimento, Conversas).</p></div>
  <div class="card" style="margin-top:14px"><h3>${ic('chart', 'sm')}Quanto tempo cada um demora pra responder</h3><p class="mut" style="margin:6px 0 0">Tempo médio de resposta, mensagens e conversas finalizadas por pessoa: isso fica no <a href="#" data-act="u-resultados">painel de Resultados</a>, não aqui — aqui é só o que está acontecendo agora.</p></div>`;
};
AFTER.equipe = () => {
  $$('[data-uid]').forEach(el => el.onchange = guard(async () => { const b = { [el.dataset.k]: el.type === 'checkbox' ? el.checked : el.value };
    try { await PATCH('/users/' + el.dataset.uid, b); toast('Salvo'); } finally { render(true); } }));
};
Object.assign(ACT, {
  'u-new': () => {
    const m = openModal('Novo usuário', `<div class="grid2"><div class="field"><label for="un_n">Nome</label><input class="in" id="un_n" placeholder="Rubia Araújo"></div>
      <div class="field"><label for="un_u">Usuário (login)</label><input class="in" id="un_u" placeholder="rubia" autocapitalize="off"></div></div>
      <div class="grid2"><div class="field"><label for="un_p">Senha (mín. 8)</label><input class="in" id="un_p" type="text" value="${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}"><span class="hint">Anote e passe para a pessoa.</span></div>
      <div class="field"><label for="un_r">Papel</label><select class="in" id="un_r"><option value="atendente">Atendente</option><option value="admin">Administrador</option></select></div></div>`,
      `<button class="btn ghost" data-act="close">Cancelar</button><button class="btn pri" id="un_ok">Criar</button>`);
    $('#un_n', m).oninput = e => { if (!$('#un_u').dataset.touched) $('#un_u').value = e.target.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim().split(/\s+/)[0] || ''; };
    $('#un_u', m).oninput = e => { e.target.dataset.touched = 1; };
    $('#un_ok', m).onclick = guard(async () => { const b = { nome: $('#un_n').value, username: $('#un_u').value, password: $('#un_p').value, role: $('#un_r').value };
      await POST('/users', b); closeModal(); toast('Usuário criado'); render();
      copyText(`ZapFlow — acesso\nEndereço: ${location.origin}\nUsuário: ${b.username}\nSenha: ${b.password}`); });
  },
  'u-pass': e => {
    const m = openModal('Nova senha — ' + esc(e.dataset.name), `<div class="field"><label for="up_p">Nova senha (mín. 8)</label><input class="in" id="up_p" type="text" value="${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}"><span class="hint">A pessoa sai do sistema e entra com a senha nova.</span></div>`,
      `<button class="btn ghost" data-act="close">Cancelar</button><button class="btn pri" id="up_ok">Trocar</button>`);
    $('#up_ok', m).onclick = guard(async () => { await PATCH('/users/' + e.dataset.id, { password: $('#up_p').value }); closeModal(); toast('Senha trocada (copiada)'); copyText($('#up_p')?.value || ''); });
  },
  'u-del': guard(async e => { if (!(await confirmBox('Excluir usuário?', `Excluir <b>${esc(e.dataset.name)}</b>? Se quiser só bloquear o acesso, use o botão Ativo.`, 'Excluir'))) return; await DEL('/users/' + e.dataset.id); toast('Excluído'); render(); }),
  'u-conexoes': e => {
    const u = S.equipeUsers.find(x => x.id === +e.dataset.id); const insts = S.equipeInsts || [];
    const nomeCanal = c => c === 'instagram' ? 'Instagram' : c === 'messenger' ? 'Messenger' : 'WhatsApp';
    const m = openModal('Conexões — ' + esc(u.nome || u.username),
      `<p class="mut" style="margin:0 0 10px">Deixe tudo desmarcado pra ela ver a fila inteira, como hoje. Marque só algumas pra ela só ver (e atender) as conversas desses números — nas outras telas elas somem, como se não existissem pra ela.</p>
      ${insts.length ? `<div class="stack" style="gap:2px;max-height:300px;overflow:auto">${insts.map(i => `<label class="row nw" style="gap:10px;padding:7px 2px;cursor:pointer"><input type="checkbox" value="${i.id}" ${u.instances.includes(i.id) ? 'checked' : ''}><span class="grow">${esc(i.label)}</span><span class="hint">${nomeCanal(i.channel)}</span></label>`).join('')}</div>`
        : '<p class="hint">Nenhuma conexão cadastrada ainda.</p>'}`,
      `<button class="btn ghost" data-act="close">Cancelar</button><button class="btn pri" id="uc_ok">Salvar</button>`);
    $('#uc_ok', m).onclick = guard(async () => {
      const ids = $$('input[type=checkbox]', m).filter(c => c.checked).map(c => +c.value);
      await PATCH('/users/' + u.id, { instances: ids }); closeModal(); toast(ids.length ? 'Conexões salvas' : 'Voltou a ver tudo'); render(true);
    });
  },
  'u-resultados': e => { e.preventDefault(); go('resultados'); }
});

/* ================= MINHA CONTA ================= */
// passos do tutorial rápido (telinha "Minha conta" > Como usar)
const TUTORIAL_PASSOS = [
  ['headset', 'Atendimento', 'É onde você conversa com os clientes. Tem 3 abas: "Fila" (quem está esperando um humano), "Em atendimento" (quem já é seu) e "Com a IA" (a IA ainda está respondendo sozinha). Clique num nome pra abrir a conversa.'],
  ['chat', 'Conversas', 'Mostra todas as respostas que chegaram nos números, tipo uma caixa de entrada. Bom pra conferir algo rápido sem precisar assumir o atendimento.'],
  ['image', 'Foto de perfil', 'Em "Minha conta" você troca sua foto, que aparece na telinha de login antes de digitar a senha.']
];
PAGES.conta = async () => {
  $('#topact').innerHTML = '';
  return `<div class="card stack" style="max-width:520px"><h3>${ic('image', 'sm')}Foto de perfil</h3>
    <p class="mut" style="margin:0">Aparece na telinha "Quem está atendendo?" quando for entrar.</p>
    <div class="row" style="align-items:center;gap:14px">
      <button type="button" class="btn icon ghost" id="c_av" title="Trocar foto" style="width:72px;height:72px;border-radius:50%;padding:0;overflow:hidden;flex:none">${avatarHtml(S.nome || S.user, S.avatar_url, 'lp-av-md')}</button>
      <div class="stack" style="gap:6px"><button type="button" class="btn sm ghost" data-act="conta-foto">Trocar foto</button>${S.avatar_url ? `<button type="button" class="btn sm ghost" data-act="conta-foto-remover">Remover foto</button>` : ''}</div>
      <input type="file" id="c_avfile" hidden accept="image/jpeg,image/png,image/webp">
    </div>
  </div>
  <div class="card stack" style="max-width:520px"><h3>${ic('bolt', 'sm')}Como usar</h3>
    <p class="mut" style="margin:0">Um resumo rápido de como funciona o sistema.</p>
    <div><button type="button" class="btn pri" data-act="conta-tutorial">Ver tutorial</button></div>
  </div>`;
};
AFTER.conta = () => {
  $('#c_av').onclick = () => $('#c_avfile').click();
  $('#c_avfile').onchange = guard(async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast('Envie uma foto em JPG, PNG ou WEBP', true);
    const r = await fetch('/api/me/avatar', { method: 'POST', headers: { 'Content-Type': f.type, Authorization: 'Bearer ' + TOKEN }, body: f });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Falha ao enviar a foto');
    S.avatar_url = d.avatar_url + '?v=' + Date.now(); toast('Foto atualizada'); render();
  });
};
Object.assign(ACT, {
  'conta-foto': () => $('#c_avfile').click(),
  'conta-foto-remover': guard(async () => { await POST('/me/avatar/remover'); S.avatar_url = ''; toast('Foto removida'); render(); }),
  'conta-tutorial': () => openModal('Como usar o ZapFlow', `<div class="stack" style="gap:16px">${TUTORIAL_PASSOS.map(([icn, titulo, txt]) => `
      <div class="row" style="gap:12px;align-items:flex-start">
        <div class="av" style="width:36px;height:36px;border-radius:10px;flex:none;background:rgba(255,255,255,.08)">${ic(icn, 'sm')}</div>
        <div><b>${esc(titulo)}</b><p class="mut" style="margin:2px 0 0">${esc(txt)}</p></div>
      </div>`).join('')}</div>`)
});

/* ================= ATENDIMENTO ================= */
S.atGerando = new Set();   // conversas com "Gerar sugestão" clicado na lista, esperando a resposta
Object.assign(S, { atAba: 'todas', atSel: null, atQ: '', atRows: [], atTpl: null, atMeus: null });
const AT_TABS = [['todas', 'Todas'], ['fila', 'Fila'], ['atendendo', 'Em atendimento'], ['ia', 'Com a IA'], ['finalizados', 'Finalizados']];
// histórico antigo (Evolution): só busca quando a conversa é ABERTA, uma vez — nunca nas
// atualizações automáticas de 15 em 15s, senão martela a Evolution sem parar e trava tudo.
const atHistFeito = new Set();
const atKey = r => r.instance_id + '|' + r.phone;
const ago = ts => { const m = Math.max(0, Math.round((Date.now() - ts) / 60e3)); return m < 1 ? 'agora' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : '') : Math.floor(m / 1440) + 'd'; };
// painel de contato: fechado por padrão (abre no botão ⓘ do cabeçalho) e lembra a escolha
const atInfoAberto = () => ls.get('zf_atinfo') === '1';
const AT_VAZIO = `<div class="atvazio"><div class="atvazio-ic">${ic('chat')}</div><b>Selecione um atendimento</b><span>Quem está esperando aparece primeiro na fila, com o tempo de espera.</span></div>`;
const waitCls = ts => { const m = (Date.now() - ts) / 60e3; return m > 15 ? 'err' : m > 5 ? 'wait' : 'ok'; };
PAGES.atendimento = async () => {
  if (!S.iaNome) api('/ia/nome').then(c => { S.iaNome = c.nome; }).catch(() => {});
  $('#topact').innerHTML = `<input class="in" id="atq" placeholder="Buscar nome ou número" value="${esc(S.atQ)}" style="width:220px">`
    + (S.role === 'admin' ? `<button class="btn sm ghost" data-act="at-simular" title="A IA manda mensagem como se fosse um cliente, para você treinar com a sugestão de resposta">${ic('bot', 'sm')}Simular cliente</button>` : '');
  return `<div class="atd${S.atSel ? ' sel' : ''}${atInfoAberto() ? ' info' : ''}" id="atd"><div class="atl"><div class="attabs" id="attabs"></div><div class="lst" id="atlist"></div></div><div class="thread" id="atthread">${AT_VAZIO}</div><aside class="atside" id="atside"></aside></div>`;
};
AFTER.atendimento = () => { $('#atq').oninput = e => { S.atQ = e.target.value; atDrawList(); }; hscroll($('#attabs')); atRefresh(); if (S.atSel) atLoad(true); };
/* fileiras com overflow-x (como as abas Fila/Em atendimento/Com a IA): dá pra arrastar
   com o mouse e a roda do mouse também rola pro lado (sem isso só dava pra ver a 1ª e a última).
   A tela de Atendimento recria o #attabs do zero a cada visita (innerHTML da página inteira),
   então hscroll() era chamada de novo pra um elemento NOVO (sem o "_hs" do antigo) — e os
   listeners de 'pointermove'/'pointerup' registrados em `window` (não no elemento) nunca eram
   removidos quando o elemento antigo morria: a cada visita à tela sobravam mais dois listeners
   globais presos num elemento órfão, piorando a cada ida e volta na navegação (bug corrigido em
   dez/2026). Agora o pointermove/pointerup fica UMA VEZ só, fora da função, operando sobre uma
   referência ao elemento "ativo" no momento — e o ResizeObserver antigo é desconectado antes de
   criar um novo. */
let _hsAtivo = null;
window.addEventListener('pointermove', e => {
  if (!_hsAtivo) return; const dx = e.clientX - _hsAtivo.sx; if (Math.abs(dx) > 3) _hsAtivo.moved = true; _hsAtivo.el.scrollLeft = _hsAtivo.sl - dx;
});
window.addEventListener('pointerup', () => { if (_hsAtivo) _hsAtivo.down = false; });
function hscroll(el) {
  if (!el) return;
  if (el._hsRO) el._hsRO.disconnect();   // elemento reaproveitado (mesmo id, DOM recriado): tira o observer antigo antes de criar outro
  const upd = () => el.classList.toggle('semmais', el.scrollWidth <= el.clientWidth + 2 || el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
  el._hsRO = new ResizeObserver(upd); el._hsRO.observe(el);
  setTimeout(upd, 50);
  if (el._hs) return; el._hs = true;   // listeners do próprio elemento: só uma vez por elemento mesmo
  el.addEventListener('wheel', e => { if (el.scrollWidth <= el.clientWidth) return; if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  const estado = { el, down: false, moved: false, sx: 0, sl: 0 };
  el.addEventListener('pointerdown', e => { estado.down = true; estado.moved = false; estado.sx = e.clientX; estado.sl = el.scrollLeft; _hsAtivo = estado; });
  el.addEventListener('click', e => { if (estado.moved) { e.stopPropagation(); e.preventDefault(); estado.moved = false; } }, true);
  el.addEventListener('scroll', upd);
}
const atRefresh = guard(async () => {
  const d = await api('/atendimento?aba=' + S.atAba); if (S.page !== 'atendimento') return; S.atRows = d.rows;
  $('#attabs').innerHTML = AT_TABS.map(([k, l]) => `<button type="button" class="${S.atAba === k ? 'on' : ''}" data-act="at-aba" data-id="${k}">${l}<span class="n">${k === 'todas' ? d.counts.fila + d.counts.atendendo + d.counts.ia + d.counts.finalizados : d.counts[k]}</span></button>`).join('');
  atDrawList(); atBadge(d.counts);
});
function atDrawList() {
  const el = $('#atlist'); if (!el) return; const qq = S.atQ.trim().toLowerCase(), qd = qq.replace(/\D/g, '');
  if (S.atMeus === null) S.atMeus = S.role !== 'admin';
  const meus = S.atAba === 'atendendo' && S.atMeus;
  const rows = S.atRows.filter(r => (!qq || (r.name || '').toLowerCase().includes(qq) || (qd && r.phone.includes(qd))) && (!meus || r.responsavel === S.user));
  // na aba Todas, um jeito manual de garantir que a lista está com as conversas e mensagens
  // de agora — o dono reclamou de não ver mensagem de hoje ali e ficar sem saber se é porque
  // não chegou ainda ou se é só a tela que não atualizou sozinha.
  const chip = S.atAba === 'atendendo'
    ? `<div class="row" style="padding:10px 12px;border-bottom:1px solid var(--edge)"><label class="chip ${meus ? 'on' : ''}"><input type="checkbox" data-act="at-meus" ${meus ? 'checked' : ''}>Só os meus</label><button class="btn sm ghost" data-act="at-ia-todas" style="margin-left:auto" title="Devolve todas as conversas em atendimento para a IA">${ic('bot', 'sm')}Devolver todas à IA</button></div>`
    : S.atAba === 'todas'
      ? `<div class="row" style="padding:10px 12px;border-bottom:1px solid var(--edge)"><button type="button" class="btn sm ghost" data-act="at-atualizar" style="margin-left:auto" title="Recarrega a lista agora, pra garantir que as conversas e mensagens de hoje apareçam">${ic('refresh', 'sm')}Atualizar lista</button>${S.role === 'admin' ? `<button type="button" class="btn sm ghost" data-act="at-completar-hist-todas" title="Busca na Evolution o que estiver faltando em TODAS as conversas — útil se alguma ficou com contagem de mensagens menor do que deveria">${ic('download', 'sm')}Completar histórico de todas</button>` : ''}</div>`
      : '';
  const vazio = { fila: ['Ninguém esperando', 'Quando a IA pedir corretor, ou se ela estiver desligada, as conversas caem aqui.'], atendendo: ['Nenhum atendimento aberto', 'Clique em Assumir numa conversa da fila.'], ia: ['A IA não está atendendo ninguém', 'Ligue a Atendente IA para ela tocar as conversas novas.'], finalizados: ['Nada finalizado nos últimos 7 dias', ''], todas: ['Nenhuma conversa ainda', 'Quando alguém mandar mensagem, aparece aqui.'] }[S.atAba];
  el.innerHTML = chip + (rows.length ? rows.map(r => `<div class="conv ${S.atSel === atKey(r) ? 'on' : ''}" data-act="at-open" data-id="${esc(atKey(r))}">
    ${avatarDiv(r.instance_id, r.phone, r.name, r.channel, 'width:38px;height:38px;font-size:13px', r.unread ? '' : 'off')}
    <div class="grow" style="min-width:0"><div class="row nw"><span class="nm grow">${esc(r.name || who(r.channel, r.phone))}</span>${r.esperando ? `<span class="pill ${waitCls(r.espera_desde)}" title="esperando resposta">${ago(r.espera_desde)}</span>` : `<span class="hint mono">${fdt(r.last_ts)}</span>`}</div>
    <div class="tx">${r.last_dir === 'out' ? 'Você: ' : ''}${esc(r.last_text)}</div>
    <div class="row" style="gap:4px;margin-top:3px">${r.sugestao ? `<span class="tag sug" title="A IA deixou uma resposta pronta — abra a conversa pra revisar e mandar">${ic('bot', 'sm')}Sugestão pronta</span>` : r.analisando ? `<span class="tag pens" title="A IA está lendo a conversa e escrevendo uma sugestão"><i></i><i></i><i></i>IA escrevendo</span>` : (S.atGerando.has(atKey(r))) ? `<span class="tag pens"><i></i><i></i><i></i>IA escrevendo</span>` : (r.last_dir === 'in' && ['whatsapp', 'simulado'].includes(r.channel) && r.aba !== 'finalizados') ? `<button type="button" class="tag gersug" data-act="at-ger-sug" data-id="${esc(atKey(r))}" title="A IA lê a conversa e deixa uma resposta pronta — sem precisar abrir">${ic('bot', 'sm')}Gerar sugestão</button>` : ''}${S.atAba === 'todas' && r.aba ? `<span class="pill ${AT_PILL[r.aba][1]}" style="font-size:9.5px;padding:0 7px">${AT_PILL[r.aba][0]}</span>` : ''}${r.handoff ? '<span class="tag hot">pediu corretor</span>' : ''}${r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}<span class="hint">${r.channel === 'instagram' ? 'Instagram · ' : ''}${esc(r.instance_label)}${r.responsavel ? ' · ' + esc(r.responsavel) : ''}</span></div></div>
    ${r.unread ? '<span class="dot"></span>' : ''}</div>`).join('') : `<div class="empty" style="border:0"><b>${meus && S.atRows.length ? 'Nenhum atendimento seu' : vazio[0]}</b>${meus && S.atRows.length ? 'Desmarque “Só os meus” para ver os dos colegas.' : vazio[1]}</div>`);
  cuidarAvatares(el);
}
function atBadge(c) { const el = $('#nav [data-page="atendimento"] .cnt'); if (el) { el.textContent = c.aguardando; el.hidden = !c.aguardando; el.classList.toggle('alerta', !!(c.alertas && c.alertas.length)); } }
// aviso de demora: toca um som e mostra um aviso na tela quando alguém passa a esperar mais
// do que o configurado (Configurações → Atendimento) — funciona em qualquer tela do sistema,
// não só dentro da Fila, porque refreshUnread roda sempre que chega mensagem/atendimento muda.
let BEEP_CTX = null;
function beep() {
  try {
    BEEP_CTX = BEEP_CTX || new (window.AudioContext || window.webkitAudioContext)();
    const o = BEEP_CTX.createOscillator(), g = BEEP_CTX.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(BEEP_CTX.destination);
    g.gain.setValueAtTime(0.0001, BEEP_CTX.currentTime);
    g.gain.exponentialRampToValueAtTime(0.22, BEEP_CTX.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, BEEP_CTX.currentTime + 0.4);
    o.start(); o.stop(BEEP_CTX.currentTime + 0.42);
  } catch {}
}
function checarSla(c) {
  const atuais = new Set((c.alertas || []).map(a => a.instance_id + '|' + a.phone));
  const novos = (c.alertas || []).filter(a => !S.slaAlertados.has(a.instance_id + '|' + a.phone));
  S.slaAlertados = atuais;
  if (!novos.length || S.slaPrimeira) { S.slaPrimeira = false; return; }
  beep();
  toast(novos.length === 1 ? `${novos[0].name || who('whatsapp', novos[0].phone)} está esperando há mais de ${c.sla_alerta_min} min sem resposta` : `${novos.length} clientes esperando há mais de ${c.sla_alerta_min} min sem resposta`, true);
}
/* ---------------- "Perguntar à IA": chat do atendente com a IA ----------------
   Fica do lado da conversa (cada conversa tem o seu histórico, guardado neste navegador).
   A IA responde pro ATENDENTE — não manda nada pro cliente. Quando ela escreve uma mensagem
   pronta, aparece o botão "Usar na resposta", que só coloca o texto na caixa de mensagem. */
// Janela FLUTUANTE: o atendente arrasta pelo topo, muda o tamanho pelo canto, minimiza (vira
// uma barrinha que também dá pra arrastar) e fecha. Posição, tamanho e estado ficam salvos
// neste navegador. No celular ela abre em tela cheia (arrastar não faz sentido ali).
// estado: 'fechado' | 'aberto' | 'min'
S.atIaEstado = ({ '1': 'aberto', aberto: 'aberto', min: 'min' })[ls.get('zf_atia')] || 'fechado';
Object.defineProperty(S, 'atIaAberto', { get: () => S.atIaEstado === 'aberto', configurable: true });
const AT_IA_CHIPS = ['Resume essa conversa pra mim', 'O que esse cliente quer?', 'Escreve uma resposta pra última mensagem do cliente', 'Tem imóvel parecido com o que ele pediu?', 'Quais documentos ele precisa pra alugar?'];
const atIaChave = () => S.atSel ? 'zf_atia_' + S.atSel : '';
const atIaBusy = new Set(), atIaNovo = new Set();   // novo: chegou resposta com a janela minimizada
function atIaLer(k = atIaChave()) { if (!k) return []; try { return JSON.parse(ls.get(k) || '[]'); } catch { return []; } }
function atIaGravar(lista, k = atIaChave()) { if (k) ls.set(k, JSON.stringify(lista.slice(-30))); }
const atIaCel = () => matchMedia('(max-width:900px)').matches;
function atIaSetEstado(e) { S.atIaEstado = e; ls.set('zf_atia', e === 'fechado' ? '' : e); if (e === 'aberto') atIaNovo.delete(atIaChave()); atIaMontar(); }
// posição/tamanho guardados; sempre devolvidos pra dentro da tela (a janela do navegador pode ter diminuído)
function atIaGeo() {
  let g = {}; try { g = JSON.parse(ls.get('zf_atia_geo') || '{}'); } catch {}
  const W = innerWidth, H = innerHeight;
  const w = Math.max(320, Math.min(g.w || 400, W - 24)), h = Math.max(340, Math.min(g.h || Math.min(580, H - 140), H - 24));
  const x = Math.max(8, Math.min(g.x ?? (W - w - 28), W - w - 8)), y = Math.max(8, Math.min(g.y ?? 92, H - h - 8));
  const px = Math.max(8, Math.min(g.px ?? (W - 250), W - 120)), py = Math.max(8, Math.min(g.py ?? (H - 150), H - 56));
  return { w, h, x, y, px, py };
}
function atIaSalvarGeo(parcial) { let g = {}; try { g = JSON.parse(ls.get('zf_atia_geo') || '{}'); } catch {} ls.set('zf_atia_geo', JSON.stringify({ ...g, ...parcial })); }
function atIaPosicionar(el) {
  if (atIaCel()) { el.style.cssText = ''; return; }
  const g = atIaGeo();
  if (S.atIaEstado === 'min') Object.assign(el.style, { left: g.px + 'px', top: g.py + 'px', right: 'auto', width: '', height: '' });
  else Object.assign(el.style, { left: g.x + 'px', top: g.y + 'px', right: 'auto', width: g.w + 'px', height: g.h + 'px' });
}
// arrastar pela barra de cima (janela) ou pela barrinha inteira (minimizada). Um clique sem
// arrastar na barrinha minimizada abre a janela de novo.
function atIaArrastavel(el) {
  if (el._arrasta) return; el._arrasta = true;
  el.addEventListener('pointerdown', ev => {
    if (atIaCel() || ev.button !== 0) return;
    const alca = ev.target.closest('.atia-hd, .atia-minbar'); if (!alca || ev.target.closest('button:not(.atia-minbar), textarea, input')) return;
    const r = el.getBoundingClientRect(), dx = ev.clientX - r.left, dy = ev.clientY - r.top, x0 = ev.clientX, y0 = ev.clientY;
    let moveu = false;
    const mover = e => {
      if (!moveu && Math.hypot(e.clientX - x0, e.clientY - y0) < 4) return;
      moveu = true; el.classList.add('arrastando');
      const nx = Math.max(8, Math.min(e.clientX - dx, innerWidth - r.width - 8)), ny = Math.max(8, Math.min(e.clientY - dy, innerHeight - r.height - 8));
      el.style.left = nx + 'px'; el.style.top = ny + 'px';
    };
    const soltar = () => {
      removeEventListener('pointermove', mover); removeEventListener('pointerup', soltar); removeEventListener('pointercancel', soltar);
      el.classList.remove('arrastando');
      if (moveu) { const p = { x: parseFloat(el.style.left), y: parseFloat(el.style.top) }; atIaSalvarGeo(S.atIaEstado === 'min' ? { px: p.x, py: p.y } : p); el._acabouDeArrastar = Date.now(); }
    };
    addEventListener('pointermove', mover); addEventListener('pointerup', soltar); addEventListener('pointercancel', soltar);
  });
  // tamanho: o canto de baixo da janela (resize do CSS) — guarda quando a pessoa termina
  let t; new ResizeObserver(() => { if (S.atIaEstado !== 'aberto' || atIaCel() || el.hidden) return; clearTimeout(t); t = setTimeout(() => { const r = el.getBoundingClientRect(); if (r.width > 0) atIaSalvarGeo({ w: Math.round(r.width), h: Math.round(r.height) }); }, 300); }).observe(el);
}
addEventListener('resize', () => { const el = $('#atia'); if (el && !el.hidden) atIaPosicionar(el); });
function atIaMontar() {
  let el = $('#atia');
  if (!el) { el = document.createElement('aside'); el.className = 'atia'; el.id = 'atia'; el.hidden = true; el.setAttribute('aria-label', 'Perguntar à IA'); document.body.append(el); atIaArrastavel(el); }
  const visivel = S.page === 'atendimento' && !!S.atSel && S.atIaEstado !== 'fechado';
  el.hidden = !visivel;
  const min = S.atIaEstado === 'min', k = atIaChave();
  $$('.atia-bt').forEach(b => { b.classList.toggle('on', visivel); b.classList.toggle('novo', atIaNovo.has(k)); });
  if (!visivel) return;
  el.classList.toggle('min', min);
  const nome = S.atRows.find(r => atKey(r) === S.atSel)?.name || '';
  if (min) {
    // minimizada: barrinha com o nome da conversa e um pontinho se chegou resposta
    const novo = atIaNovo.has(k), ocupado = atIaBusy.has(k);
    el.dataset.conv = ''; el.dataset.modo = 'min';
    el.innerHTML = `<button type="button" class="atia-minbar" data-act="at-ia-restaurar" title="Abrir o chat com a IA (arraste pra mudar de lugar)"><span class="atia-ic">${ic('ask', 'sm')}</span><span class="grow" style="min-width:0;text-align:left"><b>Perguntar à IA</b><span class="hint">${ocupado ? 'pensando…' : novo ? 'resposta nova' : nome ? esc(nome) : 'minimizado'}</span></span>${novo ? '<i class="atia-dot"></i>' : ''}</button><button type="button" class="btn icon ghost sm" data-act="at-ia-fechar" title="Fechar" aria-label="Fechar">${ic('x', 'sm')}</button>`;
    atIaPosicionar(el); return;
  }
  if (el.dataset.modo === 'aberto' && el.dataset.conv === S.atSel) { atIaDesenhar(); atIaPosicionar(el); return; }   // mesma conversa: só os balões
  el.dataset.conv = S.atSel; el.dataset.modo = 'aberto';
  el.innerHTML = `<div class="atia-hd" title="Arraste pra mudar de lugar"><span class="atia-ic">${ic('ask')}</span><div class="grow" style="min-width:0"><b>Perguntar à IA</b><div class="hint">sobre a conversa${nome ? ' com ' + esc(nome) : ''} · o cliente não vê nada daqui</div></div>
    <button type="button" class="btn icon ghost sm" data-act="at-ia-limpar" title="Apagar esse chat e começar de novo" aria-label="Limpar chat">${ic('trash', 'sm')}</button>
    <button type="button" class="btn icon ghost sm atia-minbt" data-act="at-ia-minimizar" title="Minimizar" aria-label="Minimizar"><span class="atia-traco"></span></button>
    <button type="button" class="btn icon ghost sm" data-act="at-ia-fechar" title="Fechar" aria-label="Fechar">${ic('x', 'sm')}</button></div>
    <div class="atia-msgs" id="atiamsgs"></div>
    <form id="atiaf"><textarea class="in" id="atiat" rows="1" placeholder="Pergunte sobre essa conversa…" aria-label="Pergunta para a IA"></textarea><button class="btn pri icon" title="Perguntar (Enter)" aria-label="Perguntar">${ic('send')}</button></form>`;
  const ta = $('#atiat', el); const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
  ta.oninput = fit;
  ta.onkeydown = ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); $('#atiaf', el).requestSubmit(); } else if (ev.key === 'Escape') atIaSetEstado('min'); };
  $('#atiaf', el).onsubmit = ev => { ev.preventDefault(); const t = ta.value.trim(); if (!t) return; ta.value = ''; fit(); atIaPerguntar(t); };
  atIaPosicionar(el);
  atIaDesenhar();
  if (!atIaCel()) setTimeout(() => ta.focus(), 50);
}
// texto da IA: escapa tudo e só deixa quebra de linha e *negrito* do WhatsApp
const atIaTxt = t => esc(t).replace(/\*([^*\n]{1,80})\*/g, '<b>$1</b>');
function atIaDesenhar() {
  const box = $('#atiamsgs'); if (!box) return;
  const k = atIaChave(), lista = atIaLer(k), ocupado = atIaBusy.has(k);
  if (!lista.length && !ocupado) {
    box.innerHTML = `<div class="atia-vazio"><b>Tire dúvidas sem sair da conversa</b><span>A IA lê a conversa com o cliente, as regras da imobiliária e consulta os imóveis. Ela responde só pra você — e quando escrever uma mensagem pronta, é só clicar em <b>Usar na resposta</b>.</span>
      <div class="atia-chips">${AT_IA_CHIPS.map((c, n) => `<button type="button" class="chip" data-act="at-ia-chip" data-n="${n}">${esc(c)}</button>`).join('')}</div></div>`;
    return;
  }
  box.innerHTML = lista.map((m, n) => m.role === 'user'
    ? `<div class="atia-b eu">${atIaTxt(m.content)}</div>`
    : m.role === 'erro'
      ? `<div class="atia-b erro">${ic('info', 'sm')} ${esc(m.content)}</div>`
      : `<div class="atia-b ia">${m.content ? `<div>${atIaTxt(m.content)}</div>` : ''}${m.mensagem ? `<div class="atia-pronta"><div class="atia-pronta-h">${ic('chat', 'sm')}Mensagem pronta pro cliente</div><div class="atia-pronta-t">${esc(m.mensagem)}</div><div class="atia-pronta-a"><button type="button" class="btn sm ghost" data-act="at-ia-copiar" data-n="${n}">${ic('copy', 'sm')}Copiar</button><button type="button" class="btn sm pri" data-act="at-ia-usar" data-n="${n}">${ic('edit', 'sm')}Usar na resposta</button></div></div>` : ''}${m.consultas && m.consultas.length ? `<div class="hint atia-cons">consultou: ${m.consultas.map(c => c === 'buscar_imoveis' ? 'imóveis disponíveis' : c === 'detalhe_imovel' ? 'detalhes do imóvel' : c).join(', ')}</div>` : ''}</div>`).join('')
    + (ocupado ? `<div class="atia-b ia pensando"><span class="dots"><i></i><i></i><i></i></span> lendo a conversa…</div>` : '');
  box.scrollTop = box.scrollHeight;
}
async function atIaPerguntar(texto) {
  const k = atIaChave(); if (!k || atIaBusy.has(k)) return;
  const [iid, phone] = S.atSel.split('|');
  const lista = atIaLer(k); lista.push({ role: 'user', content: texto.slice(0, 2000) }); atIaGravar(lista, k);
  atIaBusy.add(k); atIaDesenhar();
  // vai pro servidor o que a IA precisa pra continuar o assunto (a mensagem pronta volta junto)
  const historico = lista.filter(m => m.role === 'user' || m.role === 'assistant').slice(-16)
    .map(m => ({ role: m.role, content: m.role === 'assistant' && m.mensagem ? `${m.content || ''}\n---MENSAGEM---\n${m.mensagem}\n---FIM---`.trim() : m.content }));
  try {
    const r = await POST(`/atendimento/${iid}/${phone}/assistente`, { mensagens: historico });
    const l2 = atIaLer(k); l2.push({ role: 'assistant', content: r.texto || '', mensagem: r.mensagem || null, consultas: r.consultas || [] }); atIaGravar(l2, k);
  } catch (err) {
    const l2 = atIaLer(k); l2.push({ role: 'erro', content: err.message || 'Não consegui falar com a IA agora' }); atIaGravar(l2, k);
  } finally {
    atIaBusy.delete(k);
    if (atIaChave() !== k || S.atIaEstado !== 'aberto') atIaNovo.add(k);
    if (atIaChave() === k) { if (S.atIaEstado === 'aberto') atIaDesenhar(); else atIaMontar(); }   // a pessoa pode ter trocado de conversa no meio
  }
}
async function copiarTexto(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch { const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.append(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok; }
}

// Card "pensando": o dono pediu pra mostrar algo subindo até 100%, tipo "entendido", enquanto
// a IA lê a conversa inteira — sem isso não dava pra saber se ela estava mesmo processando
// tudo ou se ia responder de qualquer jeito. É só visual (a chamada pro modelo é uma só, não
// dá pra saber o progresso real) — sobe rápido no começo e desacelera perto de 96%, e quando
// a resposta de verdade chega, pisca "100% Entendido ✓" por um instante antes de mostrar o
// resultado (sugestão pronta, ou o aviso de que não tem nenhuma).
const pensandoHtml = texto => `<div class="atsug pensando"><div class="pens-top"><span class="dots"><i></i><i></i><i></i></span><span class="grow"><b>${esc(S.iaNome || 'A IA')}</b> está ${texto}…</span><span class="pct">0%</span></div><div class="barra"><i style="width:0%"></i></div></div>`;
function sugBarraParar(el) { if (el?._pensTimer) { clearInterval(el._pensTimer); el._pensTimer = null; } }
function sugBarraIniciar(el, continuar = false) {
  if (!el) return; sugBarraParar(el);
  // "continuar": já estava pensando e só o texto do card mudou (ex.: o botão mostrou "escrevendo
  // outra sugestão" e o servidor avisou "escrevendo uma sugestão") — a barra segue de onde
  // estava, em vez de voltar pro 0% no meio da análise.
  const t0 = (continuar && el._pensT0) || Date.now(); el._pensT0 = t0; const atualizar = () => {
    const p = Math.min(96, Math.round(100 * (1 - Math.exp(-(Date.now() - t0) / 9000))));
    const bar = el.querySelector('.barra i'), pct = el.querySelector('.pct');
    if (bar) bar.style.width = p + '%'; if (pct) pct.textContent = p + '%';
  };
  atualizar(); el._pensTimer = setInterval(atualizar, 250);
}
// desenha o card da sugestão (ou troca pra ele) cuidando da barra de progresso: se estava
// "pensando" e agora já tem uma resposta de verdade, pisca "Entendido" antes de trocar.
function sugRender(el, html, pensando) {
  if (!el) return;
  if (el._html === html) { if (pensando && !el._pensTimer) sugBarraIniciar(el); return; }
  const tok = (el._sugTok = (el._sugTok || 0) + 1);
  const eraPensando = !!el._pensTimer;
  sugBarraParar(el);
  const aplicar = () => { if (el._sugTok !== tok) return; el.innerHTML = html; el._html = html; if (pensando) sugBarraIniciar(el, eraPensando); };
  if (eraPensando && !pensando) {
    el.innerHTML = `<div class="atsug pensando ok"><div class="pens-top"><span class="dots ok"><i></i><i></i><i></i></span><span class="grow">Entendido ✓</span><span class="pct">100%</span></div><div class="barra"><i style="width:100%"></i></div></div>`;
    el._html = null; setTimeout(aplicar, 450);
  } else aplicar();
}
const atLoad = guard(async (scroll = true) => {
  if (!S.atSel) return; const key = S.atSel; const [iid, phone] = key.split('|');
  const [th, d] = await Promise.all([api(`/conversations/${iid}/${phone}`), api(`/atendimento/${iid}/${phone}`)]);
  if (S.page !== 'atendimento' || S.atSel !== key) return;
  const box = $('#atthread'); const ms0 = $('#atmsgs'); const atBottom = !ms0 || ms0.scrollHeight - ms0.scrollTop - ms0.clientHeight < 80;
  const sim = th.channel === 'simulado'; S.atSim = sim;
  const id = esc(key); const nm = sim ? 'Cliente' : (th.name || who(th.channel, phone));
  const sub = th.channel === 'instagram' ? 'Instagram · ' + esc(th.instance_label) : sim ? 'Treino — ninguém de verdade vê esta conversa' : esc(fphone(phone)) + ' · ' + esc(th.instance_label);
  const hd = `<button type="button" class="btn icon ghost sm atback" data-act="at-voltar" title="Voltar para a lista" aria-label="Voltar">${ic('back')}</button>
    ${sim ? `<div class="av">${esc(initials(nm))}</div>` : avatarDiv(iid, phone, nm, th.channel)}
    <div class="athd-nm"><div class="athd-l1"><b>${esc(nm)}</b>${sim ? '<span class="tag hot">simulação</span>' : histTag(d)}</div><div class="athd-l2">${atStatus(d)}<span class="ell">${sub}</span></div></div>
    <div class="athd-acts">${sim || th.channel !== 'whatsapp' ? '' : `<button type="button" class="btn icon ghost sm" data-act="at-forcar-hist" data-id="${id}" title="Buscar de novo o histórico antigo dessa conversa na Evolution" aria-label="Forçar busca de histórico">${ic('download', 'sm')}</button><button type="button" class="btn icon ghost sm" data-act="at-importar-hist" data-id="${id}" data-nome="${esc(nm)}" title="Importar conversas antigas de antes de conectar aqui, a partir do arquivo que o WhatsApp exporta" aria-label="Importar histórico antigo">${ic('upload', 'sm')}</button>`}${atAcoes(d, id, th.channel)}<button type="button" class="btn icon ghost sm atia-bt${S.atIaEstado !== 'fechado' ? ' on' : ''}${atIaNovo.has(atIaChave()) ? ' novo' : ''}" data-act="at-ia-chat" title="Perguntar à IA sobre essa conversa" aria-label="Perguntar à IA">${ic('ask')}</button><button type="button" class="btn icon ghost sm atinfo-bt${atInfoAberto() ? ' on' : ''}" data-act="at-info" title="Informações do contato" aria-label="Informações do contato">${ic('info')}</button></div>`;
  const lastInIdx = th.messages.reduce((acc, m, i) => m.dir === 'in' ? i : acc, -1);
  const bub = (m, an) => `<div class="bub ${m.dir}${an ? ' analisando' : ''}">${an ? `<span class="tagan">${ic('bot', 'sm')}Analisando</span>` : ''}${msgBody(m)}<small>${fdt(m.ts)}${m.ts_envio && (m.ts - m.ts_envio) > 300e3 ? ` · escrito ${fdt(m.ts_envio)}` : ''}${ackTicks(m, th.channel)}</small></div>`;
  // junta com as mais antigas já carregadas rolando pra cima (se tiver), tirando qualquer
  // uma que já apareça na janela recente (pode acontecer se chegou mensagem nova nesse meio-tempo)
  const older = atOlder.get(key);
  const idsRecentes = new Set(th.messages.map(m => m.id));
  const antigasHtml = older ? older.msgs.filter(m => !idsRecentes.has(m.id)).map(m => bub(m, false)).join('') : '';
  const topoHtml = older?.fim ? '<div class="hint" style="text-align:center;padding:8px 0">Início da conversa</div>' : '';
  const msgs = th.messages.length || antigasHtml
    ? topoHtml + antigasHtml + th.messages.map((m, i) => bub(m, d.analisando && i === lastInIdx)).join('')
    : '<div class="hint" style="margin:auto">Nenhuma mensagem ainda.</div>';
  const menorId = Math.min(...(older?.msgs || []).map(m => m.id), ...th.messages.map(m => m.id), Infinity);
  // sugestão da IA: enquanto ela pensa, uma barrinha azul; quando fica pronta, um cartão
  // verde logo acima do campo de texto, com Enviar / Editar. Quando NÃO tem sugestão pendente
  // (e ela não está analisando agora), antes ficava tudo em branco — o dono reclamou que
  // "não dava sugestão, não dava nada": agora mostra o motivo (se tiver um registrado) e um
  // botão pra forçar a IA a analisar a conversa inteira de novo na hora, sem esperar.
  const ianm = esc(S.iaNome || 'A IA');
  const podeForcar = sim || th.channel === 'whatsapp';
  const semSugMotivo = d.ia.porClique ? 'Clique pra IA ler a conversa e sugerir uma resposta' : !d.ia.ativa ? 'IA desligada para este número' : d.ia.sugerindo ? 'Nenhuma sugestão pendente agora — chega uma nova quando o cliente escrever' : d.ia.handoff ? 'A IA parou: ' + esc(d.ia.motivo || 'pediu corretor') : d.ia.pausada ? 'IA pausada até ' + fdt(d.ia.ate) : 'Nenhuma sugestão pendente agora';
  const entendendo = !d.analisando && !d.sugestao && S.atEntendendo?.has(key);
  const sug = (d.analisando || entendendo)
    ? pensandoHtml(entendendo ? 'entendendo a conversa' : 'escrevendo uma sugestão')
    : d.sugestao
      ? `<div class="atsug pronta"><div class="atsug-h">${ic('bot', 'sm')}<b>Sugestão de ${ianm}</b><span class="hint">revise antes de mandar</span></div><div class="sugtxt">${esc(d.sugestao.texto)}</div><div class="atsug-a"><button type="button" class="btn sm ghost" data-act="at-sug-cancelar" data-id="${d.sugestao.id}" title="Descartar essa sugestão (não manda nada)">${ic('trash', 'sm')}Cancelar</button><button type="button" class="btn sm ghost" data-act="at-forcar-sug" data-id="${id}" data-outra="1" title="A IA relê a conversa inteira e escreve outra resposta no lugar dessa">${ic('refresh', 'sm')}Gerar outra</button><button type="button" class="btn sm ghost" data-act="at-usar-sug">${ic('edit', 'sm')}Editar</button><button type="button" class="btn sm pri" data-act="at-sug-enviar">${ic('send', 'sm')}Enviar sugestão</button></div></div>`
      : podeForcar && (th.messages || []).slice(-1)[0]?.dir === 'out'
        ? `<div class="atsug vazia"><span class="hint grow">A última mensagem é da equipe — quando o cliente responder, dá pra pedir uma sugestão</span></div>`
      : podeForcar
        ? `<div class="atsug vazia"><span class="hint grow">${semSugMotivo}</span><button type="button" class="btn sm ghost" data-act="at-forcar-sug" data-id="${id}">${ic('bot', 'sm')}Gerar sugestão</button></div>`
        : '';
  S.atSug = d.sugestao?.texto || ''; S.atSugId = d.sugestao?.id || null;
  $('#atd')?.classList.add('sel');
  if (box.dataset.conv === key && $('#atf')) {        // mesma conversa: atualiza sem mexer na caixa de texto
    // só troca o que mudou: redesenhar tudo a cada aviso do servidor fazia a tela piscar
    // (a animação do cartão da sugestão recomeçava várias vezes enquanto a IA pensava)
    const troca = (el, html) => { if (el && el._html !== html) { el.innerHTML = html; el._html = html; } };
    if (!$('#atthread .atmenu:not([hidden])')) { const antes = $('#atthread .hd')?._html; troca($('#atthread .hd'), hd); if (antes !== hd) cuidarAvatares($('#atthread .hd')); }
    troca($('#atmsgs'), msgs); sugRender($('#atsugbox'), sug, d.analisando || entendendo);
  } else {
    box.dataset.conv = key; S.atAnexo = null; if (S.atRec) atMicParar(true);
    // abriu essa conversa agora — aproveita e já busca na Evolution se tem histórico antigo
    // (sem travar a abertura: roda por trás, e se achar algo novo, recarrega sozinho).
    // só faz sentido pra WhatsApp de verdade — Instagram/Messenger não passam pela Evolution
    // (e "simulado" nem existe lá), então nem tenta: seria só uma chamada fadada a dar erro.
    if (!sim && th.channel === 'whatsapp' && !atHistFeito.has(key)) {
      atHistFeito.add(key);
      POST(`/atendimento/${iid}/${phone}/historico`).then(r => { if (r?.novas && S.atSel === key) atLoad(false); }).catch(() => {});
    }
    box.innerHTML = `<div class="hd">${hd}</div><div class="msgs" id="atmsgs">${msgs}</div><div class="atbaixo"><div id="atsugbox">${sug}</div><div class="atqr" id="atqr" hidden></div><div class="atanexo" id="atanexo" hidden></div>
    <div class="atgrav" id="atgrav" hidden><button type="button" class="btn icon ghost sm" data-act="at-mic-cancelar" title="Cancelar gravação" aria-label="Cancelar">${ic('trash', 'sm')}</button><span class="atgrav-dot"></span><span class="mono" id="atgravt">0:00</span><span class="hint grow">Gravando áudio…</span><button type="button" class="btn pri icon sm" data-act="at-mic-parar" title="Enviar áudio" aria-label="Enviar áudio">${ic('send', 'sm')}</button></div>
    <form id="atf"><input type="file" id="atfile" hidden accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"><button type="button" class="btn icon ghost" data-act="at-anexar" title="Anexar foto, vídeo ou arquivo" aria-label="Anexar arquivo">${ic('clip')}</button><textarea class="in" id="att" rows="1" placeholder="Escreva uma mensagem…" title="Dica: digite / para usar uma resposta pronta"></textarea><button type="button" class="btn icon ghost" data-act="at-mic" title="Gravar áudio" aria-label="Gravar áudio">${ic('mic')}</button><button class="btn pri atsend" title="Enviar (Enter)" aria-label="Enviar">${ic('send')}<span class="btx">Enviar</span></button></form></div>`;
    $('#atthread .hd')._html = hd; $('#atmsgs')._html = msgs; $('#atsugbox')._html = sug; cuidarAvatares($('#atthread .hd'));
    if (d.analisando || entendendo) sugBarraIniciar($('#atsugbox'));
    $('#atmsgs').onscroll = guard(async e => {
      const el = e.target; if (el.scrollTop > 40) return;
      const o = atOlder.get(key) || { msgs: [], fim: false, loading: false };
      if (o.fim || o.loading || S.atSel !== key) return;
      o.loading = true; atOlder.set(key, o);
      const alvo = Math.min(...o.msgs.map(m => m.id), ...th.messages.map(m => m.id), Infinity);
      try {
        const r = await api(`/conversations/${iid}/${phone}?antes_id=${alvo}`);
        const novasIds = new Set(o.msgs.map(m => m.id));
        o.msgs = [...r.messages.filter(m => !novasIds.has(m.id)), ...o.msgs];
        if (r.fim || !r.messages.length) o.fim = true;
      } catch {} finally { o.loading = false; atOlder.set(key, o);
        if (S.atSel === key && box.dataset.conv === key) { const before = el.scrollHeight; atLoad(false); requestAnimationFrame(() => { el.scrollTop += el.scrollHeight - before; }); }
      }
    });
    atIaMontar();   // o chat "Perguntar à IA" acompanha a conversa aberta (cada conversa tem o seu)
    const ta = $('#att'); const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; }; fit();
    ta.oninput = () => { fit(); atQuick(); };
    ta.onkeydown = e => { const pop = $('#atqr'); if (!pop.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) { e.preventDefault(); atQuickKey(e.key); return; } if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); $('#atf').requestSubmit(); } };
    $('#atfile').onchange = guard(async () => {
      const f = $('#atfile').files[0]; $('#atfile').value = ''; if (!f) return;
      if (f.size > 60e6) return toast('Esse arquivo passa de 60MB', true);
      const tipoChute = /^image\//.test(f.type) ? 'image' : /^video\//.test(f.type) ? 'video' : /^audio\//.test(f.type) ? 'audio' : 'document';
      S.atAnexo = { nome: f.name, tipo: tipoChute, enviando: true }; atAnexoRender();
      try { const r = await upload(f); S.atAnexo = { url: r.url, mimetype: r.mimetype || f.type, nome: f.name, tipo: r.type || tipoChute }; }
      catch (e) { S.atAnexo = null; atAnexoRender(); throw e; }
      atAnexoRender();
    });
    $('#atf').onsubmit = guard(async e => { e.preventDefault(); const t = ta.value.trim(); const anexo = S.atAnexo;
      if (!t && !anexo) return; if (anexo?.enviando) return toast('Espera o anexo terminar de enviar', true);
      ta.value = ''; fit(); S.atAnexo = null; atAnexoRender();
      // texto que veio do "Editar" da sugestão: manda aprovando a sugestão (com o texto editado),
      // pra visita que ela tinha reservado valer. Se ela já não estiver mais pendente, manda normal.
      const ed = S.atSugEdit; S.atSugEdit = null;
      try {
        let foi = false;
        if (ed && ed.conv === key && !anexo) { try { await POST(`/ia/sugestoes/${ed.id}/aprovar`, { texto: t }); foi = true; } catch (err) { if (!/não está mais pendente/i.test(err.message || '')) throw err; } }
        if (!foi) await POST(`/conversations/${iid}/${phone}`, { text: t, ...(anexo ? { anexo: { url: anexo.url, tipo: anexo.tipo, mimetype: anexo.mimetype, nome: anexo.nome } } : {}) });
      }
      catch (err) { ta.value = t; fit(); S.atAnexo = anexo; atAnexoRender(); S.atSugEdit = ed; throw err; }
      if (S.atAba !== 'atendendo' && S.atAba !== 'todas') { S.atAba = 'atendendo'; toast('Você assumiu este atendimento'); } atRefresh(); atLoad(); });
    scroll = true;
  }
  const ms = $('#atmsgs'); if (scroll || atBottom) ms.scrollTop = ms.scrollHeight;
  if (!typing($('#atside'))) atSide(d, th, phone);
  $$('#atlist .conv').forEach(c => c.classList.toggle('on', c.dataset.id === S.atSel)); refreshUnread();
});
function atStatus(d) {
  return d.status === 'em_atendimento' ? `<span class="pill ok">Em atendimento${d.responsavel ? ' · ' + esc(d.responsavel) : ''}</span>` : d.status === 'finalizado' ? '<span class="pill off">Finalizado</span>' : d.aba === 'ia' ? '<span class="pill ok run">IA atendendo</span>' : d.ia.handoff ? '<span class="pill err">Pediu corretor</span>' : '<span class="pill wait">Na fila</span>';
}
// quanto do histórico antigo dessa conversa (o que a Evolution guarda de antes de conectar
// aqui) já está salvo no ZapFlow — só aparece quando dá pra saber o total (depende da
// versão da Evolution do cliente); com 100% some sozinho, não tem mais o que buscar.
function histTag(d) {
  const h = d.historico;
  if (!h || h.percentual == null || h.percentual >= 100) return '';
  return `<span class="tag hist" title="${esc(String(h.total))} mensagens antigas encontradas na Evolution — ${h.percentual}% já estão salvas aqui">${ic('download', 'sm')}${h.percentual}% do histórico</span>`;
}
function atAcoes(d, id, channel) {
  const mi = (act, icn, txt) => `<button type="button" class="mi" data-act="${act}" data-id="${id}">${ic(icn, 'sm')}${txt}</button>`;
  let pri, menu = [];
  if (d.status === 'em_atendimento') {
    pri = `<button type="button" class="btn sm pri" data-act="at-fin" data-id="${id}" title="Finalizar atendimento">${ic('check', 'sm')}<span class="btx">Finalizar</span></button>`;
    if (d.responsavel && d.responsavel !== S.user) menu.push(mi('at-pegar', 'users', 'Pegar para mim'));
    menu.push(mi('at-transf', 'send', 'Transferir para colega'));
    if (channel !== 'instagram') menu.push(mi('at-ia', 'bot', 'Devolver à IA'));
  } else if (d.status === 'finalizado') {
    pri = `<button type="button" class="btn sm" data-act="at-assumir" data-id="${id}" title="Reabrir atendimento">${ic('refresh', 'sm')}<span class="btx">Reabrir</span></button>`;
  } else {
    pri = `<button type="button" class="btn sm pri" data-act="at-assumir" data-id="${id}" title="Assumir atendimento">${ic('users', 'sm')}<span class="btx">Assumir</span></button>`;
    menu.push(mi('at-fin', 'check', 'Finalizar sem atender'));
  }
  return pri + (menu.length ? `<div class="atmais"><button type="button" class="btn icon ghost sm" data-act="at-mais" title="Mais ações" aria-label="Mais ações">${ic('more', 'grosso')}</button><div class="atmenu" hidden>${menu.join('')}</div></div>` : '');
}
function atSide(d, th, phone) {
  const el = $('#atside'); if (!el) return; const id = esc(S.atSel);
  const iaTxt = th.channel === 'simulado' ? 'Sugerindo respostas (simulador)' : th.channel === 'instagram' ? 'Não atende Instagram' : !d.ia.ativa ? 'Desligada para este número' : d.status === 'em_atendimento' ? 'Pausada enquanto você atende' : d.ia.handoff ? 'Parou: ' + esc(d.ia.motivo || 'pediu corretor') : d.ia.pausada ? 'Pausada até ' + fdt(d.ia.ate) : 'Atendendo';
  const html = `<div class="atside-h"><b>Informações do contato</b><button type="button" class="btn icon ghost sm" data-act="at-info" title="Fechar" aria-label="Fechar">${ic('x')}</button></div><div class="atside-b"><div class="sect" style="margin-top:0">Contato</div>
    <div class="kv"><span>${th.channel === 'instagram' ? 'Instagram' : 'WhatsApp'}</span><b class="mono">${esc(th.channel === 'instagram' ? '@' + phone : fphone(phone))}</b></div>
    <div class="kv"><span>Número da empresa</span><b>${esc(th.instance_label)}</b></div>
    <div class="kv"><span>Primeiro contato</span><b>${fdt(d.primeiro_contato)}</b></div>
    <div class="kv"><span>Mensagens</span><b>${num(d.mensagens)}</b></div>
    <div class="kv"><span>Atendente IA</span><b>${iaTxt}</b></div>
    ${d.etiquetas_whatsapp?.length ? `<div class="kv"><span>Etiqueta no WhatsApp</span><b>${d.etiquetas_whatsapp.map(l => `<span class="tag" style="${l.color ? `border-color:${esc(l.color)};color:${esc(l.color)}` : ''}">${esc(l.name || '(sem nome)')}</span>`).join(' ')}</b></div>` : ''}
    <div class="sect">Etiquetas</div>
    <div class="row" id="attags" style="gap:6px">${d.tags.map(t => `<span class="tag">${esc(t)}<button type="button" data-act="at-tag-rm" data-id="${esc(t)}" aria-label="Remover">×</button></span>`).join('')}</div>
    <input class="in" id="attagin" list="attagdl" placeholder="+ etiqueta (Enter)" style="margin-top:8px"><datalist id="attagdl"></datalist>
    <div class="sect">Anotações</div>
    <textarea class="in" id="atnota" style="min-height:110px" placeholder="Ex.: procura casa 4 cômodos, tem cachorro, renda ok, visita marcada sábado 10h…">${esc(d.nota)}</textarea><span class="hint" id="atnotast">Salva sozinho.</span>
    ${d.listas.length || d.campanhas.length ? `<div class="sect">De onde veio</div>${d.listas.map(l => `<div class="kv"><span>Lista</span><b>${esc(l)}</b></div>`).join('')}${d.campanhas.map(c => `<div class="kv"><span>Campanha</span><b>${esc(c.name)}<small class="hint"> · ${fdt(c.sent_at)}</small></b></div>`).join('')}` : ''}</div>`;
  S.atTags = d.tags;
  if (el._html === html) return; el._html = html; el.innerHTML = html;
  api('/atendimento/tags').then(ts => { const dl = $('#attagdl'); if (dl) dl.innerHTML = ts.map(t => `<option value="${esc(t)}">`).join(''); }).catch(() => {});
  const save = guard(async b => { const [iid, ph] = S.atSel.split('|'); return PUT(`/atendimento/${iid}/${ph}`, b); });
  $('#attagin').onkeydown = async e => { if (e.key !== 'Enter') return; e.preventDefault(); const t = e.target.value.trim(); if (!t) return; e.target.value = ''; const r = await save({ tags: [...S.atTags, t] }); if (r) { S.atTags = r.tags; atLoad(false); atRefresh(); } };
  let tm; $('#atnota').oninput = e => { $('#atnotast').textContent = 'Salvando…'; clearTimeout(tm); tm = setTimeout(async () => { await save({ nota: e.target.value }); const s = $('#atnotast'); if (s) s.textContent = 'Salvo ✓'; }, 700); };
}
/* respostas rápidas = seus Modelos */
let QR_I = 0;
async function atQuick() {
  const ta = $('#att'), pop = $('#atqr'); const m = ta.value.slice(0, ta.selectionStart).match(/(?:^|\s)\/([\wÀ-ú-]*)$/);
  if (!m) { pop.hidden = true; return; }
  if (!S.atTpl) { try { S.atTpl = await api('/templates'); } catch { S.atTpl = []; } }
  const f = m[1].toLowerCase(); const list = S.atTpl.filter(t => t.name.toLowerCase().includes(f) || t.body.toLowerCase().includes(f)).slice(0, 6);
  if (!list.length) { pop.innerHTML = `<div class="hint" style="padding:8px 10px">${S.atTpl.length ? 'Nenhum modelo com “' + esc(m[1]) + '”' : 'Cadastre respostas prontas em Modelos.'}</div>`; pop.hidden = false; S.atQr = []; return; }
  S.atQr = list; QR_I = Math.min(QR_I, list.length - 1);
  pop.innerHTML = list.map((t, k) => `<div class="qri ${k === QR_I ? 'on' : ''}" data-act="at-qr" data-id="${k}"><b>/${esc(t.name)}</b><span class="mut">${esc(t.body.slice(0, 90))}</span></div>`).join(''); pop.hidden = false;
}
function atQuickPick(k) {
  const t = S.atQr?.[k]; if (!t) return; const ta = $('#att'); const nm = ($('#atthread .hd b')?.textContent || '').trim();
  const txt = previewText(t.body, { nome: nm, primeiro_nome: nm.split(' ')[0], telefone: '' });
  const pos = ta.selectionStart, before = ta.value.slice(0, pos).replace(/\/[\wÀ-ú-]*$/, ''); ta.value = before + txt + ta.value.slice(pos); ta.focus(); $('#atqr').hidden = true; QR_I = 0; ta.dispatchEvent(new Event('input'));
}
function atQuickKey(k) { if (k === 'Escape') { $('#atqr').hidden = true; return; } if (k === 'Enter' || k === 'Tab') return atQuickPick(QR_I); QR_I = (QR_I + (k === 'ArrowDown' ? 1 : -1) + S.atQr.length) % S.atQr.length; $$('#atqr .qri').forEach((x, i) => x.classList.toggle('on', i === QR_I)); }
/* anexo (foto/vídeo/arquivo) e gravação de áudio na tela de Atendimento */
function atAnexoRender() {
  const box = $('#atanexo'); if (!box) return; const a = S.atAnexo;
  if (!a) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = a.enviando
    ? `<div class="anexoChip"><span class="spinmini"></span><span class="grow">Enviando ${esc(a.nome)}…</span></div>`
    : `<div class="anexoChip">${a.tipo === 'image' ? `<img src="${esc(upUrl(a.url))}" alt="">` : ic(a.tipo === 'audio' ? 'mic' : a.tipo === 'video' ? 'file' : 'file', 'sm')}<span class="grow">${esc(a.nome)}</span><button type="button" class="btn sm ghost icon" data-act="at-anexo-tirar" title="Remover anexo" aria-label="Remover">${ic('x', 'sm')}</button></div>`;
}
function atMicParar(cancelar) {
  const r = S.atRec; if (!r) return;
  if (S.atRecTimer) { clearInterval(S.atRecTimer); S.atRecTimer = null; }
  const bar = $('#atgrav'), form = $('#atf'); if (bar) bar.hidden = true; if (form) form.hidden = false;
  r.rec.onstop = guard(async () => {
    r.stream.getTracks().forEach(t => t.stop()); S.atRec = null;
    if (cancelar || !r.chunks.length) return;
    const mt = r.rec.mimeType || 'audio/webm';
    const extAudio = /ogg/i.test(mt) ? 'ogg' : /mp4|m4a/i.test(mt) ? 'm4a' : 'weba';  // nomes que o /api/upload aceita
    const blob = new Blob(r.chunks, { type: mt });
    const r2 = await upload(new File([blob], 'audio.' + extAudio, { type: mt }));
    const [iid, phone] = (S.atSel || '').split('|'); if (!iid || !phone) return;
    await POST(`/conversations/${iid}/${phone}`, { text: '', anexo: { url: r2.url, tipo: 'audio', mimetype: r2.mimetype || blob.type, nome: 'Áudio' } });
    if (S.atAba !== 'atendendo' && S.atAba !== 'todas') { S.atAba = 'atendendo'; toast('Você assumiu este atendimento'); } atRefresh(); atLoad();
  });
  try { r.rec.stop(); } catch {}
}
const atAfter = () => { if (S.page === 'inbox') { loadThread(false); inboxRefresh(); } else { atRefresh(); atLoad(false); } };
// "win" é uma aba já aberta (window.open síncrono, chamado por quem clicou, ANTES desta
// função rodar) — o navegador só deixa abrir aba sem perguntar nada se for na hora do
// clique; se a gente esperar o POST pra só então chamar window.open, a maioria dos
// navegadores bloqueia isso sem avisar nada (parece que o botão "não faz nada").
async function iniciarSimulacao(cenario, win) {
  try {
    const r = await POST('/simulador/iniciar', cenario ? { cenario } : {});
    const url = location.pathname + location.search + '#atendimento:' + encodeURIComponent(r.iid + '|' + r.phone);
    if (win && !win.closed) win.location.href = url; else window.open(url, '_blank');
  } catch (e) {
    if (win && !win.closed) win.close();
    toast(e.message || 'Não consegui iniciar a simulação', true);
  }
}
Object.assign(ACT, {
  'at-meus': e => { S.atMeus = e.checked; atDrawList(); },
  'at-pegar': guard(async e => { const [i, p] = e.dataset.id.split('|'); await POST(`/atendimento/${i}/${p}/assumir`, { forcar: true }); toast('Agora o atendimento é seu'); atAfter(); }),
  'at-forcar-hist': guard(async e => {
    const [i, p] = e.dataset.id.split('|'); e.disabled = true;
    try {
      const r = await POST(`/atendimento/${i}/${p}/historico?forcar=1`);
      if (r.indisponivel) toast('Esse canal não tem histórico pra puxar (só WhatsApp)', true);
      else { toast(r.novas ? `${r.novas} mensagem(ns) antiga(s) encontrada(s) e adicionada(s)` : 'Já tinha tudo o que a Evolution tem — se falta mais, pode ser que o WhatsApp nunca sincronizou essas mensagens aqui; veja "Importar histórico antigo"'); if (r.novas) atAfter(); }
    } finally { e.disabled = false; }
  }),
  'at-completar-hist-todas': guard(async e => {
    if (!confirm('Vai conferir na Evolution, conversa por conversa, se falta alguma mensagem por aqui (pode levar alguns minutos rodando em segundo plano). Começar?')) return;
    e.disabled = true;
    try {
      let r = await POST('/atendimento/historico/completar-tudo');
      toast('Começou — vou avisar quando terminar.');
      const bater = () => api('/atendimento/historico/completar-tudo').then(j => {
        r = j;
        if (j.status === 'rodando') { setTimeout(bater, 4000); return; }
        if (j.status === 'erro') toast('Deu erro ao completar o histórico: ' + (j.erro || 'motivo desconhecido'), true);
        else toast(`Pronto — ${j.verificadas} conversa(s) conferida(s), ${j.novas} mensagem(ns) nova(s) encontrada(s)`);
        if (j.novas) { atRefresh(); if (S.atSel) atLoad(false); }
      }).catch(() => setTimeout(bater, 8000));
      setTimeout(bater, 4000);
    } finally { e.disabled = false; }
  }),
  'at-importar-hist': e => {
    const [i, p] = e.dataset.id.split('|'), nomeAtual = e.dataset.nome || '';
    const m = openModal('Importar histórico antigo', `
      <p class="mut" style="margin:0">Pra conversas de antes desse número ser conectado aqui — o WhatsApp não sincroniza isso sozinho. No celular: abra a conversa → menu (⋮) → <b>Mais</b> → <b>Exportar conversa</b> → <b>Sem mídia</b> → envie o <span class="mono g">.txt</span> pra você mesmo e escolha ele aqui.</p>
      <form id="fih" class="stack">
        <div class="field"><label for="ih_n">Nome do cliente nesse arquivo</label><input class="in" id="ih_n" value="${esc(nomeAtual)}" placeholder="Ex.: Duda" required><span class="hint">É assim que a gente sabe quem é o cliente e quem é a equipe no arquivo.</span></div>
        <div class="field"><label for="ih_f">Arquivo (.txt)</label><input class="in" id="ih_f" type="file" accept=".txt" required></div>
        <button class="btn pri" style="justify-content:center">${ic('upload', 'sm')}Importar</button>
      </form>`);
    $('#fih', m).onsubmit = guard(async ev => {
      ev.preventDefault();
      const f = $('#ih_f').files[0]; if (!f) return;
      const btn = $('#fih button[type=submit]') || $('#fih button'); if (btn) { btn.disabled = true; btn.textContent = 'Importando…'; }
      try {
        const texto = await f.text();
        const r = await importarHistTxt(i, p, texto, $('#ih_n').value.trim());
        closeModal();
        toast(`${r.novas} mensagem(ns) antiga(s) adicionada(s)${r.ignoradasRecentes ? ` (${r.ignoradasRecentes} já estavam aqui)` : ''}`);
        if (r.novas) atAfter();
      } finally { if (btn) { btn.disabled = false; btn.textContent = 'Importar'; } }
    });
  },
  // botão do cabeçalho da conversa: abre (ou traz de volta se estiver minimizada); se já estiver aberta, fecha
  'at-ia-chat': () => atIaSetEstado(S.atIaEstado === 'aberto' && !$('#atia')?.hidden ? 'fechado' : 'aberto'),
  'at-ia-minimizar': () => atIaSetEstado('min'),
  'at-ia-fechar': () => atIaSetEstado('fechado'),
  'at-ia-restaurar': () => { if (Date.now() - ($('#atia')?._acabouDeArrastar || 0) < 250) return; atIaSetEstado('aberto'); },   // arrastar a barrinha não conta como clique
  'at-ia-chip': e => atIaPerguntar(AT_IA_CHIPS[+e.dataset.n] || ''),
  'at-ia-limpar': () => { const k = atIaChave(); if (!k || atIaBusy.has(k)) return; ls.set(k, null); atIaDesenhar(); $('#atiat')?.focus(); },
  'at-ia-usar': e => {
    const m = atIaLer()[+e.dataset.n]; const ta = $('#att'); if (!m?.mensagem || !ta) return;
    ta.value = m.mensagem; S.atSugEdit = null;   // é uma mensagem nova, não a sugestão da IA do card
    ta.dispatchEvent(new Event('input')); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    // a janela pode estar por cima da caixa de mensagem: minimiza pra pessoa ver o que vai mandar
    atIaSetEstado('min'); ta.focus();
    toast('Mensagem na caixa — revise e envie');
  },
  'at-ia-copiar': async e => { const m = atIaLer()[+e.dataset.n]; if (!m?.mensagem) return; const ok = await copiarTexto(m.mensagem); toast(ok ? 'Copiado' : 'Não consegui copiar', !ok); },
  // "Gerar sugestão" direto na lista, sem abrir a conversa
  'cer-agora': guard(async e => { e.disabled = true; await POST('/ia/estudo/agora'); toast('Estudando as conversas da equipe — leva de 20 segundos a 2 minutos'); cerebroCard(); }),
  'cer-salvar': guard(async () => { await PUT('/ia/estudo', { texto: $('#cer_txt').value }); toast('Texto do estudo salvo — ela já usa assim'); const a = document.activeElement; if (a) a.blur(); cerebroCard(); }),
  'at-ger-sug': async e => {
    const key = e.dataset.id; if (S.atGerando.has(key)) return;
    const [i, p] = key.split('|'); const nome = S.atRows.find(r => atKey(r) === key)?.name || '';
    S.atGerando.add(key); e.outerHTML = `<span class="tag pens"><i></i><i></i><i></i>IA escrevendo</span>`;
    try { await POST(`/atendimento/${i}/${p}/sugestao`); toast(`Sugestão pronta${nome ? ' pra ' + nome : ''}`); }
    catch (err) { toast(err.message || 'Não consegui gerar a sugestão agora', true); }
    finally { S.atGerando.delete(key); atRefresh(); if (S.atSel === key) atLoad(false); }
  },
  'at-forcar-sug': guard(async e => {
    const [i, p] = e.dataset.id.split('|'); e.disabled = true;
    const outra = !!e.dataset.outra;   // "Gerar outra" (já tinha uma) x "Forçar sugestão" (não tinha)
    if (outra) S.atSugEdit = null;      // o texto que estava sendo editado era da sugestão que vai sair
    sugRender($('#atsugbox'), pensandoHtml(outra ? 'escrevendo outra sugestão' : 'entendendo a conversa inteira de novo'), true);
    try { await POST(`/atendimento/${i}/${p}/sugestao`); if (outra) toast('Nova sugestão pronta'); atAfter(); }
    catch (err) { toast(err.message || 'Não consegui gerar a sugestão agora', true); atAfter(); }
    finally { e.disabled = false; }
  }),
  'at-transf': guard(async e => {
    const [i, p] = e.dataset.id.split('|'); const eq = (await api('/equipe')).filter(u => u.username !== S.user);
    if (!eq.length) return toast('Não há outros usuários. O administrador cria em Equipe.', true);
    const m = openModal('Transferir atendimento', `<div class="stack" style="gap:8px">${eq.map(u => `<button class="btn" style="justify-content:flex-start" data-to="${esc(u.username)}">${ic('user', 'sm')}${esc(u.nome)} <span class="hint">${u.role === 'admin' ? 'administrador' : 'atendente'}</span></button>`).join('')}</div>`, `<button class="btn ghost" data-act="close">Cancelar</button>`);
    $$('[data-to]', m).forEach(b => b.onclick = guard(async () => { await POST(`/atendimento/${i}/${p}/transferir`, { para: b.dataset.to }); closeModal(); toast('Transferido para ' + b.textContent.trim()); atAfter(); }));
  }),
  'at-aba': e => { S.atAba = e.dataset.id; atRefresh(); },
  'at-atualizar': guard(async e => { e.disabled = true; try { await atRefresh(); toast('Lista atualizada'); } finally { e.disabled = false; } }),
  'at-open': e => { if (S.atRec) atMicParar(true); S.atSel = e.dataset.id; $('#atd')?.classList.add('sel'); atLoad(); },
  'at-voltar': () => { if (S.atRec) atMicParar(true); S.atSel = null; const a = $('#atd'); a?.classList.remove('sel', 'infom'); const b = $('#atthread'); if (b) { b.dataset.conv = ''; b.innerHTML = AT_VAZIO; } const sd = $('#atside'); if (sd) { sd.innerHTML = ''; sd._html = ''; } $$('#atlist .conv').forEach(c => c.classList.remove('on')); atIaMontar(); },
  'at-anexar': () => $('#atfile')?.click(),
  'at-anexo-tirar': () => { S.atAnexo = null; atAnexoRender(); },
  'at-mic': guard(async () => {
    if (S.atRec) return;
    if (!navigator.mediaDevices?.getUserMedia) return toast('Esse navegador não permite gravar áudio', true);
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Permita o uso do microfone para gravar áudio', true); }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = []; rec.ondataavailable = ev => ev.data.size && chunks.push(ev.data);
    S.atRec = { rec, stream, chunks, t0: Date.now() }; rec.start();
    const form = $('#atf'), bar = $('#atgrav'); if (form) form.hidden = true; if (bar) bar.hidden = false;
    $('#atgravt') && ($('#atgravt').textContent = '0:00');
    S.atRecTimer = setInterval(() => { const s = Math.floor((Date.now() - S.atRec.t0) / 1000); const el = $('#atgravt'); if (el) el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 500);
  }),
  'at-mic-cancelar': () => atMicParar(true),
  'at-mic-parar': () => atMicParar(false),
  'audio-transcrever': guard(async e => {
    const box = e.closest('.audtrans'), out = box?.querySelector('.audtxt');
    const txt0 = e.textContent;
    e.disabled = true; e.textContent = 'Transcrevendo…';
    let r; try { r = await POST(`/media/${e.dataset.media}/transcrever`); }
    catch (err) { e.disabled = false; e.textContent = txt0; throw err; }
    if (out) { out.innerHTML = fmtWA(r.texto || ''); out.hidden = false; }
    e.hidden = true;
  }),
  'at-info': () => { if (matchMedia('(max-width:900px)').matches) { $('#atd')?.classList.toggle('infom'); return; } const ab = !atInfoAberto(); ls.set('zf_atinfo', ab ? '1' : ''); $('#atd')?.classList.toggle('info', ab); $$('.atinfo-bt').forEach(b => b.classList.toggle('on', ab)); },
  'at-mais': (e, ev) => { ev.stopPropagation(); const m = e.nextElementSibling; const abrir = m.hidden; $$('.atmenu').forEach(x => x.hidden = true); m.hidden = !abrir; },
  'at-qr': e => atQuickPick(+e.dataset.id),
  // Editar: o texto vai pra caixa, mas a gente lembra de QUAL sugestão ele veio — quando a pessoa
  // mandar, vai pela aprovação da sugestão (ver #atf.onsubmit), não como mensagem avulsa.
  'at-usar-sug': () => { const ta = $('#att'); ta.value = S.atSug; S.atSugEdit = S.atSugId ? { id: S.atSugId, conv: S.atSel } : null; ta.focus(); ta.dispatchEvent(new Event('input')); },
  // "Enviar sugestão" APROVA a sugestão (antes mandava como mensagem avulsa do atendente):
  // assim, se a IA tinha marcado uma visita naquela sugestão, a visita é confirmada na agenda —
  // antes o cliente recebia "visita marcada" e o sistema DEVOLVIA o horário pra agenda (podia
  // marcar outra pessoa no mesmo horário). Também não pausa mais a IA por 12h à toa.
  'at-sug-enviar': guard(async e => { e.disabled = true; try {
    if (S.atSugId) await POST(`/ia/sugestoes/${S.atSugId}/aprovar`, { texto: S.atSug });
    else { const [iid, p] = S.atSel.split('|'); await POST(`/conversations/${iid}/${p}`, { text: S.atSug }); }
    toast('Mensagem enviada'); atRefresh(); atLoad(); } finally { e.disabled = false; } }),
  'at-sug-cancelar': guard(async e => { e.disabled = true; try { await POST(`/ia/sugestoes/${e.dataset.id}/descartar`); toast('Sugestão descartada'); atLoad(false); } finally { e.disabled = false; } }),
  'at-assumir': guard(async e => { const [i, p] = e.dataset.id.split('|'); await POST(`/atendimento/${i}/${p}/assumir`); if (S.atAba !== 'todas') S.atAba = 'atendendo'; toast(S.atSim && S.page === 'atendimento' ? 'Assumido — no simulador a IA continua sugerindo' : 'Atendimento assumido — a IA fica quieta nesta conversa'); if (S.page === 'inbox') { loadThread(false); inboxRefresh(); } else { atRefresh(); atLoad(false); } }),
  'at-ia': guard(async e => {
    const [i, p] = e.dataset.id.split('|'); const key = i + '|' + p;
    // feedback na hora: a IA só começa a ler a conversa ~2s depois (dá tempo do painel
    // assentar) — sem isso, entre o clique e a IA realmente começar, a tela ficava sem
    // nenhum sinal (parecia que não tinha feito nada). S.atEntendendo força mostrar
    // "entendendo a conversa…" por alguns segundos, mesmo que um refresh nesse meio
    // tempo ainda traga o estado antigo (sem sugestão, sem analisando).
    (S.atEntendendo ??= new Set()).add(key); setTimeout(() => S.atEntendendo.delete(key), 2800);
    await POST(`/atendimento/${i}/${p}/devolver-ia`); if (S.atAba !== 'todas') S.atAba = 'ia'; toast('A IA voltou a atender esta conversa');
    if (S.page === 'inbox') { loadThread(false); inboxRefresh(); } else { atRefresh(); atLoad(false); }
  }),
  'at-ia-todas': guard(async () => {
    if (!confirm('Devolver todas as conversas em atendimento para a IA?\nA IA volta a responder as que estão esperando.')) return;
    const r = await POST('/atendimento/devolver-ia-todas');
    toast(r.total ? `${r.total} conversa(s) voltaram para a IA` : 'Nenhuma conversa estava em atendimento');
    S.atAba = 'ia'; S.atSel = null; atIaMontar(); atRefresh();
  }),
  'at-tag-rm': guard(async e => { const [i, p] = S.atSel.split('|'); await PUT(`/atendimento/${i}/${p}`, { tags: S.atTags.filter(t => t !== e.dataset.id) }); atLoad(false); atRefresh(); }),
  'at-simular': guard(async e => {
    const win = window.open('', '_blank');   // já abre a aba agora, na hora do clique (ver nota em iniciarSimulacao)
    e.disabled = true;
    try { var cenarios = S.simCenarios || (S.simCenarios = await api('/simulador/cenarios').catch(() => [])); } finally { e.disabled = false; }
    if (!cenarios.length) return iniciarSimulacao(undefined, win);   // sem a lista (erro de rede), vai direto no padrão
    if (win && !win.closed) win.close();   // vai escolher o cenário no modal — fecha essa aba, a certa abre depois
    openModal('Simular cliente', `<p class="mut" style="margin:0 0 10px">Escolha como o cliente fingido puxa a conversa — o resto (personagem, jeito de escrever) é sempre treinado igual.</p>
      <div class="stack" style="gap:6px">${cenarios.map(c => `<button type="button" class="btn ghost" style="justify-content:flex-start" data-act="at-simular-ir" data-id="${c.id}">${esc(c.nome)}</button>`).join('')}</div>`);
  }),
  'at-simular-ir': guard(async e => { const win = window.open('', '_blank'); closeModal(true); await iniciarSimulacao(e.dataset.id, win); }),
  'at-fin': e => {
    const [i, p] = e.dataset.id.split('|'); const last = ls.get('zf_fim') ?? 'Obrigado pelo contato! Qualquer coisa é só chamar por aqui 😊';
    const m = openModal('Finalizar atendimento', `<label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="fm_on" ${last ? 'checked' : ''}><span></span></span><span class="grow">Mandar mensagem de encerramento</span></label>
      <textarea class="in" id="fm_t" style="min-height:80px;margin-top:10px">${esc(last || 'Obrigado pelo contato! Qualquer coisa é só chamar por aqui 😊')}</textarea>
      <p class="hint" style="margin:10px 0 0">Se o cliente escrever de novo, a conversa volta sozinha (para a IA, se ela estiver ligada).</p>`, `<button class="btn ghost" data-act="close">Cancelar</button><button class="btn pri" id="fm_ok">${ic('check', 'sm')}Finalizar</button>`);
    $('#fm_ok', m).onclick = guard(async () => { const on = $('#fm_on').checked, t = $('#fm_t').value.trim(); ls.set('zf_fim', on ? t : ''); await POST(`/atendimento/${i}/${p}/finalizar`, { mensagem: on ? t : '' }); closeModal(); toast('Atendimento finalizado'); if (S.page === 'inbox') { loadThread(false); inboxRefresh(); } else { S.atSel = null; render(); } });
  }
});

/* ================= ATENDENTE IA ================= */
Object.assign(S, { iaTab: 'sug', iaChat: [], iaBusy: false, iaAnexo: null, iaAgenda: localStorage.getItem('zf_sim_agenda') !== '0', iaVisitas: [] });
// as visitas que o simulador marcou de verdade no CRM, com o botão de apagar
const simVisitasHTML = () => !S.iaVisitas.length ? '' : `<div class="simvis">
  ${S.iaVisitas.map(v => `<div class="simv"><span class="simvtx">📅 <b>Visita marcada no CRM:</b> ${esc(v.quando_texto || v.inicio)}${v.titulo ? ' · ' + esc(v.titulo) : ''}${v.imovel ? ` <span class="mut mono">(${esc(v.imovel)})</span>` : ''}${v.chegou ? ' · <span class="g">avisou que chegou</span>' : ''}</span>
    <span class="simvbt"><button type="button" class="btn sm ghost" data-act="ia-sim-lembrete" data-id="${v.id}" data-tipo="vespera" title="Mostra o lembrete da véspera como o cliente recebe">⏰ Véspera</button>
    <button type="button" class="btn sm ghost" data-act="ia-sim-lembrete" data-id="${v.id}" data-tipo="horas" title="Mostra o lembrete de algumas horas antes">⏰ Horas antes</button>
    <button type="button" class="btn sm" data-act="ia-sim-apagar" data-id="${v.id}" title="Cancela no CRM e libera o horário">${ic('x', 'sm')}Apagar</button></span></div>`).join('')}</div>`;
/* O simulador aceita o mesmo que o WhatsApp: foto, áudio e arquivo. A foto aparece
   na conversa (é o que o cliente mandou) e a IA responde olhando a imagem. */
const soAnexo = m => /^\s*\[(imagem|áudio|audio|documento|vídeo|video|figurinha)\]\s*$/i.test(String(m?.content || ''));
const iaBubble = m => {
  let corpo = fmtWA(m.content);
  if (m.role === 'user' && m.anexo) {
    const nome = m.anexo.tipo === 'audio' ? 'mic' : m.anexo.tipo === 'foto' ? 'image' : 'file';
    // esc() aqui também, por consistência com o resto do bloco (m.anexo.nome já usa esc()
    // logo abaixo) — hoje a url vem só de um data URI gerado no próprio navegador, não dá
    // pra injetar nada por aqui, mas fica inconsistente e frágil deixar de escapar um atributo
    // HTML só porque "não dá pra explorar hoje" (bug corrigido em dez/2026)
    const img = m.anexo.tipo === 'foto' && m.anexo.url ? `<img class="fotoMsg" src="${esc(m.anexo.url)}" alt="foto enviada">` : `<div class="anexoChip">${ic(nome, 'sm')} ${esc(m.anexo.nome || 'anexo')}</div>`;
    corpo = img + (soAnexo(m) ? '' : `<div>${fmtWA(m.content)}</div>`);
  }
  return `<div class="bub ${m.role === 'user' ? 'in' : 'out'}">${corpo}${m.extra ? `<small>${esc(m.extra)}</small>` : ''}</div>`;
};
const lerArquivo = f => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result || '')); fr.onerror = () => rej(new Error('Não consegui ler o arquivo')); fr.readAsDataURL(f); });
const IA_TABS = [['sug', 'Aprovar respostas'], ['cerebro', 'Cérebro'], ['equipe', 'Painel da equipe'], ['teste', 'Testar conversa'], ['conv', 'Pausadas / corretor'], ['cfg', 'Configurar']];
PAGES.ia = async () => {
  const c = S.iaCfg = await api('/ia'); S.iaNome = c.ia_nome || 'Estela';
  $('#ptitle').textContent = `${S.iaNome} · Atendente IA`;
  $('#topact').innerHTML = `<span class="seg">${IA_TABS.map(([k, l]) => `<button class="${S.iaTab === k ? 'on' : ''}" data-act="ia-tab" data-id="${k}">${l}${k === 'sug' && c.resumo.pendentes ? ` (${c.resumo.pendentes})` : ''}</button>`).join('')}</span>`;
  const status = !c.ia_enabled || c.ia_enabled === '0' ? '<span class="pill off">Desligada</span>' : c.ia_mode === 'auto' ? '<span class="pill ok run">Respondendo sozinha</span>' : '<span class="pill wait">Copiloto — você aprova</span>';
  const sil = c.resumo.silencio || {};
  const silTxt = [['falha', 'falha do motor'], ['vazio', 'resposta vazia'], ['pausa', 'pausa de humano'], ['handoff', 'aguardando corretor'], ['desconectado', 'número fora'], ['limite', 'limite de respostas']]
    .filter(([k]) => sil[k]).map(([k, l]) => `${l}: ${num(sil[k])}`).join(' · ');
  const head = `<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr));margin-bottom:16px">
    <div class="kpi"><div class="l">Status</div><div style="margin-top:8px">${status}</div></div>
    <div class="kpi"><div class="l">Responde agora</div><div style="margin-top:8px" id="ia-motor">${motorHTML(c.motor)}</div><div style="margin-top:8px"><button class="btn sm ghost" data-act="ia-prompt-ver">${ic('file', 'sm')}Ver o prompt</button></div></div>
    <div class="kpi"><div class="l">Aguardando aprovação</div><div class="v">${num(c.resumo.pendentes)}</div></div>
    <div class="kpi"><div class="l">Pediram corretor</div><div class="v">${num(c.resumo.corretor)}</div></div>
    <div class="kpi"><div class="l">Mensagens da IA (24h)</div><div class="v">${num(c.resumo.respondidas_24h)}</div></div>
    <div class="kpi"><div class="l">Vezes sem resposta</div><div class="v">${num(['falha', 'vazio', 'pausa', 'handoff', 'desconectado', 'limite'].reduce((a, k) => a + (sil[k] || 0), 0))}</div><div class="hint">${silTxt ? esc(silTxt) : 'a IA respondeu tudo desde que o servidor subiu'}</div></div></div>`;
  return head + `<div id="iabody">${await IA_VIEW[S.iaTab](c)}</div>`;
};
const SUG_EDIT = {};
// guarda o que a pessoa está editando numa sugestão (tela Atendente IA), pra não perder o texto
// quando a lista se redesenha sozinha (chega sugestão nova de outra conversa). Antes isso era um
// oninput="..." no HTML, bloqueado pela política de segurança (CSP): a edição sumia no meio.
document.addEventListener('input', ev => { const t = ev.target; if (t && t.dataset && t.dataset.sugedit) SUG_EDIT[t.dataset.sugedit] = t.value; });
const IA_VIEW = {
  async sug() {
    const rows = await api('/ia/sugestoes');
    if (!rows.length) return `<div class="empty"><b>Nada para aprovar</b>No modo copiloto, cada resposta que a IA preparar aparece aqui para você revisar, editar e enviar.</div>`;
    return `<div class="stack">${rows.map(s => `<div class="card stack" data-sug="${s.id}">
      <div class="row nw"><div class="av" style="width:34px;height:34px;font-size:12px">${esc(initials(s.name || s.phone))}</div><div class="grow"><b>${esc(s.name || fphone(s.phone))}</b><div class="hint mono">${esc(fphone(s.phone))} · ${esc(s.instance_label || '')} · ${fdt(s.created_at)}</div></div>
      <button class="btn sm ghost" data-act="ia-open-conv" data-id="${s.instance_id}|${esc(s.phone)}">${ic('chat', 'sm')}Ver conversa</button></div>
      <div class="bub in" style="max-width:100%">${fmtWA(s.pergunta)}</div>
      <textarea class="in" id="sg${s.id}" style="min-height:110px" data-sugedit="${s.id}">${esc(SUG_EDIT[s.id] ?? s.texto)}</textarea>
      ${s.fotos.length ? `<div class="hint">📷 Vai junto: ${s.fotos.length} foto(s) — ${esc(s.fotos[0].legenda || '')}</div>` : ''}
      ${s.ferramentas.length ? `<div class="hint mono">Consultou: ${s.ferramentas.map(t => esc(t.ferramenta)).join(' · ')}</div>` : ''}
      <div class="row"><button class="btn pri" data-act="ia-aprovar" data-id="${s.id}">${ic('send', 'sm')}Enviar</button><button class="btn ghost" data-act="ia-descartar" data-id="${s.id}">${ic('x', 'sm')}Descartar</button></div></div>`).join('')}</div>`;
  },
  async cerebro() {
    return `<div class="card stack" id="cerebrocard"><h3>${ic('bot', 'sm')}Cérebro — o que ${esc(S.iaNome || 'a IA')} aprendeu</h3><div class="hint">Carregando…</div></div>`;
  },
  async teste() {
    const a = S.iaAnexo;
    const previa = a ? `<div id="iaanexo" class="ianexo">${a.tipo === 'foto' && a.url ? `<img class="fotoMini" src="${a.url}" alt="foto">` : `<span class="ic">${ic(a.tipo === 'audio' ? 'mic' : 'file', 'sm')}</span>`}<span class="grow">${esc(a.nome)}</span><button type="button" class="btn sm ghost" data-act="ia-anexo-tirar">${ic('x', 'sm')}Tirar</button></div>`
      : `<div id="iaanexo" class="ianexo" hidden></div>`;
    return `<div class="card sim" style="padding:0;overflow:hidden;max-width:760px"><div class="thread">
      <div class="hd row nw"><button type="button" class="btn sm ghost simsair" data-act="ia-tab" data-id="sug" title="Sair do simulador" aria-label="Sair do simulador">${ic('x', 'sm')}</button><div class="grow"><b>Simulador</b><div class="hint simdica">Converse como se fosse um cliente. A IA consulta o CRM de verdade e não manda nada no WhatsApp. ${S.iaAgenda ? '<b>A visita é marcada de verdade na agenda do CRM</b> — apague pelo botão quando terminar.' : 'Nada é salvo no CRM.'} Dá para mandar foto, áudio e arquivo — ela trata igual ao WhatsApp.</div>
        <label class="row nw" style="cursor:pointer;margin-top:6px;gap:8px"><span class="switch"><input type="checkbox" id="ia_simag" ${S.iaAgenda ? 'checked' : ''}><span></span></span><span class="hint" style="margin:0">Marcar a visita de verdade no CRM</span></label></div>
        <button class="btn sm ghost" data-act="ia-chat-reset" title="Limpa a conversa e apaga do disco as fotos e arquivos de teste (as visitas marcadas continuam — apague pelo botão)">${ic('refresh', 'sm')}<span class="simlbl">Limpar conversa</span></button></div>
      ${simVisitasHTML()}
      <div class="msgs" id="iamsgs">${S.iaChat.length ? S.iaChat.map(iaBubble).join('') : `<div class="hint" style="margin:auto;text-align:center">Exemplos: “oi, tem casa pra alugar no jardim varginha até 1500?” · “quero visitar a 012” · “quais documentos precisa?”<br><br>Dá para anexar uma <b>foto da casa</b> (ela olha e tenta identificar o imóvel), um <b>áudio</b> (o Whisper transcreve) ou um <b>arquivo</b>.</div>`}${S.iaBusy ? '<div class="bub out mut">digitando…</div>' : ''}</div>
      ${previa}
      <form id="iaf">
        <button type="button" class="btn sm ghost" data-act="ia-anexo" data-tipo="foto" title="Mandar foto">${ic('image', 'sm')}</button>
        <button type="button" class="btn sm ghost" data-act="ia-anexo" data-tipo="audio" title="Mandar áudio">${ic('mic', 'sm')}</button>
        <button type="button" class="btn sm ghost" data-act="ia-anexo" data-tipo="arquivo" title="Mandar arquivo">${ic('file', 'sm')}</button>
        <input type="file" id="iafile" hidden>
        <input class="in" id="iat" placeholder="Mensagem do cliente…" autocomplete="off" ${S.iaBusy ? 'disabled' : ''}>
        <button class="btn pri" ${S.iaBusy ? 'disabled' : ''} aria-label="Enviar">${ic('send', 'sm')}<span class="simlbl">Enviar</span></button></form></div></div>`;
  },
  async equipe() {
    S.equipeDias = S.equipeDias || 30;
    const d = S.equipeMetricas = await api('/equipe/metricas?dias=' + S.equipeDias);
    const linhas = d.pessoas.filter(p => p.conversas || p.sugestoes_aprovadas || p.sugestoes_editadas);
    const tabela = linhas.length ? `<div class="card tblwrap"><table><thead><tr><th>Atendente</th><th>Conversas</th><th>Finalizadas</th><th>Sugestões usadas</th><th>Editou antes de mandar</th><th>Nota da pesquisa</th></tr></thead><tbody>${linhas.map(p => `<tr>
      <td><b>${esc(p.nome)}</b></td><td>${num(p.conversas)}</td><td>${num(p.finalizados)}</td>
      <td>${num(p.sugestoes_aprovadas + p.sugestoes_editadas)}</td>
      <td>${p.sugestoes_aprovadas + p.sugestoes_editadas ? `${p.pct_editada}%` : '—'}</td>
      <td>${p.media_pesquisa != null ? `${String(p.media_pesquisa).replace('.', ',')}/10` : '—'}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty"><b>Sem atendimentos nos últimos ${d.dias} dias</b>Assim que um funcionário assumir uma conversa ou usar uma sugestão da IA, aparece aqui.</div>`;
    return `<div class="stack">
      <div class="row nw" style="gap:10px"><span class="seg">${[7, 30, 90].map(n => `<button type="button" class="${S.equipeDias === n ? 'on' : ''}" data-act="eq-dias" data-id="${n}">${n} dias</button>`).join('')}</span>
        <button type="button" class="btn sm ghost" style="margin-left:auto" data-act="eq-export" ${linhas.length ? '' : 'disabled'}>${ic('download', 'sm')}Exportar CSV</button></div>
      <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr))">
        <div class="kpi"><div class="l">Sugestões da IA geradas (${d.dias}d)</div><div class="v">${num(d.geradas)}</div></div>
        <div class="kpi"><div class="l">Descartadas</div><div class="v">${num(d.descartadas)}</div></div>
      </div>
      <div class="hint">Mostra quem assumiu/finalizou conversas e, das sugestões da IA, quantas cada um usou do jeito que veio ou editou antes de enviar. Só quem é administrador vê esta aba.</div>
      ${tabela}</div>`;
  },
  async conv() {
    const rows = await api('/ia/conversas');
    if (!rows.length) return `<div class="empty"><b>Nenhuma conversa pausada</b>Quando um cliente pedir corretor, ou quando alguém responder pelo celular, a IA para naquela conversa e ela aparece aqui.</div>`;
    return `<div class="card tblwrap"><table><thead><tr><th>Contato</th><th>Situação</th><th>Motivo</th><th></th></tr></thead><tbody>${rows.map(r => `<tr>
      <td><b>${esc(r.name || fphone(r.phone))}</b><div class="hint mono">${esc(fphone(r.phone))} · ${esc(r.instance_label || '')}</div>
        ${r.pergunta ? `<div class="hint" style="margin-top:6px">📥 Sem resposta: ${esc(r.pergunta.slice(0, 120))}</div>` : ''}</td>
      <td>${r.handoff ? '<span class="pill err">Chamar corretor</span>' : `<span class="pill wait">Pausada até ${fdt(r.paused_until)}</span>`}${r.pergunta ? ' <span class="pill err">Ficou sem resposta</span>' : ''}</td>
      <td class="mut">${esc(r.motivo)}</td>
      <td style="text-align:right;white-space:nowrap"><button class="btn sm ghost" data-act="ia-open-conv" data-id="${r.instance_id}|${esc(r.phone)}">${ic('chat', 'sm')}Abrir</button> <button class="btn sm" data-act="ia-retomar" data-id="${r.instance_id}|${esc(r.phone)}">${ic('play', 'sm')}Devolver à IA</button></td></tr>`).join('')}</tbody></table></div>`;
  },
  async cfg(c) {
    const insts = (await api('/instances')).filter(i => (i.channel || 'whatsapp') === 'whatsapp');
    const sel = String(c.ia_instances || '').split(',').filter(Boolean);
    const f = (id, l, v, t = 'text', h = '') => `<div class="field"><label for="${id}">${l}</label><input class="in" id="${id}" type="${t}" value="${esc(v ?? '')}">${h ? `<span class="hint">${h}</span>` : ''}</div>`;
    return `<form class="stack" id="iacf" style="max-width:860px">
    <div class="card stack"><h3>${ic('bolt', 'sm')}Funcionamento</h3>
      <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="ia_on" ${c.ia_enabled === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Atendente IA ligada</b><div class="hint">Responde as mensagens que chegam nos números escolhidos abaixo.</div></span></label>
      <div class="field"><label>Sugestões (no copiloto)</label><span class="seg" id="ia_sug">${[['clique', 'Só quando clicar'], ['automatico', 'A cada mensagem']].map(([k, l]) => `<button type="button" class="${(c.ia_sugestoes || 'clique') === k ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</span><div class="hint">"Só quando clicar" é mais leve: a IA só trabalha quando alguém aperta "Gerar sugestão" (na lista ou dentro da conversa).</div></div>
      <div class="field"><label>Modo</label><span class="seg" id="ia_mode">${[['copiloto', 'Copiloto (eu aprovo)'], ['auto', 'Automático']].map(([k, l]) => `<button type="button" class="${c.ia_mode === k ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</span>
      <span class="hint">Comece no copiloto por alguns dias. Quando as respostas estiverem boas, mude para automático.</span></div>
      <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="ia_ag" ${c.ia_agendar !== '0' ? 'checked' : ''}><span></span></span><span class="grow"><b>Marcar visitas sozinha</b><div class="hint">Ela consulta a Agenda do CRM, oferece horários livres e marca a visita para a consultora livre. Desligado: pedidos de visita vão para um corretor.</div></span></label>
      <div class="field"><label>Números que a IA atende</label><div class="row" id="ia_insts">${insts.length ? insts.map(i => `<label class="chip ${sel.includes(String(i.id)) ? 'on' : ''}"><input type="checkbox" value="${i.id}" ${sel.includes(String(i.id)) ? 'checked' : ''}>${esc(i.label)}</label>`).join('') : '<span class="hint">Nenhum número conectado ainda.</span>'}</div>
      <span class="hint">Nenhum marcado = todos. Recomendado: só o número comercial da imobiliária.</span></div>
      <div class="grid3">${f('ia_pausa', 'Pausa quando um humano responde (h)', c.ia_pausa_horas, 'number')}${f('ia_deb', 'Esperar o cliente terminar de digitar (s)', c.ia_debounce, 'number')}${f('ia_max', 'Máx. respostas por conversa', c.ia_max_respostas, 'number', 'Depois disso passa para um humano.')}</div>
      <div class="field"><label for="ia_ign">Nunca responder estes números</label><textarea class="in" id="ia_ign" style="min-height:60px" placeholder="11999999999, 11888888888">${esc(c.ia_ignorar)}</textarea><span class="hint">Família, amigos, corretores, fornecedores…</span></div></div>
    <div class="card stack"><h3>${ic('chat', 'sm')}Personalidade</h3>
      <div class="grid2">${f('ia_nome', 'Nome da atendente', c.ia_nome, 'text', 'É como ela se apresenta para o cliente.')}${f('ia_emp', 'Empresa', c.ia_empresa)}</div>
      <div class="field"><label for="ia_ins">Regras da imobiliária (prioritárias)</label><textarea class="in" id="ia_ins" style="min-height:170px" placeholder="Ex.: Atendemos de segunda a sexta das 9h às 18h e sábado até 12h. Para alugar pedimos fiador ou seguro-fiança. Visitas só com corretor. Endereço: …">${esc(c.ia_instrucoes)}</textarea><span class="hint">${(c.ia_instrucoes || '').trim() ? 'Estas regras vão no <b>início</b> do prompt, marcadas como prioridade acima das regras padrão do sistema.' : '<span class="bad">Você ainda não escreveu nenhuma regra aqui — por isso a IA segue só as regras padrão do sistema. Escreva o que ela TEM de fazer e respeitar (horários, documentos, garantias, tom da conversa).</span>'}</span></div></div>
    <div class="card stack"><h3>${ic('shield', 'sm')}Documento de locação</h3>
      <div class="hint">É o documento oficial da imobiliária (depósito, fiador, documentos, prazo, multa e o passo a passo do fechamento). A Estela tem isso na ponta da língua e responde com segurança, sem ficar empurrando o cliente para o corretor. Suba o seu PDF aqui — ou deixe como está, que já vem o padrão do Grupo Estrela de Davi.</div>
      <div id="ia-locacao-info" class="hint">Carregando…</div>
      <div class="row"><input type="file" id="ia-locacao-file" accept=".pdf,application/pdf" class="in" style="max-width:340px"><button type="button" class="btn" data-act="ia-locacao-pdf">${ic('download', 'sm')}Ler o PDF e usar</button><button type="button" class="btn ghost" data-act="ia-locacao-ver">${ic('search', 'sm')}Ver o texto</button><button type="button" class="btn ghost" data-act="ia-locacao-reset">${ic('refresh', 'sm')}Voltar ao padrão</button></div>
      <div class="field"><label for="ia-locacao-txt">Conteúdo do documento (edite se quiser)</label><textarea class="in" id="ia-locacao-txt" style="min-height:180px" placeholder="Carregando…"></textarea><span class="hint">Depois de editar, clique em <b>Salvar documento</b>.</span></div>
      <div class="row"><button type="button" class="btn pri" data-act="ia-locacao-save">${ic('check', 'sm')}Salvar documento</button></div></div>
    <div class="card stack"><h3>${ic('file', 'sm')}Prompt da IA</h3>
      <div class="hint">O prompt é a lista de regras que a IA recebe antes de cada resposta. Ele é montado em três partes: <b>1) as suas regras</b> (no início, com prioridade), <b>2) o prompt do sistema</b> (padrão, ou o seu personalizado) e <b>3) as informações do CRM</b> (documentos, taxas e regras de locação que vêm do cadastro dos imóveis).</div>
      <div class="row"><button type="button" class="btn" data-act="ia-prompt-ver">${ic('search', 'sm')}Ver o prompt exato que vai para a IA</button><button type="button" class="btn ghost" data-act="ia-prompt-baixar">${ic('download', 'sm')}Baixar como .txt</button></div>
      <div class="field"><label for="ia_pcustom">Prompt do sistema (personalizado)</label><textarea class="in" id="ia_pcustom" style="min-height:140px" placeholder="Deixe vazio para usar o prompt padrão do sistema.">${esc(c.ia_prompt_custom || '')}</textarea>
      <span class="hint">${(c.ia_prompt_custom || '').trim() ? 'Você está usando um prompt personalizado — ele SUBSTITUI o prompt padrão do sistema (as suas regras e as informações do CRM continuam entrando).' : 'Vazio: usando o prompt padrão do sistema. O botão acima mostra o texto completo — copie, edite e cole aqui se quiser mudar alguma coisa.'}</span></div></div>
    <div class="card stack" id="vgcard"><h3>${ic('team', 'sm')}Grupo de visitas</h3><div class="hint">Carregando…</div></div>
    <div class="card stack" id="vccard"><h3>${ic('chat', 'sm')}Visitas — o que o cliente recebe</h3><div class="hint">Carregando…</div></div>
    <div class="card stack"><h3>${ic('chat', 'sm')}Áudios</h3>
      <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="ia_au" ${c.audio_transcrever !== '0' ? 'checked' : ''}><span></span></span><span class="grow"><b>Entender áudios</b><div class="hint">Os áudios que os clientes mandam são transcritos na própria máquina (Whisper) e aparecem como 🎤 texto nas conversas. A ${esc(c.ia_nome || 'IA')} responde normalmente.</div></span></label>
      <div class="grid2" ${c.dona_do_servidor === false ? 'hidden' : ''}>${f('ia_wurl', 'Endereço do Whisper', c.whisper_url, 'url', 'Com Docker Compose: http://whisper:9000')}<div class="field"><label>&nbsp;</label><div class="row"><button type="button" class="btn" data-act="ia-whisper">${ic('refresh', 'sm')}Testar</button><span id="ia-wres" class="hint"></span></div></div></div></div>
    <div class="card stack"><h3>${ic('dash', 'sm')}Motor da IA</h3>
      <div style="background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:12px 14px">
        <div style="font:600 11px var(--f-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin-bottom:6px">Respondendo agora</div>
        <div id="ia-motor-cfg">${motorHTML(c.motor)}</div>
        ${c.motor && c.motor.erro_nuvem ? `<div class="hint" style="margin-top:6px;color:var(--bad)">Última falha da nuvem (${fdt(c.motor.erro_quando)}): ${esc(c.motor.erro_nuvem)}</div>` : ''}
      </div>
      <div class="field"><label>Onde a IA pensa</label><span class="seg" id="ia_prov">${[['local', 'Neste computador (grátis)'], ['nuvem', 'Na nuvem (mais esperta)']].map(([k, l]) => `<button type="button" class="${(c.ia_provedor || 'local') === k ? 'on' : ''}" data-v="${k}">${l}</button>`).join('')}</span>
      ${(c.ia_provedor || 'local') === 'local' && c.ia_api_key_set ? `<div class="hint" style="color:var(--warn)">A IA na nuvem está configurada (${esc(c.ia_api_model || '')}) mas o motor em uso é o <b>local</b>. Modelos locais são bem piores em seguir regras — se a ela "esquece" o que você mandou, provavelmente é este o motivo. Troque para "Na nuvem" e salve.</div>` : ''}
      <span class="hint">Na nuvem a IA é muito mais inteligente e responde em poucos segundos, mas as conversas passam pelo serviço escolhido e ele cobra pelo uso. Se a nuvem falhar, ela usa a IA deste computador.</span></div>
      <div id="ia_nuvem" class="stack" style="${(c.ia_provedor || 'local') === 'nuvem' ? '' : 'display:none'}">
        <div class="grid2">${f('ia_aurl', 'Endereço da API', c.ia_api_url || 'https://ollama.com/v1', 'url', 'Ollama Cloud: https://ollama.com/v1 · Groq: https://api.groq.com/openai/v1 · Gemini: https://generativelanguage.googleapis.com/v1beta/openai · OpenRouter: https://openrouter.ai/api/v1')}${f('ia_amodel', 'Modelo na nuvem', c.ia_api_model, 'text', 'Ex.: gpt-oss:120b (Ollama Cloud) · llama-3.3-70b-versatile (Groq) · gemini-2.5-flash (Gemini)')}</div>
        ${f('ia_akey', 'Chave da API', '', 'password', c.ia_api_key_set ? 'Chave salva (' + esc(c.ia_api_key_hint) + '). Deixe vazio para manter.' : 'Cole aqui a chave criada no site do serviço.')}
        <div class="row"><button type="button" class="btn" data-act="ia-nuvem">${ic('refresh', 'sm')}Testar nuvem</button><span id="ia-nres" class="hint"></span></div>
        <label class="row nw" style="cursor:pointer;align-items:flex-start"><span class="switch"><input type="checkbox" id="ia_sonuvem" ${c.ia_so_nuvem === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Usar SÓ a IA da nuvem</b><br><span class="hint">Se a nuvem falhar, a Estela não responde com a IA deste computador: a conversa passa direto para um corretor da equipe.</span></span></label>
        <span class="hint">${c.ia_so_nuvem === '1' ? '🔒 <b>Ligado.</b> A IA local está desligada como reserva. Se a nuvem cair, o cliente recebe um aviso e um corretor assume — a resposta fraca do modelo local nunca sai.' : 'Desligado: hoje, se a nuvem falhar, a Estela responde usando a IA deste computador (mais fraca, e às vezes não segue as regras).'}</span></div>
      <div class="grid2" ${c.dona_do_servidor === false ? 'hidden' : ''}>${f('ia_ourl', 'Endereço do Ollama (IA local)', c.ollama_url, 'url', 'Com Docker Compose: http://ollama:11434')}${f('ia_model', 'Modelo local', c.ollama_model, 'text', 'qwen2.5:3b é o que cabe nesta máquina com velocidade aceitável.')}</div>
      <div class="row" ${c.dona_do_servidor === false ? 'hidden' : ''}><button type="button" class="btn" data-act="ia-ollama">${ic('refresh', 'sm')}Testar Ollama</button><button type="button" class="btn" data-act="ia-local">${ic('cpu', 'sm')}Testar IA local</button><button type="button" class="btn ghost" data-act="ia-pull">${ic('download', 'sm')}Baixar modelo</button><span id="ia-ores" class="hint"></span></div></div>
    <div class="card stack"><h3>${ic('shield', 'sm')}CRM (imóveis)</h3>
      <div class="grid2">${f('ia_curl', 'Endereço do CRM (Supabase)', c.crm_url, 'url')}${f('ia_ckey', 'Chave pública', c.crm_key)}</div>
      ${f('ia_ctok', 'Token da IA', '', 'password', c.crm_token_set ? 'Token salvo (' + esc(c.crm_token_hint) + '). Deixe vazio para manter.' : 'Obrigatório. É o token que libera as funções da IA no CRM.')}
      <div class="row"><button type="button" class="btn" data-act="ia-crm">${ic('refresh', 'sm')}Testar CRM</button><span id="ia-cres" class="hint"></span></div></div>
    <div><button class="btn pri">Salvar</button></div></form>`;
  }
};
/* "Cérebro": a IA aprende com as conversas dos atendentes (lib/estudo.js) */
let EST_POLL = null;
let CER_ITENS = [];   // itens por trás dos pontinhos da galáxia (closure p/ o clique, não vai no DOM)
// número pseudo-aleatório estável por índice — mesma posição sempre que redesenha, sem "pular"
function cerFrac(n) { n = n - Math.floor(n); return n < 0 ? n + 1 : n; }
function cerSeed(i, salt) { return cerFrac(Math.sin(i * 12.9898 + salt) * 43758.5453); }
function cerebroGalaxia(pares, edicoes) {
  CER_ITENS = [...(pares || []).map(x => ({ tipo: 'resp', ...x })), ...(edicoes || []).map(x => ({ tipo: 'edi', ...x }))];
  if (!CER_ITENS.length) return '<div class="cer-vazio">Ainda não tem conversa suficiente pra desenhar o mapa. Assim que a equipe for respondendo, cada troca vira um pontinho aqui.</div>';
  const lobes = [[50, 47], [32, 63], [69, 35]]; // 3 "nuvens" sobrepostas, pra ficar orgânico, não um círculo perfeito
  return CER_ITENS.map((it, i) => {
    const lobe = lobes[Math.floor(cerSeed(i, 7) * lobes.length)];
    const ang = cerSeed(i, 1) * Math.PI * 2, rad = Math.sqrt(cerSeed(i, 2)) * 33;
    const x = Math.max(2, Math.min(98, lobe[0] + Math.cos(ang) * rad));
    const y = Math.max(3, Math.min(97, lobe[1] + Math.sin(ang) * rad * .78));
    const sz = it.tipo === 'edi' ? 6 + cerSeed(i, 3) * 3 : 2.6 + cerSeed(i, 4) * 3;
    const dl = (cerSeed(i, 5) * 3.4).toFixed(2);
    return `<i class="cer-dot ${it.tipo}" data-i="${i}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;--sz:${sz.toFixed(1)}px;--dl:${dl}s"></i>`;
  }).join('');
}
function cerebroDetalhe(it, nm) {
  if (!it) return '<span class="mut">Clica num pontinho da galáxia pra ver a troca real por trás dele.</span>';
  return `<div class="bub in" style="max-width:100%"><b>Cliente:</b> ${esc(it.cliente || '(sem mensagem antes)')}</div>
    ${it.ia ? `<div class="bub out mut" style="max-width:100%;margin-top:6px"><b>${nm} tinha sugerido:</b> ${esc(it.ia)}</div>` : ''}
    <div class="bub out" style="max-width:100%;margin-top:6px"><b>${it.ia ? 'A equipe mandou' : 'Atendente respondeu'}:</b> ${esc(it.equipe)}</div>`;
}
async function cerebroCard() {
  const el = $('#cerebrocard'); if (!el) return;
  if (typing(el)) return;   // não apaga o que a pessoa está editando
  const d = await api('/ia/estudo');
  const nm = esc(S.iaNome || 'A IA'), disp = d.disponivel || {};
  const total = (d.exemplos || []).length + (d.exemplosEditados || []).length;
  el.innerHTML = `<h3>${ic('bot', 'sm')}Cérebro — o que ${nm} aprendeu</h3>
    <div class="hint">${nm} lê como os atendentes respondem os clientes (pelo painel e pelo celular do número) e as sugestões dela que vocês editaram antes de mandar — e passa a atender do mesmo jeito: tom, frases, ordem das perguntas, respostas das dúvidas comuns. As <b>regras da imobiliária</b> e as informações oficiais continuam valendo mais que o estudo. Telefone, e-mail e links de cliente são apagados antes de ela estudar, e ela é instruída a não guardar nome de ninguém.</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
      <span class="pill ${d.estudando ? 'wait run' : d.texto ? 'ok' : 'off'}">${d.estudando ? 'Estudando agora…' : d.texto ? 'Último estudo: ' + (d.ultimo ? fdt(d.ultimo.criado_em) : '—') : 'Ainda não estudou'}</span>
      <span class="hint">Material pra estudar: <b>${disp.respostas || 0}</b> resposta(s) da equipe em ${disp.conversas || 0} conversa(s)${disp.edicoes ? ` e <b>${disp.edicoes}</b> sugestão(ões) editada(s)` : ''} — últimos ${disp.dias || 21} dias</span></div>
    ${d.erro && !d.estudando ? `<div class="bad">${esc(d.erro)}</div>` : ''}
    <div class="row" style="gap:8px;flex-wrap:wrap"><label class="chip ${d.usando ? 'on' : ''}"><input type="checkbox" id="cer_on" ${d.usando ? 'checked' : ''}>${d.usando ? '✓ ' : ''}Usar o que ela aprendeu nas respostas</label><label class="chip ${d.automatico ? 'on' : ''}"><input type="checkbox" id="cer_auto" ${d.automatico ? 'checked' : ''}>${d.automatico ? '✓ ' : ''}Estudar sozinha toda madrugada</label>
      <button type="button" class="btn pri" data-act="cer-agora" ${d.estudando ? 'disabled' : ''} style="margin-left:auto">${ic('bot', 'sm')}${d.estudando ? 'Estudando…' : 'Estudar agora'}</button></div>
    <div class="field"><label for="cer_txt">O guia que ela escreveu (dá pra editar)</label><textarea class="in" id="cer_txt" style="min-height:220px" placeholder="Depois do primeiro estudo aparece aqui o guia que ela escreveu sobre como a equipe atende.">${esc(d.texto || '')}</textarea><span class="hint">É isso que entra no prompt dela. Se algo estiver errado, corrija aqui e salve — no próximo estudo ela parte do seu texto.</span></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-act="cer-salvar">${ic('check', 'sm')}Salvar texto</button>${(d.versoes || []).length > 1 ? `<select class="in" id="cer_ver" style="max-width:320px"><option value="">Voltar pra uma versão anterior…</option>${d.versoes.slice(1).map(v => `<option value="${v.id}">${fdt(v.criado_em)} · ${v.origem === 'editado' ? 'editado à mão' : v.respostas + ' respostas estudadas'}</option>`).join('')}</select>` : ''}</div>
    <div class="field"><label>O mapa do que ela estudou</label>
      <div class="cer-galaxia" id="cer_galaxia">${cerebroGalaxia(d.exemplos, d.exemplosEditados)}</div>
      <div class="cer-legenda"><span><i></i>${total ? CER_ITENS.filter(x => x.tipo === 'resp').length : 0} resposta(s) real(is) da equipe</span><span><i class="edi"></i>${CER_ITENS.filter(x => x.tipo === 'edi').length} correção(ões) numa sugestão dela</span>${total ? '<span>clica num pontinho pra ler a troca</span>' : ''}</div>
      <div class="cer-detalhe" id="cer_detalhe">${cerebroDetalhe(null, nm)}</div>
    </div>`;
  const liga = (id, chave, msgOn, msgOff) => { const i = $('#' + id, el); if (i) i.onchange = async () => { try { await PUT('/ia', { [chave]: i.checked ? '1' : '0' }); toast(i.checked ? msgOn : msgOff); } catch (e) { toast(e.message, true); } cerebroCard().catch(() => {}); }; };
  liga('cer_on', 'ia_estudo_on', 'Ela volta a usar o que aprendeu', 'Ela parou de usar o estudo (as respostas voltam ao jeito padrão)');
  liga('cer_auto', 'ia_estudo_auto', 'Ela vai estudar sozinha toda madrugada', 'Estudo automático desligado — só pelo botão');
  const ver = $('#cer_ver', el); if (ver) ver.onchange = async () => { if (!ver.value) return; if (!confirm('Voltar pra essa versão do estudo? Ela passa a usar esse texto agora.')) { ver.value = ''; return; } try { await POST(`/ia/estudo/versao/${ver.value}`); toast('Versão restaurada'); } catch (e) { toast(e.message, true); } cerebroCard().catch(() => {}); };
  const gal = $('#cer_galaxia', el); if (gal) gal.onclick = (e) => { const dot = e.target.closest('.cer-dot'); if (!dot) return; gal.querySelectorAll('.cer-dot.sel').forEach(n => n.classList.remove('sel')); dot.classList.add('sel'); const det = $('#cer_detalhe', el); if (det) det.innerHTML = cerebroDetalhe(CER_ITENS[+dot.dataset.i], nm); };
  clearTimeout(EST_POLL); if (d.estudando) EST_POLL = setTimeout(() => { if ($('#cerebrocard')) cerebroCard().then(() => { if (!$('#cerebrocard [data-act="cer-agora"][disabled]')) toast(`${S.iaNome || 'A IA'} terminou de estudar`); }).catch(() => {}); }, 4000);
}
async function vcCard() {
  const el = $('#vccard'); if (!el) return;
  const g = await api('/visitas-cliente');
  const sw = (id, on, titulo, dica) => `<label class="row nw" style="cursor:pointer;align-items:flex-start"><span class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></span><span class="grow"><b>${titulo}</b><div class="hint">${dica}</div></span></label>`;
  el.innerHTML = `<h3>${ic('chat', 'sm')}Visitas — o que o cliente recebe</h3>
    ${sw('vc_cond', g.condicoes, 'Informar depósito e condições antes da visita', 'Antes de falar de visita (horários ou “quer visitar?”), a IA manda uma mensagem com depósito, taxa, prazo e documentos — uma vez por conversa. O depósito sai calculado com o aluguel do imóvel.')}
    <div class="grid2" style="align-items:start"><div class="field"><label for="vc_ct">Texto das condições (opcional)</label><textarea class="in" id="vc_ct" style="min-height:170px;font-size:12.5px" placeholder="Deixe vazio para montar sozinho a partir do Documento de locação (ao lado).">${esc(g.condicoes_texto)}</textarea>
      <span class="hint">Vazio = automático, tirado do <b>Documento de locação</b> (depósito, taxa administrativa, prazo e checklist de documentos). Escreva aqui só se quiser um texto fixo seu.</span></div>
      <div class="field"><label>Como fica (automático, aluguel de exemplo R$ 1.100)</label><div class="bub out" style="max-width:100%;align-self:stretch">${g.condicoes_auto ? fmtWA(g.condicoes_auto) : '<span class="mut">O documento de locação não tem depósito/taxa/documentos num formato que eu reconheça — escreva o texto ao lado.</span>'}</div></div></div>
    ${sw('vc_local', g.local, 'Mandar o local da visita', 'Na confirmação vão o endereço e o link do imóvel no site — no mesmo estilo do grupo de visitas. (Quem quiser o mapa do Google pode pôr {mapa} na mensagem.)')}
    ${sw('vc_chegada', g.chegada, 'Pedir para avisar quando estiver chegando', '“Quando você estiver chegando no local, consegue me avisar?” vai numa mensagem separada, logo depois da confirmação. Quando o cliente avisa, a IA responde e o corretor recebe o aviso no grupo de visitas.')}
    ${sw('vc_lembrete', g.lembrete, 'Lembrar o cliente da visita', `A ${esc(S.iaNome || 'IA')} guarda a visita na memória e manda o lembrete sozinha (também no modo copiloto). Antes de mandar, confere no CRM se a visita continua marcada.`)}
    <div class="grid2">
      <div class="field"><label class="row nw" style="gap:8px;cursor:pointer"><input type="checkbox" id="vc_vespera" ${g.vespera ? 'checked' : ''}> Lembrete na véspera, às</label><input class="in" id="vc_hv" type="time" value="${esc(g.horaVespera)}"><span class="hint">Só quando a visita foi marcada com antecedência.</span></div>
      <div class="field"><label for="vc_ha">Lembrete horas antes</label><input class="in" id="vc_ha" type="number" min="0" max="12" step="1" value="${esc(g.horasAntes)}"><span class="hint">0 = não manda. Esse lembrete já pede para avisar quando estiver chegando.</span></div></div>
    <div class="grid2" style="align-items:start"><div class="field"><label for="vc_m">Mensagem de confirmação</label><textarea class="in mono" id="vc_m" style="min-height:250px;font-size:12.5px">${esc(g.modelo)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px">${g.variaveis.map(v => `<button type="button" class="chip" data-act="vc-var" data-id="{${v}}">{${v}}</button>`).join('')}<button type="button" class="btn sm ghost" data-act="vc-padrao">Voltar ao padrão</button></div>
      <span class="hint"><b>{ate}</b> vira “Até amanhã!”, “Até quarta!” ou “Até dia 15/12!”, conforme o dia da visita. Linha com informação vazia some sozinha.</span></div>
      <div class="field"><label>Como o cliente recebe</label><div class="bub out" id="vc_p" style="max-width:100%;align-self:stretch">${fmtWA(g.previa)}</div></div></div>
    ${sw('vc_pos', g.posVisita, 'Puxar assunto depois da visita, se o lead sumir', 'Passado o prazo abaixo da visita, se ninguém mais voltou a falar e a visita continua marcada, a IA manda uma mensagem perguntando o que achou — pra não deixar o lead esfriar sozinho. Desligado por padrão.')}
    <div class="field" style="max-width:220px"><label for="vc_hp">Quantas horas depois da visita</label><input class="in" id="vc_hp" type="number" min="1" max="72" step="1" value="${esc(g.horasPos)}"></div>
    <div class="grid2" style="align-items:start"><div class="field"><label for="vc_mp">Mensagem pós-visita</label><textarea class="in mono" id="vc_mp" style="min-height:140px;font-size:12.5px">${esc(g.modeloPos)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px">${VARS_POSVISITA_UI.map(v => `<button type="button" class="chip" data-act="vc-var-pos" data-id="{${v}}">{${v}}</button>`).join('')}<button type="button" class="btn sm ghost" data-act="vc-padrao-pos">Voltar ao padrão</button></div></div>
      <div class="field"><label>Como o cliente recebe</label><div class="bub out" id="vc_pp" style="max-width:100%;align-self:stretch">${fmtWA(g.previa_pos)}</div></div></div>
    <div class="row"><button type="button" class="btn pri" data-act="vc-salvar">Salvar mensagens da visita</button><span id="vc_r" class="hint"></span></div>`;
  S.vcPadrao = g.modelo_padrao; S.vcPadraoPos = g.modelo_pos_padrao;
  const atualiza = async () => { try { const r = await POST('/visitas-cliente/previa', { modelo: $('#vc_m').value }); $('#vc_p').innerHTML = fmtWA(r.texto); } catch {} };
  let tm; $('#vc_m').oninput = () => { clearTimeout(tm); tm = setTimeout(atualiza, 350); };
  const atualizaPos = async () => { try { const r = await POST('/visitas-cliente/previa-pos', { modelo: $('#vc_mp').value }); $('#vc_pp').innerHTML = fmtWA(r.texto); } catch {} };
  let tmp; $('#vc_mp').oninput = () => { clearTimeout(tmp); tmp = setTimeout(atualizaPos, 350); };
}
const VARS_POSVISITA_UI = ['imovel', 'endereco', 'corretor'];
Object.assign(ACT, {
  'vc-var': e => { const t = $('#vc_m'); const a = t.selectionStart ?? t.value.length; t.setRangeText(e.dataset.id, a, t.selectionEnd ?? a, 'end'); t.focus(); t.dispatchEvent(new Event('input')); },
  'vc-padrao': () => { $('#vc_m').value = S.vcPadrao; $('#vc_m').dispatchEvent(new Event('input')); },
  'vc-var-pos': e => { const t = $('#vc_mp'); const a = t.selectionStart ?? t.value.length; t.setRangeText(e.dataset.id, a, t.selectionEnd ?? a, 'end'); t.focus(); t.dispatchEvent(new Event('input')); },
  'vc-padrao-pos': () => { $('#vc_mp').value = S.vcPadraoPos; $('#vc_mp').dispatchEvent(new Event('input')); },
  'vc-salvar': guard(async () => {
    await PUT('/visitas-cliente', { condicoes: $('#vc_cond').checked, condicoes_texto: $('#vc_ct').value, local: $('#vc_local').checked, chegada: $('#vc_chegada').checked, lembrete: $('#vc_lembrete').checked, vespera: $('#vc_vespera').checked,
      hora_vespera: $('#vc_hv').value || '18:00', horas_antes: $('#vc_ha').value || 0, modelo: $('#vc_m').value,
      posVisita: $('#vc_pos').checked, horas_pos: $('#vc_hp').value || 20, modelo_pos: $('#vc_mp').value });
    toast('Mensagens da visita salvas'); vcCard(); })
});
async function vgCard() {
  const el = $('#vgcard'); if (!el) return;
  const [g, insts] = await Promise.all([api('/visitas-grupo'), api('/instances')]); const wa = insts.filter(i => (i.channel || 'whatsapp') === 'whatsapp');
  el.innerHTML = `<h3>${ic('team', 'sm')}Grupo de visitas</h3>
    <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="vg_on" ${g.ativo ? 'checked' : ''}><span></span></span><span class="grow"><b>Avisar no grupo quando a ${esc(S.iaNome || 'IA')} marcar visita</b><div class="hint">Manda no grupo da equipe: dia, endereço, cliente, imóvel, link do imóvel no site e WhatsApp do interessado.</div></span></label>
    <div class="grid2"><div class="field"><label for="vg_i">Sai por qual número</label><select class="in" id="vg_i"><option value="">Escolha…</option>${wa.map(i => `<option value="${i.id}" ${g.instancia === i.id ? 'selected' : ''}>${esc(i.label)}${i.status !== 'open' ? ' (desconectado)' : ''}</option>`).join('')}</select><span class="hint">Esse número precisa estar no grupo.</span></div>
      <div class="field"><label for="vg_g">Grupo</label><div class="row nw"><select class="in" id="vg_g"><option value="${esc(g.jid)}">${esc(g.nome || (g.jid ? g.jid : 'Escolha o número primeiro'))}</option></select><button type="button" class="btn icon" data-act="vg-grupos" title="Atualizar lista de grupos" aria-label="Atualizar">${ic('refresh', 'sm')}</button></div></div></div>
    <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="vg_c" ${g.cancelar ? 'checked' : ''}><span></span></span><span class="grow">Avisar também quando o cliente cancelar</span></label>
    <div class="grid2" style="align-items:start"><div class="field"><label for="vg_m">Mensagem</label><textarea class="in mono" id="vg_m" style="min-height:250px;font-size:12.5px">${esc(g.modelo)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px">${g.variaveis.map(v => `<button type="button" class="chip" data-act="vg-var" data-id="{${v}}">{${v}}</button>`).join('')}<button type="button" class="btn sm ghost" data-act="vg-padrao">Voltar ao padrão</button></div>
      <span class="hint">Se uma informação faltar (ex.: imóvel sem link), a linha some sozinha.</span></div>
      <div class="field"><label>Como fica no grupo</label><div class="bub out" id="vg_p" style="max-width:100%;align-self:stretch">${fmtWA(g.previa)}</div></div></div>
    ${f2('vg_site', 'Endereço do site (link do imóvel)', g.site_url, 'https://crmestrela.vercel.app → link fica …/site/imovel/012')}
    <div class="row"><button type="button" class="btn pri" data-act="vg-salvar">Salvar grupo de visitas</button><button type="button" class="btn" data-act="vg-teste">${ic('send', 'sm')}Mandar teste no grupo</button><span id="vg_r" class="hint"></span></div>`;
  S.vgPadrao = g.modelo_padrao;
  let tm; $('#vg_m').oninput = () => { clearTimeout(tm); tm = setTimeout(async () => { try { const r = await POST('/visitas-grupo/previa', { modelo: $('#vg_m').value }); $('#vg_p').innerHTML = fmtWA(r.texto); } catch {} }, 350); };
  $('#vg_i').onchange = () => vgGrupos(false);
  if (g.instancia) vgGrupos(false, g.jid);
}
const f2 = (id, l, v, h) => `<div class="field"><label for="${id}">${l}</label><input class="in" id="${id}" value="${esc(v ?? '')}"><span class="hint">${h}</span></div>`;
const vgGrupos = guard(async (refresh, manter) => {
  const iid = $('#vg_i').value, sel = $('#vg_g'); if (!iid) { sel.innerHTML = '<option value="">Escolha o número primeiro</option>'; return; }
  const atual = manter ?? sel.value; sel.innerHTML = '<option value="">Carregando grupos…</option>';
  try { const d = await api(`/instances/${iid}/groups${refresh ? '?refresh=1' : ''}`);
    sel.innerHTML = `<option value="">Escolha o grupo…</option>` + d.rows.sort((a, b) => a.name.localeCompare(b.name)).map(g => `<option value="${esc(g.jid)}" ${g.jid === atual ? 'selected' : ''}>${esc(g.name)} (${g.size})</option>`).join('');
  } catch (e) { sel.innerHTML = `<option value="">${esc(e.message)}</option>`; }
});
Object.assign(ACT, {
  'vg-grupos': () => vgGrupos(true),
  'vg-var': e => { const t = $('#vg_m'); const a = t.selectionStart ?? t.value.length; t.setRangeText(e.dataset.id, a, t.selectionEnd ?? a, 'end'); t.focus(); t.dispatchEvent(new Event('input')); },
  'vg-padrao': () => { $('#vg_m').value = S.vgPadrao; $('#vg_m').dispatchEvent(new Event('input')); },
  'vg-salvar': guard(async () => { const sel = $('#vg_g'); await PUT('/visitas-grupo', { instancia: $('#vg_i').value, jid: sel.value, nome: sel.value ? sel.selectedOptions[0].textContent.replace(/ \(\d+\)$/, '') : '', modelo: $('#vg_m').value, cancelar: $('#vg_c').checked, site_url: $('#vg_site').value, ativo: $('#vg_on').checked }); toast('Grupo de visitas salvo'); }),
  'vg-teste': guard(async () => { const r = $('#vg_r'); r.textContent = 'Enviando…'; const sel = $('#vg_g');
    try { await PUT('/visitas-grupo', { instancia: $('#vg_i').value, jid: sel.value, nome: sel.value ? sel.selectedOptions[0].textContent.replace(/ \(\d+\)$/, '') : '', site_url: $('#vg_site').value });
      await POST('/visitas-grupo/testar', { modelo: $('#vg_m').value }); r.innerHTML = '<span class="g">● Teste enviado no grupo</span>'; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } })
});
AFTER.ia = () => {
  if (S.iaTab === 'cerebro') cerebroCard().catch(e => { const el = $('#cerebrocard'); if (el) el.innerHTML = `<h3>Cérebro — o que ela aprendeu</h3><span class="bad">${esc(e.message)}</span>`; });
  if (S.iaTab === 'cfg') vgCard().catch(e => { const el = $('#vgcard'); if (el) el.innerHTML = `<h3>Grupo de visitas</h3><span class="bad">${esc(e.message)}</span>`; });
  if (S.iaTab === 'cfg') vcCard().catch(e => { const el = $('#vccard'); if (el) el.innerHTML = `<h3>Visitas — o que o cliente recebe</h3><span class="bad">${esc(e.message)}</span>`; });
  if (S.iaTab === 'teste') { const m = $('#iamsgs'); if (m) m.scrollTop = m.scrollHeight; if (!S.iaAnexo) $('#iat')?.focus();
    const ag = $('#ia_simag'); if (ag) ag.onchange = () => { S.iaAgenda = ag.checked; localStorage.setItem('zf_sim_agenda', ag.checked ? '1' : '0'); render(true); };
    // as visitas de teste que estão na agenda (também as de antes de recarregar a página)
    if (!S.iaVisitasCarregadas) { S.iaVisitasCarregadas = true; api('/ia/simular/visitas').then(v => { S.iaVisitas = v || []; if (S.page === 'ia' && S.iaTab === 'teste' && v.length) render(true); }).catch(() => {}); }
    // escolher o arquivo que o "cliente" manda (foto, áudio ou arquivo)
    const fi = $('#iafile');
    if (fi) fi.onchange = guard(async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      if (f.size > 12 * 1024 * 1024) { toast('Arquivo grande demais (máx. 12 MB)', true); return; }
      const url = await lerArquivo(f);
      const tipo = /^image\//i.test(f.type) ? 'foto' : /^audio\//i.test(f.type) ? 'audio' : 'arquivo';
      S.iaAnexo = { tipo, nome: f.name || 'anexo', mimetype: f.type || '', base64: url, url };
      render(true); });
    $('#iaf').onsubmit = guard(async e => { e.preventDefault(); const t = $('#iat').value.trim(); const an = S.iaAnexo;
      if ((!t && !an) || S.iaBusy) return;
      const item = { role: 'user', content: t || (an ? (an.tipo === 'foto' ? '[imagem]' : an.tipo === 'audio' ? '[áudio]' : '[documento]') : '') };
      if (an) item.anexo = { tipo: an.tipo, nome: an.nome, url: an.url };
      S.iaChat.push(item); S.iaAnexo = null; S.iaBusy = true; render(true);
      try { const body = { messages: S.iaChat.map(({ role, content }) => ({ role, content })), agenda: S.iaAgenda };
        if (an) body.anexo = { tipo: an.tipo, nome: an.nome, mimetype: an.mimetype, base64: an.base64 };
        const r = await POST('/ia/simular', body);
        // o áudio volta transcrito: mostra na conversa o que a IA ouviu
        if (an && an.tipo === 'audio' && r.anexo?.texto && r.anexo.texto !== '[áudio]') { const u = S.iaChat[S.iaChat.length - 2]; if (u && soAnexo(u)) u.content = r.anexo.texto; }
        const extra = [`${(r.ms / 1000).toFixed(1)}s`, ...r.trace.map(x => x.ferramenta), r.fotos.length ? `+${r.fotos.length} foto(s)` : '', r.handoff ? '→ chamou corretor' : ''].filter(Boolean).join(' · ');
        S.iaChat.push({ role: 'assistant', content: r.text || '(sem resposta)', extra });
        // mensagens seguintes (ex.: "quando estiver chegando, me avisa?") — balões separados, como no WhatsApp
        for (const x of r.extras || []) S.iaChat.push({ role: 'assistant', content: x, extra: 'mensagem seguinte' });
        if (Array.isArray(r.visitas)) S.iaVisitas = r.visitas;
      } catch (err) { S.iaChat.pop(); toast(err.message, true); } finally { S.iaBusy = false; if (S.page === 'ia') render(true); } }); }
  if (S.iaTab === 'cfg') {
    $$('#ia_mode button').forEach(b => b.onclick = () => $$('#ia_mode button').forEach(x => x.classList.toggle('on', x === b)));
    $$('#ia_sug button').forEach(b => b.onclick = () => $$('#ia_sug button').forEach(x => x.classList.toggle('on', x === b)));
    $$('#ia_prov button').forEach(b => b.onclick = () => { $$('#ia_prov button').forEach(x => x.classList.toggle('on', x === b)); $('#ia_nuvem').style.display = b.dataset.v === 'nuvem' ? '' : 'none'; });
    $$('#ia_insts input').forEach(i => i.onchange = () => i.parentElement.classList.toggle('on', i.checked));
    // documento de locação: carrega o texto atual
    if (!$('#ia-locacao-txt').dataset.carregado) {
      $('#ia-locacao-txt').dataset.carregado = '1';
      api('/ia/locacao').then(d => {
        const t = $('#ia-locacao-txt'); if (!t) return;
        t.value = d.custom ? (d.texto || '') : (d.padrao || d.texto || '');
        const info = $('#ia-locacao-info');
        if (info) info.innerHTML = d.custom
          ? `<span class="g">● Documento personalizado</span> · ${num(d.caracteres)} caracteres`
          : `<span class="pill ok">Padrão do Grupo Estrela de Davi</span> · ${num(d.caracteres)} caracteres · <span class="hint">suba seu PDF para usar o documento oficial da sua imobiliária</span>`;
      }).catch(e => { const info = $('#ia-locacao-info'); if (info) info.innerHTML = `<span class="bad">${esc(e.message)}</span>`; });
    }
    $('#iacf').onsubmit = guard(async e => { e.preventDefault();
      const b = { audio_transcrever: $('#ia_au').checked ? '1' : '0', whisper_url: $('#ia_wurl').value, ia_agendar: $('#ia_ag').checked ? '1' : '0', ia_enabled: $('#ia_on').checked ? '1' : '0', ia_mode: $('#ia_mode .on')?.dataset.v || 'copiloto', ia_sugestoes: $('#ia_sug .on')?.dataset.v || 'clique', ia_instances: $$('#ia_insts input:checked').map(i => i.value).join(','),
        ia_pausa_horas: $('#ia_pausa').value, ia_debounce: $('#ia_deb').value, ia_max_respostas: $('#ia_max').value, ia_ignorar: $('#ia_ign').value, ia_nome: $('#ia_nome').value, ia_empresa: $('#ia_emp').value,
        ia_instrucoes: $('#ia_ins').value, ia_prompt_custom: $('#ia_pcustom').value, ollama_url: $('#ia_ourl').value, ollama_model: $('#ia_model').value, crm_url: $('#ia_curl').value, crm_key: $('#ia_ckey').value,
        ia_provedor: $('#ia_prov .on')?.dataset.v || 'local', ia_api_url: $('#ia_aurl').value, ia_api_model: $('#ia_amodel').value,
        // o checkbox só existe quando o motor é "nuvem"; se não existir, não mexe na opção
        ia_so_nuvem: $('#ia_sonuvem') ? ($('#ia_sonuvem').checked ? '1' : '0') : undefined };
      if ($('#ia_ctok').value) b.crm_token = $('#ia_ctok').value;
      if ($('#ia_akey').value) b.ia_api_key = $('#ia_akey').value;
      if (b.ia_enabled === '1' && b.ia_mode === 'auto' && !(await confirmBox('Ligar no automático?', 'A IA vai responder clientes sozinha, sem você revisar. Teste bem no simulador e no copiloto antes.', 'Ligar', false))) return;
      await PUT('/ia', b); toast('Atendente IA salva'); render(); });
  }
};
/* Acompanha o download do modelo da IA: barra, porcentagem e GB, atualizando a cada 1,5s. */
let iaPullTimer = null;
function iaPullAcompanhar() {
  const alvo = $('#ia-ores'); if (!alvo) return;
  clearInterval(iaPullTimer);
  const gb = b => (b / 1e9).toFixed(2).replace('.', ',') + ' GB';
  const pintar = d => {
    const p = d.pull || {};
    if (p.erro) { alvo.innerHTML = `<span class="bad">● Download falhou: ${esc(p.erro)}</span>`; return true; }
    if (!p.ativo && d.has_model) { alvo.innerHTML = `<span class="g">● Modelo ${esc(d.model)} baixado e pronto</span>`; return true; }
    if (!p.ativo && !p.model) { alvo.innerHTML = '<span class="mut">Nenhum download em andamento.</span>'; return true; }
    if (!p.ativo && p.status === 'pronto') { alvo.innerHTML = `<span class="g">● Modelo ${esc(p.model)} baixado e pronto</span>`; return true; }
    const pct = p.pct || 0;
    alvo.innerHTML = `<div class="stack" style="gap:7px">
      <div class="row nw"><b class="mono" style="font-size:17px">${pct}%</b><span class="grow mut">${esc(p.status || 'baixando')}${p.total ? ' · ' + gb(p.baixado) + ' de ' + gb(p.total) : ''}</span></div>
      <div style="height:10px;border-radius:6px;background:var(--line);overflow:hidden"><i style="display:block;height:100%;width:${pct}%;background:linear-gradient(90deg,var(--g),#12a35a);transition:width .4s"></i></div>
      <span class="hint">Pode fechar esta tela — o download continua no servidor.</span>
    </div>`;
    return false;
  };
  const passo = async () => { try { if (pintar(await api('/ia/ollama'))) clearInterval(iaPullTimer); } catch {} };
  passo();
  iaPullTimer = setInterval(passo, 1500);
}

Object.assign(ACT, {
  'ia-tab': e => { S.iaTab = e.dataset.id; render(); },
  'eq-dias': e => { S.equipeDias = +e.dataset.id; render(true); },
  'eq-export': () => {
    const d = S.equipeMetricas; if (!d) return; const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '﻿' + ['Atendente;Conversas;Finalizadas;Sugestoes usadas;Editou antes de mandar (%);Nota da pesquisa',
      ...d.pessoas.filter(p => p.conversas || p.sugestoes_aprovadas || p.sugestoes_editadas)
        .map(p => [p.nome, p.conversas, p.finalizados, p.sugestoes_aprovadas + p.sugestoes_editadas, (p.sugestoes_aprovadas + p.sugestoes_editadas) ? p.pct_editada : '', p.media_pesquisa ?? ''].map(q).join(';'))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `equipe-${d.dias}dias.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  'ia-chat-reset': guard(async () => { S.iaChat = []; S.iaAnexo = null; try { await POST('/ia/simular/limpar'); } catch {} render(true); toast('Simulador limpo — conversa e arquivos de teste apagados'); }),
  'ia-anexo': e => { const fi = $('#iafile'); if (!fi) return; const t = e.dataset.tipo || 'arquivo'; fi.accept = t === 'foto' ? 'image/*' : t === 'audio' ? 'audio/*' : ''; fi.click(); },
  'ia-anexo-tirar': () => { S.iaAnexo = null; render(true); },
  'ia-sim-apagar': guard(async e => {
    if (!(await confirmBox('Apagar a visita de teste?', 'A visita é cancelada na agenda do CRM e o horário fica livre de novo.', 'Apagar'))) return;
    const r = await POST(`/ia/simular/visitas/${e.dataset.id}/apagar`);
    S.iaVisitas = r.visitas || []; render(true);
    toast(r.crm ? 'Visita apagada do CRM — horário liberado' : `Visita tirada do simulador${r.erro ? ' (o CRM disse: ' + r.erro + ')' : ''}`, !r.crm); }),
  'ia-sim-lembrete': guard(async e => {
    const r = await POST(`/ia/simular/visitas/${e.dataset.id}/lembrete`, { tipo: e.dataset.tipo });
    S.iaChat.push({ role: 'assistant', content: r.texto, extra: e.dataset.tipo === 'vespera' ? '⏰ lembrete da véspera (simulado)' : '⏰ lembrete horas antes (simulado)' }); render(true); }),
  'ia-aprovar': guard(async e => { e.disabled = true; try { await POST(`/ia/sugestoes/${e.dataset.id}/aprovar`, { texto: $('#sg' + e.dataset.id).value }); toast('Enviada'); render(true); } finally { e.disabled = false; } }),
  'ia-descartar': guard(async e => { await POST(`/ia/sugestoes/${e.dataset.id}/descartar`); render(true); }),
  'ia-retomar': guard(async e => { const [i, p] = e.dataset.id.split('|'); await POST(`/ia/conversas/${i}/${p}/retomar`); toast('A IA voltou a atender essa conversa'); if (S.page === 'ia') render(true); else loadThread(false); }),
  'ia-pausar': guard(async e => { const [i, p] = e.dataset.id.split('|'); await POST(`/ia/conversas/${i}/${p}/pausar`, { horas: 24 }); toast('IA pausada nessa conversa por 24h'); loadThread(false); }),
  'ia-open-conv': e => { S.conv = e.dataset.id; go('inbox'); },
  'ia-ollama': guard(async () => { const r = $('#ia-ores'); r.textContent = 'Testando…';
    try { await PUT('/ia', { ollama_url: $('#ia_ourl').value, ollama_model: $('#ia_model').value }); const d = await api('/ia/ollama');
      if (d.pull && d.pull.ativo) return iaPullAcompanhar();
      r.innerHTML = d.has_model ? `<span class="g">● Ollama ok · modelo ${esc(d.model)} pronto</span>` : `<span class="bad">● Ollama ok, mas o modelo ${esc(d.model)} não está baixado${d.models.length ? ' (tem: ' + esc(d.models.map(m => m.name).join(', ')) + ')' : ''}. Clique em Baixar modelo.</span>`;
    } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'ia-pull': guard(async () => { await PUT('/ia', { ollama_url: $('#ia_ourl').value, ollama_model: $('#ia_model').value }); await POST('/ia/ollama/pull', { model: $('#ia_model').value }); iaPullAcompanhar(); }),
  'ia-local': guard(async () => { const r = $('#ia-ores'); r.textContent = 'Testando a IA local…';
    try { await PUT('/ia', { ollama_url: $('#ia_ourl').value, ollama_model: $('#ia_model').value }); const d = await POST('/ia/local/test');
      r.innerHTML = `<span class="g">● IA local ok · ${esc(d.resposta || 'respondeu')} em ${(d.ms / 1000).toFixed(1).replace('.', ',')}s</span>`; pintarMotor();
    } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'ia-prompt-ver': guard(async () => {
    const d = await api('/ia/prompt');
    const m = openModal('O prompt que vai para a IA', `
      <div><div class="prompt-tag">1 · Suas regras (prioridade máxima)</div>
        <div class="prompt-box" style="max-height:20vh">${esc(d.partes.regras || '(vazio — a IA está seguindo só as regras padrão do sistema)')}</div></div>
      <div><div class="prompt-tag">2 · Prompt do sistema${d.partes.corpo_customizado ? ' (personalizado por você)' : ' (padrão do ZapFlow)'}</div>
        <textarea class="in" id="ia_prompt_corpo" style="min-height:230px;font:400 12px/1.6 var(--f-mono)">${esc(d.partes.corpo || '')}</textarea>
        <div class="hint">É esta parte que você pode reescrever. As suas regras (1) e as informações do CRM (3) continuam entrando automaticamente.</div></div>
      <div><div class="prompt-tag">3 · Informações do CRM (${num(d.tamanhos.informacoes)} caracteres)</div>
        <div class="prompt-box" style="max-height:20vh">${esc(d.partes.informacoes || '(não carregou do CRM agora — a IA vai usar chamar_corretor para documentos)')}</div></div>
      <div class="hint">Total enviado ao modelo: <b>${num(d.tamanhos.total)}</b> caracteres · modelo ${esc(d.contexto.modelo)} · atendente ${esc(d.contexto.nome)}</div>`,
      `<button class="btn ghost" data-act="close">Fechar</button><button class="btn" id="ia_prompt_copy">${ic('copy', 'sm')}Copiar tudo</button><button class="btn pri" id="ia_prompt_save">${ic('check', 'sm')}Salvar prompt</button>`, true);
    $('#ia_prompt_copy', m).onclick = guard(async () => { await copyText(d.prompt); });
    $('#ia_prompt_save', m).onclick = guard(async () => {
      await PUT('/ia', { ia_prompt_custom: $('#ia_prompt_corpo', m).value });
      toast('Prompt salvo — a IA já passa a usar este texto'); closeModal(); render();
    });
  }),
  'ia-prompt-baixar': guard(async () => {
    const d = await api('/ia/prompt');
    const blob = new Blob([d.prompt], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'prompt-estela-' + new Date().toISOString().slice(0, 10) + '.txt';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Prompt salvo no seu computador');
  }),
  'ia-locacao-pdf': guard(async () => {
    const inp = $('#ia-locacao-file'); const f = inp?.files?.[0];
    if (!f) { toast('Escolha um arquivo PDF primeiro', true); return; }
    if (!/\.pdf$/i.test(f.name)) { toast('O arquivo precisa ser PDF', true); return; }
    toast('Lendo o PDF…');
    try {
      const buf = await f.arrayBuffer();
      const r = await fetch('/api/ia/locacao/pdf', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-filename': encodeURIComponent(f.name) }, body: buf, ...(TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || ('Erro ' + r.status));
      $('#ia-locacao-txt').value = d.texto || '';
      const info = $('#ia-locacao-info');
      if (info) info.innerHTML = `<span class="g">● Documento personalizado</span> · ${num(d.caracteres)} caracteres · <span class="hint">já está valendo para a IA</span>`;
      toast('Documento lido e salvo — a Estela já usa esse conteúdo');
    } catch (e) { toast(e.message, true); }
  }),
  'ia-locacao-save': guard(async () => {
    const t = $('#ia-locacao-txt')?.value || '';
    if (!t.trim()) { toast('O documento está vazio', true); return; }
    await PUT('/ia/locacao', { texto: t });
    const info = $('#ia-locacao-info');
    if (info) info.innerHTML = `<span class="g">● Documento personalizado</span> · ${num(t.length)} caracteres`;
    toast('Documento de locação salvo');
  }),
  'ia-locacao-ver': guard(async () => {
    const d = await api('/ia/locacao');
    openModal('Documento de locação em uso', `<div class="prompt-box" style="max-height:60vh">${esc(d.texto || '')}</div>`,
      `<button class="btn ghost" data-act="close">Fechar</button>`, true);
  }),
  'ia-locacao-reset': guard(async () => {
    if (!await confirmBox('Voltar ao padrão?', 'O seu documento personalizado será descartado e a IA volta a usar o padrão do Grupo Estrela de Davi.', 'Voltar ao padrão', false)) return;
    await POST('/ia/locacao/limpar');
    toast('Voltou ao documento padrão');
    render();
  }),
  'ia-nuvem': guard(async () => { const r = $('#ia-nres'); r.textContent = 'Testando…'; const b = { ia_api_url: $('#ia_aurl').value, ia_api_model: $('#ia_amodel').value }; if ($('#ia_akey').value) b.ia_api_key = $('#ia_akey').value;
    try { await PUT('/ia', b); const d = await POST('/ia/nuvem/test'); r.innerHTML = `<span class="g">● Nuvem ok · respondeu em ${(d.ms / 1000).toFixed(1)}s</span>`; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'ia-whisper': guard(async () => { const r = $('#ia-wres'); r.textContent = 'Testando…';
    try { await PUT('/ia', { whisper_url: $('#ia_wurl').value }); await POST('/ia/whisper/test'); r.innerHTML = '<span class="g">● Whisper pronto</span>'; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'ia-crm': guard(async () => { const r = $('#ia-cres'); r.textContent = 'Testando…'; const b = { crm_url: $('#ia_curl').value, crm_key: $('#ia_ckey').value }; if ($('#ia_ctok').value) b.crm_token = $('#ia_ctok').value;
    try { await PUT('/ia', b); const d = await POST('/ia/crm/test'); r.innerHTML = `<span class="g">● CRM conectado · ${d.bairros} bairro(s) com imóvel disponível · ${d.itens || 0} regra(s) da imobiliária</span>`; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } })
});

/* ================= TEMPLATES ================= */
PAGES.templates = async () => {
  const t = await api('/templates');
  $('#topact').innerHTML = `<button class="btn pri" data-act="tpl-new">${ic('plus', 'sm')}Novo modelo</button>`;
  if (!t.length) return `<div class="empty"><b>Nenhum modelo salvo</b>Guarde textos que você usa sempre e aplique em qualquer campanha.<br><button class="btn pri" style="margin-top:14px" data-act="tpl-new">Novo modelo</button></div>`;
  return `<div class="cards">${t.map(x => `<div class="card stack" style="gap:10px"><div class="row nw"><b class="grow">${esc(x.name)}</b><button class="btn sm ghost" data-act="tpl-edit" data-id="${x.id}">${ic('edit', 'sm')}</button><button class="btn sm dng ghost" data-act="tpl-del" data-id="${x.id}">${ic('trash', 'sm')}</button></div><div class="bub out" style="max-width:100%;align-self:stretch;max-height:170px;overflow:hidden">${fmtWA(previewText(x.body))}</div></div>`).join('')}</div>`;
};
function tplForm(t) {
  const m = openModal(t ? 'Editar modelo' : 'Novo modelo', `<form id="ft" class="stack"><div class="field"><label for="t_n">Nome</label><input class="in" id="t_n" value="${esc(t?.name || '')}" required></div><div class="field"><label for="t_b">Mensagem</label><textarea class="in" id="t_b" style="min-height:170px" required>${esc(t?.body || '')}</textarea><span class="hint">Variáveis: {{nome}}, {{primeiro_nome}}, {{saudacao}}. Variações: {Oi|Olá}.</span></div><button class="btn pri" style="justify-content:center">Salvar modelo</button></form>`);
  $('#ft', m).onsubmit = guard(async e => { e.preventDefault(); const b = { name: $('#t_n').value.trim(), body: $('#t_b').value }; t ? await PUT('/templates/' + t.id, b) : await POST('/templates', b); closeModal(); render(); });
}
Object.assign(ACT, {
  'tpl-new': () => tplForm(), 'tpl-edit': guard(async e => tplForm((await api('/templates')).find(x => x.id == e.dataset.id))),
  'tpl-del': guard(async e => { await DEL('/templates/' + e.dataset.id); render(); })
});

/* ================= QUICK SEND ================= */
PAGES.quick = async () => {
  $('#topact').innerHTML = '';
  const ins = (await api('/instances')).filter(i => i.status === 'open' && i.channel !== 'instagram');
  return `<form class="card stack" id="fq" style="max-width:720px">
    <div class="field"><label for="q_i">Enviar por</label><select class="in" id="q_i"><option value="">Automático (rodízio entre os conectados)</option>${ins.map(i => `<option value="${i.id}">${esc(i.label)} · ${esc(fphone(i.phone))}</option>`).join('')}</select>${ins.length ? '' : '<span class="bad hint">Nenhum número conectado.</span>'}</div>
    <div class="field"><label for="q_n">Números (um por linha, até 50)</label><textarea class="in mono" id="q_n" style="min-height:120px" placeholder="(11) 98765-4321&#10;5521998765432" required></textarea></div>
    <div class="field"><label for="q_t">Mensagem</label><textarea class="in" id="q_t" required></textarea></div>
    <div class="row"><button class="btn pri" ${ins.length ? '' : 'disabled'}>${ic('send', 'sm')}Enviar agora</button><span class="hint">Envio imediato, sem fila de campanha.</span></div>
    <div id="q_r"></div></form>`;
};
AFTER.quick = () => {
  $('#fq').onsubmit = guard(async e => {
    e.preventDefault(); const btn = e.target.querySelector('button'); btn.disabled = true;
    try { const r = await POST('/send', { instance_id: +$('#q_i').value || null, numbers: $('#q_n').value, text: $('#q_t').value });
      $('#q_r').innerHTML = `<div class="tblwrap"><table><tbody>${r.results.map(x => `<tr><td class="mono">${esc(fphone(x.phone))}</td><td>${x.ok ? '<span class="pill ok">Enviada</span>' : '<span class="pill err">Falhou</span>'}</td><td class="hint">${esc(x.error || x.instance || '')}</td></tr>`).join('')}</tbody></table></div>`;
    } finally { btn.disabled = false; }
  });
};

/* ================= LOGS ================= */
let LOGF = '';
PAGES.logs = async () => {
  $('#topact').innerHTML = `<span class="seg">${[['', 'Tudo'], ['warn', 'Avisos'], ['error', 'Erros']].map(([k, l]) => `<button class="${LOGF === k ? 'on' : ''}" data-act="log-f" data-id="${k}">${l}</button>`).join('')}</span>`;
  const logs = (await api('/logs?limit=300')).filter(l => !LOGF || l.level === LOGF);
  return logs.length ? `<div class="card" style="padding:6px 16px"><div class="feed" style="max-height:none">${logs.map(l => `<div class="it logrow"><span class="t">${fdt(l.ts)} ${ftm(l.ts).slice(6)}</span><span class="pill ${l.level === 'error' ? 'err' : l.level === 'warn' ? 'wait' : 'off'}" style="padding:0 8px;font-size:10px">${esc(l.source)}</span><span class="${l.level === 'error' ? 'bad' : ''}" style="min-width:0;overflow-wrap:anywhere">${esc(l.msg)}</span></div>`).join('')}</div></div>` : `<div class="empty"><b>Sem registros</b>As ações do sistema aparecem aqui.</div>`;
};
ACT['log-f'] = e => { LOGF = e.dataset.id; render(); };

/* ================= SETTINGS ================= */
/* ================= INSTALAÇÃO (downloads embutidos) ================= */
const fmtBytes = n => n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const OS = (() => { const u = (navigator.userAgent || '') + ' ' + (navigator.platform || ''); return /Windows|Win32|Win64/i.test(u) ? 'win' : /Mac|iPhone|iPad/i.test(u) ? 'mac' : /Linux|X11|CrOS/i.test(u) ? 'linux' : ''; })();
const ART = !!(window.claude && typeof window.claude.use === 'function'); // prévia dentro do Artifact: só aceita salvar .zip
async function saveBlob(blob, file) {
  if (ART) { const d = await window.claude.use('downloads'); if (d) { try { await d.save({ filename: file, data: blob }); } catch (e) { if (e && e.code === 'declined') return; throw new Error((e && e.message) || 'Não foi possível salvar o arquivo'); } return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function fetchSetup(name) {
  if (DEMO) {
    if (name === 'zapflow.zip') { // hospedagens que não servem .zip: o pacote vai em texto base64
      const t = await fetch('dl/zapflow.zip.b64.txt').then(r => r.ok ? r.text() : null).catch(() => null);
      if (t) { const bin = atob(t.trim()), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: 'application/zip' }); }
    }
    const r = await fetch('dl/' + name).catch(() => null); if (!r || !r.ok) throw new Error('Nesta demonstração o download não está disponível. Use o painel instalado ou o .zip que recebeu.'); return r.blob();
  }
  const r = await fetch('/api/setup/' + encodeURIComponent(name), { headers: { Authorization: 'Bearer ' + TOKEN } });
  if (r.status === 401) { doLogout(true); throw new Error('Sessão expirada. Entre novamente.'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Erro ' + r.status);
  return r.blob();
}
PAGES.install = async () => {
  $('#topact').innerHTML = '';
  const info = await api('/setup'), F = Object.fromEntries(info.files.map(f => [f.name, f])), sz = f => f && f.size ? fmtBytes(f.size) : '';
  const btn = (n, label, cls = '') => ART && n !== 'zapflow.zip' ? `<span class="hint">dentro do .zip</span>` : `<button class="btn ${cls}" data-act="dl" data-n="${n}" data-f="${esc(F[n]?.file || n)}">${ic('download', 'sm')}${label}</button>`;
  const osCard = (id, name, file, how, run) => `<div class="card ${OS === id ? '' : 'flat'}" style="${OS === id ? 'border-color:var(--gline)' : ''}"><div class="row nw"><b class="grow">${name}</b>${OS === id ? '<span class="pill ok">Seu sistema</span>' : ''}</div><div class="hint" style="margin:6px 0 12px">${how}</div><div class="row">${btn(file, 'Baixar ' + file, OS === id ? 'pri' : '')}<span class="hint mono">${sz(F[file])}</span></div><div class="hint" style="margin-top:10px">${run}</div></div>`;
  const step = (n, t, d) => `<div class="card flat" style="padding:14px"><div class="row nw" style="margin-bottom:6px"><span class="av" style="width:28px;height:28px;font-size:13px">${n}</span><b>${t}</b></div><div class="hint">${d}</div></div>`;
  return `<div class="stack" style="max-width:920px">
    <div class="card" style="border-color:var(--gline)">
      <h3 style="font-size:18px">Rode o ZapFlow no seu computador ou servidor</h3>
      <p class="mut" style="margin:0 0 14px">O pacote traz o painel, a Evolution API, o banco de dados e o serviço do Instagram, tudo integrado. O instalador confere se o Docker está instalado, cria as senhas sozinho e liga tudo.</p>
      <div class="row">${btn('zapflow.zip', 'Baixar pacote completo (.zip)', 'pri')}<span class="hint mono">${sz(F['zapflow.zip'])}</span></div>
    </div>
    <div class="grid3">${step(1, 'Baixe e extraia', 'Baixe o .zip acima e extraia em qualquer pasta (clique direito → Extrair tudo).')}${step(2, 'Abra o instalador', 'No Windows, dê duplo clique em <b>INSTALAR-ZAPFLOW.bat</b> e deixe rodar: ele instala tudo sozinho (até depois de reiniciar). No Linux/Mac, rode <span class="mono">./iniciar.sh</span>.')}${step(3, 'Use o atalho', 'No fim aparece o atalho <b>ZapFlow</b> na Área de Trabalho e o arquivo <b>ZapFlow - ACESSO.txt</b> com usuário e senha.')}</div>
    <div class="grid2">${osCard('win', 'Windows', 'iniciar.bat', 'Um clique: liga o WSL2, instala o Docker sem perguntas, continua sozinho depois de reiniciar, baixa a IA, cria o atalho e deixa tudo ligando com o Windows.', 'Extraia o .zip e dê duplo clique em <span class="mono">INSTALAR-ZAPFLOW.bat</span>. Para desligar: <span class="mono">parar.bat</span>.')}${osCard('linux', 'Linux / Mac / servidor (VPS)', 'iniciar.sh', 'Instala o Docker (Linux), cria o .env com senhas aleatórias e liga tudo.', `<span class="mono">chmod +x iniciar.sh &amp;&amp; ./iniciar.sh</span> · desligar: <span class="mono">./parar.sh</span>`)}</div>
    <div class="card"><h3>O que você precisa ter</h3><div class="stack" style="gap:8px">
      <div class="row nw"><span class="g">●</span><span class="grow"><b>Docker</b> <span class="mut">(o instalador oferece instalar sozinho)</span></span><a class="btn sm" href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noopener">Site do Docker</a></div>
      <div class="row nw"><span class="g">●</span><span class="grow">Cerca de <b>4 GB de memória</b> livre e <b>5 GB de disco</b></span></div>
      <div class="row nw"><span class="g">●</span><span class="grow">Internet na primeira vez (o Docker baixa os componentes)</span></div>
      <div class="row nw"><span class="g">●</span><span class="grow">No Windows: 10 ou 11 de 64 bits, com virtualização ligada na BIOS</span></div>
      <div class="hint">Não precisa instalar Node, Python nem banco de dados: tudo roda dentro do Docker.</div></div></div>
    <div class="card"><h3>Arquivos avulsos <span class="hint" style="font-weight:400">(avançado)</span></h3>
      <div class="grid2"><div class="row nw"><div class="grow"><b>docker-compose.yml</b><div class="hint">Os serviços já configurados (ZapFlow, Evolution, Postgres, Redis, Instagram).</div></div>${btn('docker-compose.yml', 'Baixar', 'sm')}</div>
      <div class="row nw"><div class="grow"><b>docker-compose.msn.yml</b><div class="hint">Serviço do Messenger (canal não oficial do Facebook). É opcional: o resto funciona sem ele.</div></div>${btn('docker-compose.msn.yml', 'Baixar', 'sm')}</div>
      <div class="row nw"><div class="grow"><b>.env pronto</b><div class="hint">Senhas novas e aleatórias a cada download. Salve como <span class="mono">.env</span> ao lado do compose.</div></div>${btn('zapflow.env', 'Baixar', 'sm')}</div></div></div>
    <div class="card"><h3>Em um servidor (VPS)</h3><div class="hint" style="margin-bottom:8px">Depois de enviar o .zip para o servidor:</div>
      <div class="row nw" style="align-items:flex-start"><pre class="mono" id="vps" style="margin:0;flex:1;white-space:pre-wrap;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px;font-size:12.5px">unzip zapflow.zip &amp;&amp; cd zapflow
chmod +x iniciar.sh &amp;&amp; ./iniciar.sh</pre><button class="btn sm" data-act="copy-vps">${ic('copy', 'sm')}Copiar</button></div>
      <div class="hint" style="margin-top:8px">Acesse <span class="mono">http://IP-DO-SERVIDOR:3000</span> e libere a porta 3000 no firewall. Para usar com domínio e HTTPS, coloque um proxy (Caddy ou Nginx) na frente.</div></div>
  </div>`;
};
Object.assign(ACT, {
  dl: guard(async e => {
    const old = e.innerHTML; e.disabled = true; e.innerHTML = 'Preparando…';
    try { const blob = await fetchSetup(e.dataset.n); await saveBlob(blob, e.dataset.f); toast('Download iniciado: ' + e.dataset.f); }
    finally { e.disabled = false; e.innerHTML = old; }
  }),
  'copy-vps': () => copyText($('#vps').textContent)
});

PAGES.settings = async () => {
  $('#topact').innerHTML = '';
  const s = S.settings = await api('/settings');
  const f = (id, l, v, t = 'text', h = '') => `<div class="field"><label for="${id}">${l}</label><input class="in" id="${id}" type="${t}" value="${esc(v ?? '')}">${h ? `<span class="hint">${h}</span>` : ''}</div>`;
  return `<div class="stack" style="max-width:860px">
  <form class="card stack" id="fdom"><h3>${ic('pin', 'sm')}Endereço da sua empresa</h3>
    <p class="hint" style="margin:0">É por esse endereço que a sua equipe entra no painel. Só quem souber esse link chega até a tela de login — o domínio principal (meuzapflow.tech) é só a vitrine pública, nunca abre o painel de ninguém.</p>
    <div class="field"><label for="s_slug">Endereço</label><div class="row nw" style="align-items:center;gap:6px"><input class="in" id="s_slug" value="${esc(s.meu_slug)}" maxlength="64" style="text-align:right"><span class="hint" style="white-space:nowrap">.meuzapflow.tech</span></div>
    <span class="hint">Agora é <b>${esc(s.meu_dominio)}</b>. Se trocar, atualize o favorito/atalho de quem usa o painel — o endereço antigo deixa de funcionar.</span></div>
    <div><button class="btn pri" type="submit">Salvar endereço</button></div>
  </form>
  <form class="card stack" id="fs">
    <div class="stack" ${s.dona_do_servidor === false ? 'hidden' : ''}>
    <h3>${ic('bolt', 'sm')}Evolution API</h3>
    <div class="grid2">${f('s_url', 'Endereço da Evolution', s.evolution_url, 'url', 'Com Docker Compose já vem preenchido (http://evolution:8080).')}
    ${f('s_key', 'Chave da API (apikey)', '', 'password', s.evolution_key_set ? 'Chave salva (' + esc(s.evolution_key_hint) + '). Deixe vazio para manter.' : 'Obrigatória.')}</div>
    ${f('s_pub', 'Endereço deste sistema, visto pela Evolution', s.public_url, 'url', 'Usado para a Evolution avisar sobre QR code, conexão e respostas.')}
    <div class="field"><label>URL do webhook</label><div class="row nw"><input class="in mono" readonly value="${esc(s.webhook_url)}"><button type="button" class="btn icon" data-act="copy" data-id="${esc(s.webhook_url)}" aria-label="Copiar">${ic('copy', 'sm')}</button></div></div>
    <div class="row"><button type="button" class="btn" data-act="set-test">${ic('refresh', 'sm')}Testar conexão</button><span id="set-res" class="hint"></span></div></div>
    <div class="sect">Atendimento</div>
    <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="s_asson" ${s.assinatura_on === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Assinar as respostas com o nome de quem atendeu</b><div class="hint">No fim de cada resposta digitada no painel (WhatsApp, Instagram e Messenger), acrescenta quem respondeu — o cliente passa a saber que fala com uma pessoa. Não entra na IA, na mensagem automática nem no simulador.</div></span></label>
    <div class="grid2" style="margin-top:4px">${f('s_asstxt', 'Texto da assinatura', s.assinatura_texto, 'text', 'Use {nome} onde deve entrar o nome de quem respondeu (o nome cadastrado em Equipe).')}
    ${f('s_slamin', 'Avisar (som + aviso na tela) se o cliente esperar mais de (minutos)', s.sla_alerta_min, 'number', 'Vale para quem está na Fila sem resposta. O aviso toca mesmo em outra aba do sistema.')}</div>
    <label class="row nw" style="cursor:pointer;margin-top:10px"><span class="switch"><input type="checkbox" id="s_dison" ${s.distribuicao_on === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Distribuir automaticamente entre os atendentes</b><div class="hint">Toda conversa nova que cair na Fila (e que a IA não for responder) já entra direto com o atendente de menor carga no momento, em vez de esperar alguém clicar em "Assumir". Só considera atendentes ativos com acesso àquele número.</div></span></label>
    <label class="row nw" style="cursor:pointer;margin-top:10px"><span class="switch"><input type="checkbox" id="s_fhon" ${s.fora_horario_on === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Avisar quando o cliente escrever fora do horário</b><div class="hint">Só dispara quando a mensagem ia mesmo cair para um atendente humano (não atrapalha a IA, que pode responder a qualquer hora). Manda no máximo uma vez a cada tantas horas, por conversa.</div></span></label>
    <div class="grid4" style="margin-top:4px;grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">${f('s_fhi', 'Atende a partir das (h)', s.horario_aten_inicio, 'number')}${f('s_fhf', 'Atende até as (h)', s.horario_aten_fim, 'number')}${f('s_fhcd', 'Intervalo entre avisos (h)', s.fora_horario_cooldown_h, 'number')}</div>
    <div class="field" style="margin-top:4px">${f('s_fhmsg', 'Mensagem de fora de horário', s.fora_horario_msg, 'text', 'Use {inicio} e {fim} para os horários configurados acima.')}</div>
    <label class="row nw" style="cursor:pointer;margin-top:10px"><span class="switch"><input type="checkbox" id="s_pqon" ${s.pesquisa_on === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Pesquisa de satisfação ao finalizar (só WhatsApp)</b><div class="hint">Quando o atendente clica em "Finalizar", manda uma pergunta de nota (0 a 10) para o cliente. A resposta não aparece como mensagem nova — vira a nota desse atendimento no Painel da equipe.</div></span></label>
    <div class="grid2" style="margin-top:4px">${f('s_pqmsg', 'Mensagem da pesquisa', s.pesquisa_msg, 'text')}${f('s_pqok', 'Mensagem de agradecimento', s.pesquisa_agradecimento, 'text')}</div>
    <div class="sect">Google Maps (buscar empresas)</div>
    <div class="grid2">${f('s_gk', 'Chave da API do Google', '', 'password', s.google_maps_key_set ? 'Chave salva (' + esc(s.google_maps_key_hint) + '). Deixe vazio para manter.' : 'Google Cloud → ative “Places API (New)” e o faturamento → Credenciais → Chave de API.')}
    <div class="field"><label>&nbsp;</label><div class="row"><button type="button" class="btn" data-act="maps-test">${ic('pin', 'sm')}Testar chave</button><span id="gk-res" class="hint"></span></div></div></div>
    <div class="stack" ${s.dona_do_servidor === false ? 'hidden' : ''}>
    <div class="sect">Instagram (não oficial)</div>
    <div class="grid2">${f('s_igurl', 'Endereço do serviço do Instagram', s.ig_url, 'url', 'Com Docker Compose já vem preenchido (http://ig:8090).')}
    ${f('s_igkey', 'Chave do serviço (IG_API_KEY)', '', 'password', s.ig_key_set ? 'Chave salva. Deixe vazio para manter.' : 'Opcional, mas recomendada. Precisa ser a mesma do serviço.')}</div>
    <div class="row"><button type="button" class="btn" data-act="ig-test">${ic('insta', 'sm')}Testar serviço</button><span id="ig-res" class="hint"></span></div>
    <div class="sect">Messenger (não oficial)</div>
    <div class="grid2">${f('s_msnurl', 'Endereço do serviço do Messenger', s.msn_url, 'url', 'Com Docker Compose já vem preenchido (http://msn:8091).')}
    ${f('s_msnkey', 'Chave do serviço (MSN_API_KEY)', '', 'password', s.msn_key_set ? 'Chave salva. Deixe vazio para manter.' : 'Opcional. Precisa ser a mesma do serviço (no .env).')}</div></div>
    <div class="sect">Padrões das campanhas</div>
    <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">${f('s_dmin', 'Intervalo mín. (s)', s.delay_min, 'number')}${f('s_dmax', 'Intervalo máx. (s)', s.delay_max, 'number')}${f('s_bs', 'Pausa a cada (msgs)', s.batch_size, 'number')}${f('s_bp', 'Duração da pausa (s)', s.batch_pause, 'number')}${f('s_ws', 'Início do envio (h)', s.window_start, 'number')}${f('s_we', 'Fim do envio (h)', s.window_end, 'number')}${f('s_dl', 'Limite diário por número', s.daily_limit, 'number')}${f('s_cc', 'Código do país', s.default_country)}</div>
    <div class="sect">Descadastro</div>
    ${f('s_ok', 'Palavras que tiram o contato da lista', s.optout_keywords, 'text', 'Separadas por vírgula. Se o contato responder só com uma delas, deixa de receber disparos.')}
    <div class="field"><label for="s_or">Resposta automática ao descadastrar (opcional)</label><textarea class="in" id="s_or" style="min-height:70px">${esc(s.optout_reply)}</textarea></div>
    <div class="sect">Restrição de acesso por IP</div>
    <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="s_ipon" data-meuip="${esc(s.ip_atual || '')}" ${s.ip_restrito_on === '1' ? 'checked' : ''}><span></span></span><span class="grow"><b>Só liberar o acesso para quem estiver nos IPs abaixo</b><div class="hint">Bloqueia TUDO pra quem não estiver num dos IPs liberados — inclusive a tela de login. <b>Atenção:</b> se errar o IP e travar o próprio acesso, só o suporte consegue destravar (não existe "esqueci minha senha" pra isso). Inclua com certeza o seu IP atual (${esc(s.ip_atual || '—')}) antes de ligar.</div></span></label>
    <div class="field" style="margin-top:4px"><label for="s_iplist">IPs/faixas liberados (um por linha)</label><textarea class="in mono" id="s_iplist" style="min-height:80px" placeholder="200.150.10.5&#10;200.150.10.0/24">${esc(s.ip_restrito_lista)}</textarea><span class="hint">Um IP por linha (ex.: 200.150.10.5) ou uma faixa inteira (ex.: 200.150.10.0/24, libera do .0 ao .255). Seu IP atual, agora: <b>${esc(s.ip_atual || '—')}</b>.</span></div>
    <div><button class="btn pri">Salvar configurações</button></div>
  </form>
  <div class="card stack" id="set-remoto"><h3>${ic('pin', 'sm')}Acesso de fora do escritório</h3><div class="hint">Verificando…</div></div>
  <div class="card stack" id="set-bk"><h3>${ic('download', 'sm')}Backups</h3><div class="hint">Carregando…</div></div>
  <form class="card stack" id="fp"><h3>${ic('shield', 'sm')}Trocar senha</h3><div class="grid2">${f('p_c', 'Senha atual', '', 'password')}${f('p_n', 'Nova senha (mín. 8)', '', 'password')}</div><div><button class="btn">Atualizar senha</button></div></form></div>`;
};
const fbytes = n => n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
async function setExtras() {
  try {
    const r = await api('/sistema/remoto'); const el = $('#set-remoto'); if (!el) return;
    let qr = ''; try { if (r.url && window.QR) qr = QR.svg(r.url); } catch {}
    el.innerHTML = `<h3>${ic('pin', 'sm')}Acesso de fora do escritório</h3>` + (r.ativo ? `
      <div class="row nw" style="gap:16px;align-items:center">${qr ? `<div style="width:120px;background:#fff;padding:6px;border-radius:8px;flex:none">${qr}</div>` : ''}<div class="grow stack" style="gap:8px">
      <span class="pill ${r.respondendo === false ? 'warn' : 'ok'}" style="align-self:flex-start">${r.respondendo === false ? 'Ligado, mas o link não responde' : 'Ligado'}</span><div class="row nw"><input class="in mono" readonly value="${esc(r.url)}"><button type="button" class="btn icon" data-act="copy" data-id="${esc(r.url)}" aria-label="Copiar">${ic('copy', 'sm')}</button></div>
      <span class="hint">Abra esse link no celular (ou aponte a câmera para o QR). Cada pessoa entra com o próprio usuário, e de fora só entra quem tem senha forte (8+ caracteres). O link muda se o acesso remoto for desligado e ligado de novo.${r.respondendo === false ? ' <b>O endereço acima não está respondendo agora</b> — desligue e ligue de novo o acesso remoto (ligar-acesso-remoto.bat).' : ''}</span></div></div>`
      : `<p class="mut" style="margin:0">${r.ligando ? 'Ligando… o link aparece em alguns segundos.' : 'Desligado. Para usar o ZapFlow pelo celular ou de casa, dê duplo clique em <b>ligar-acesso-remoto.bat</b> na pasta do ZapFlow. Para desligar, use <b>desligar-acesso-remoto.bat</b>.'}</p>
      <span class="hint">Funciona pelo Cloudflare, com link seguro (https). Não precisa abrir porta no roteador nem ter IP fixo.</span>`);
    if (r.ligando) setTimeout(() => { if (S.page === 'settings') setExtras(); }, 5000);
  } catch {}
  try {
    const b = await api('/sistema/backups'); const el = $('#set-bk'); if (!el) return;
    el.innerHTML = `<h3>${ic('download', 'sm')}Backups</h3><p class="mut" style="margin:0">Todo dia o ZapFlow salva uma cópia de contatos, campanhas, conversas, atendimentos e configurações (guarda as últimas 14). Ficam na ${esc(b.pasta)}. Dica: coloque essa pasta para sincronizar com o Google Drive e você terá cópia fora do computador.</p>
      <div class="row"><button type="button" class="btn" data-act="bk-now">${ic('download', 'sm')}Fazer backup agora</button><label class="btn ghost" style="cursor:pointer">${ic('upload', 'sm')}Restaurar um backup<input type="file" id="bk-file" accept=".db" hidden></label></div>
      ${b.lista.length ? `<div>${b.lista.slice(0, 8).map(x => `<div class="kv"><span>${fdt(x.ts)} <span class="hint">· ${fbytes(x.bytes)}${x.nome.includes('manual') ? ' · manual' : ''}</span></span><b><a href="/api/sistema/backups/${encodeURIComponent(x.nome)}?token=${encodeURIComponent(TOKEN)}" download>Baixar</a></b></div>`).join('')}</div>` : '<span class="hint">Ainda não há backups. O primeiro sai em alguns minutos.</span>'}
      <span class="hint">Os celulares conectados ficam guardados na Evolution, não neste backup: se trocar de computador, é só ler o QR de novo.</span>`;
    $('#bk-file').onchange = guard(async e => { const f = e.target.files[0]; if (!f) return;
      if (!(await confirmBox('Restaurar backup?', `Tudo volta a ser como estava em <b>${esc(f.name)}</b>. Antes disso eu salvo uma cópia do que existe agora. O ZapFlow reinicia (uns 20 segundos).`, 'Restaurar'))) { e.target.value = ''; return; }
      const r = await fetch('/api/sistema/restaurar', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/octet-stream' }, body: f });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Falha ao restaurar');
      toast('Backup enviado. Reiniciando…'); setTimeout(() => location.reload(), 20000); });
  } catch {}
}
ACT['bk-now'] = guard(async () => { await POST('/sistema/backups'); toast('Backup salvo'); setExtras(); });
AFTER.messenger = () => {
  if (S.tab.messenger === 'conversas') return msnInboxRefresh();
  const f = $('#fma'); if (!f) return;
  f.onsubmit = guard(async e => {
    e.preventDefault(); await PUT('/msn/auto', { on: $('#ma_on').checked, message: $('#ma_m').value, hours: +$('#ma_h').value || 12 }); toast('Mensagem automática salva'); render();
  });
};
AFTER.settings = () => {
  setExtras();
  $('#fdom').onsubmit = guard(async e => {
    e.preventDefault(); const novo = $('#s_slug').value.trim();
    if (!(await confirmBox('Trocar o endereço do painel?', `A equipe passa a entrar por <b>${esc(novo)}.meuzapflow.tech</b>. O endereço atual (${esc(S.settings.meu_dominio)}) deixa de funcionar na hora — avise quem usa antes de trocar.`, 'Trocar endereço'))) return;
    await PUT('/settings/dominio', { slug: novo }); toast('Endereço atualizado'); render();
  });
  $('#fs').onsubmit = guard(async e => {
    e.preventDefault(); const b = { ig_url: $('#s_igurl').value.trim(), msn_url: $('#s_msnurl').value.trim(), evolution_url: $('#s_url').value.trim(), public_url: $('#s_pub').value.trim(), delay_min: +$('#s_dmin').value, delay_max: +$('#s_dmax').value, batch_size: +$('#s_bs').value, batch_pause: +$('#s_bp').value, window_start: +$('#s_ws').value, window_end: +$('#s_we').value, daily_limit: +$('#s_dl').value, default_country: $('#s_cc').value.trim(), optout_keywords: $('#s_ok').value, optout_reply: $('#s_or').value, assinatura_on: $('#s_asson').checked, assinatura_texto: $('#s_asstxt').value, sla_alerta_min: +$('#s_slamin').value || 15,
      distribuicao_on: $('#s_dison').checked, fora_horario_on: $('#s_fhon').checked, horario_aten_inicio: +$('#s_fhi').value || 0, horario_aten_fim: +$('#s_fhf').value || 24, fora_horario_cooldown_h: +$('#s_fhcd').value || 6, fora_horario_msg: $('#s_fhmsg').value,
      pesquisa_on: $('#s_pqon').checked, pesquisa_msg: $('#s_pqmsg').value, pesquisa_agradecimento: $('#s_pqok').value,
      ip_restrito_lista: $('#s_iplist').value };
    if ($('#s_igkey').value) b.ig_key = $('#s_igkey').value; if ($('#s_msnkey').value) b.msn_key = $('#s_msnkey').value; if ($('#s_key').value) b.evolution_key = $('#s_key').value; if ($('#s_gk').value) b.google_maps_key = $('#s_gk').value;
    b.ip_restrito_on = $('#s_ipon').checked;
    if (b.ip_restrito_on && !(await confirmBox('Ligar restrição de acesso por IP?', `A partir de agora, só quem estiver num dos IPs/faixas cadastrados consegue acessar este painel (inclusive a tela de login). Se o seu IP atual (<b>${esc($('#s_ipon').dataset.meuip || '—')}</b>) não estiver na lista, você mesmo vai ficar bloqueado — e só o suporte destrava.`, 'Ligar restrição'))) return;
    await PUT('/settings', b); toast('Configurações salvas'); render();
  });
  $('#fp').onsubmit = guard(async e => { e.preventDefault(); const r = await POST('/password', { current: $('#p_c').value, next: $('#p_n').value }); if (r.token) { TOKEN = r.token; ls.set('zf_token', TOKEN); connectEvents(); } toast('Senha atualizada'); e.target.reset(); });
};
ACT['set-test'] = guard(async () => {
  const r = $('#set-res'); r.textContent = 'Testando…'; r.className = 'hint';
  const b = { evolution_url: $('#s_url').value.trim() }; if ($('#s_key').value) b.evolution_key = $('#s_key').value;
  try { const d = await POST('/settings/test', b); r.innerHTML = `<span class="g">● Conectado à Evolution ${esc(d.version || '')} · ${d.instances} instância(s)</span>`; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; }
});


/* ================= BUSCAR EMPRESAS (Google Maps) ================= */
const MAPS_QUICK = ['Papelarias', 'Farmácias', 'Restaurantes', 'Salões de beleza', 'Academias', 'Pet shops', 'Clínicas odontológicas', 'Oficinas mecânicas', 'Imobiliárias', 'Escolas', 'Padarias', 'Lojas de roupas'];
Object.assign(S, { mapsJob: null, mapsQty: 50, mapsFilter: 'all', mapsSel: new Set(), mapsSeen: new Set(), mapsFor: null, mapsData: null, mapsQ: '', mapsLoc: '' });
let MAPS_T = null;
const JOB_ST = { running: ['Buscando…', 'ok run'], done: ['Concluída', 'ok'], cancelled: ['Interrompida', 'wait'], error: ['Erro', 'err'] };
const jpill = s => { const [l, c] = JOB_ST[s] || [s, 'off']; return `<span class="pill ${c}">${l}</span>`; };

PAGES.maps = async () => {
  clearTimeout(MAPS_T);
  $('#topact').innerHTML = S.mapsJob ? `<button class="btn ghost" data-act="m-back">${ic('back', 'sm')}Buscas</button>` : '';
  if (S.mapsJob) return mapsDetail();
  const [set, jobs] = await Promise.all([api('/settings'), api('/maps/jobs')]);
  return `${set.google_maps_key_set ? '' : `<div class="card" style="border-color:rgba(240,183,72,.45);margin-bottom:14px"><div class="row"><div class="grow"><b class="warn">Falta a chave do Google Maps</b><div class="hint">Cadastre uma chave com a “Places API (New)” ativada para poder buscar.</div></div><button class="btn pri" data-act="goto" data-id="settings">Abrir configurações</button></div></div>`}
  <form class="card stack" id="fmq" style="max-width:880px">
    <div class="field"><label for="m_q">Tipo de empresa</label><input class="in" id="m_q" list="mq-list" placeholder="Ex.: papelarias" value="${esc(S.mapsQ)}" autocomplete="off" required>
      <datalist id="mq-list">${MAPS_QUICK.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="row" style="gap:8px;margin-top:4px">${MAPS_QUICK.slice(0, 8).map(x => `<span class="chip" data-act="m-pick" data-id="${esc(x)}">${esc(x)}</span>`).join('')}</div></div>
    <div class="field"><label for="m_loc">Onde</label><input class="in" id="m_loc" placeholder="Cidade e estado. Ex.: Campinas, SP" value="${esc(S.mapsLoc)}" required></div>
    <div class="field"><label>Quantos números pegar</label><div class="row" id="m_qty">${[10, 50, 100, 300, 0].map(n => `<span class="chip ${S.mapsQty === n ? 'on' : ''}" data-act="m-qty" data-id="${n}">${n ? n : 'Todos'}</span>`).join('')}<input class="in" id="m_n" type="number" min="1" max="5000" placeholder="outra quantidade" style="width:160px"></div>
      <span class="hint">“Todos” divide a cidade em áreas menores e repete a busca até esgotar os resultados (o Google entrega no máximo 60 por consulta).</span></div>
    <div class="grid2"><label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="m_ph" checked><span></span></span><span class="grow">Só empresas que têm telefone</span></label>
    <div class="field"><label for="m_max">Limite de segurança (requisições)</label><input class="in" id="m_max" type="number" min="5" max="1000" value="120"><span class="hint">Cada requisição é cobrada na sua conta do Google. A busca para sozinha ao chegar nesse número.</span></div></div>
    <div class="row"><button class="btn pri">${ic('search', 'sm')}Buscar números</button><span class="hint">Use os contatos só para abordagem comercial legítima e respeite a LGPD e os termos do Google Maps Platform.</span></div>
  </form>
  <h3 style="margin:26px 0 12px;font-size:16px">Buscas recentes</h3>
  ${jobs.length ? `<div class="tblwrap"><table><thead><tr><th>Busca</th><th>Status</th><th>Empresas</th><th>Requisições</th><th>Quando</th><th></th></tr></thead><tbody>${jobs.map(j => `<tr><td><b>${esc(j.query)}</b><div class="hint">${esc(j.location)}</div></td><td>${jpill(j.status)}</td><td class="mono">${num(j.found)}${j.limit_n ? ' / ' + num(j.limit_n) : ''}</td><td class="mono">${j.requests}</td><td class="hint mono">${fdt(j.created_at)}</td><td><button class="btn sm" data-act="m-open" data-id="${j.id}">Abrir</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty"><b>Nenhuma busca ainda</b>Escolha o tipo de empresa e a cidade acima.</div>`}`;
};
AFTER.maps = () => {
  const f = $('#fmq'); if (f) {
    f.onsubmit = guard(async e => {
      e.preventDefault(); const custom = +$('#m_n').value; const limit = custom > 0 ? custom : S.mapsQty;
      S.mapsQ = $('#m_q').value.trim(); S.mapsLoc = $('#m_loc').value.trim();
      const j = await POST('/maps/search', { query: S.mapsQ, location: S.mapsLoc, limit, only_phone: $('#m_ph').checked, max_requests: +$('#m_max').value || 120 });
      S.mapsJob = j.id; S.mapsFor = null; render();
    });
  }
  if (S.mapsJob && S.mapsData?.job.status === 'running') MAPS_T = setTimeout(() => { if (S.page === 'maps' && !MODAL) render(true, 'auto'); }, 2500);
};
async function mapsDetail() {
  const d = S.mapsData = await api('/maps/jobs/' + S.mapsJob); const { job, leads } = d;
  if (S.mapsFor !== job.id) { S.mapsFor = job.id; S.mapsSel = new Set(); S.mapsSeen = new Set(); S.mapsFilter = 'all'; }
  for (const l of leads) if (!S.mapsSeen.has(l.id)) { S.mapsSeen.add(l.id); if (l.mobile && !l.imported) S.mapsSel.add(l.id); }
  const mob = leads.filter(l => l.mobile).length, fix = leads.length - mob;
  const vis = leads.filter(l => S.mapsFilter === 'all' || (S.mapsFilter === 'mobile' ? l.mobile : !l.mobile));
  const barPct = job.limit_n ? pct(job.found, job.limit_n) : pct(job.requests, job.max_requests);
  return `<div class="stack">
    <div class="card stack" style="gap:12px">
      <div class="row"><div class="grow"><h2 style="font-size:20px">${esc(job.query)}</h2><div class="hint">${esc(job.location)} · ${job.limit_n ? 'pedido: ' + num(job.limit_n) : 'todos os resultados'} · ${job.only_phone ? 'só com telefone' : 'com ou sem telefone'}</div></div>${jpill(job.status)}
        ${job.status === 'running' ? `<button class="btn dng" data-act="m-stop">${ic('stop', 'sm')}Parar</button>` : ''}<button class="btn dng ghost" data-act="m-del" aria-label="Excluir busca">${ic('trash', 'sm')}</button></div>
      <div class="bar" style="height:8px"><i style="width:${job.status === 'done' && !job.limit_n ? 100 : barPct}%"></i></div>
      <div class="row hint mono"><span>${num(leads.length)} empresas</span><span>·</span><span>${num(mob)} celulares</span><span>·</span><span>${num(fix)} fixos/outros</span><span>·</span><span>${job.requests}/${job.max_requests} requisições</span></div>
      ${job.status === 'error' ? `<div class="bad">${esc(job.note)}</div>` : job.note ? `<div class="warn hint">${esc(job.note)}</div>` : ''}
    </div>
    <div class="row">${[['all', 'Todas', leads.length], ['mobile', 'Celulares', mob], ['fixed', 'Fixos', fix]].map(([k, l, n]) => `<span class="chip ${S.mapsFilter === k ? 'on' : ''}" data-act="m-filter" data-id="${k}">${l} · ${num(n)}</span>`).join('')}
      <span class="grow"></span><span class="hint mono" id="m_cnt"></span>
      <button class="btn sm" data-act="m-selmob">Selecionar celulares</button><button class="btn sm" data-act="m-selnone">Limpar</button>
      <button class="btn sm" data-act="m-csv">${ic('download', 'sm')}CSV</button><button class="btn pri" id="m_imp" data-act="m-import">${ic('upload', 'sm')}Importar selecionadas</button></div>
    ${vis.length ? `<div class="tblwrap"><table id="mt"><thead><tr><th style="width:34px"><input type="checkbox" data-act="m-all" aria-label="Selecionar todas"></th><th>Empresa</th><th>Telefone</th><th>Tipo</th><th>Nota</th><th></th></tr></thead><tbody>${vis.map(l => `<tr><td><input type="checkbox" data-act="m-sel" data-id="${l.id}" ${S.mapsSel.has(l.id) ? 'checked' : ''}></td><td style="max-width:420px"><b>${esc(l.name)}</b>${l.imported ? ' <span class="pill ok" style="padding:0 7px;font-size:10px">importada</span>' : ''}<div class="hint" style="overflow-wrap:anywhere">${esc(l.address)}</div></td><td class="mono">${esc(fphone(l.wa_phone))}</td><td>${l.mobile ? '<span class="pill ok">Celular</span>' : '<span class="pill off">Fixo/outro</span>'}</td><td class="mono hint">${l.rating ? '★ ' + Number(l.rating).toFixed(1) + ' (' + l.ratings + ')' : '—'}</td><td>${l.maps_uri ? `<a href="${esc(l.maps_uri)}" target="_blank" rel="noopener" class="hint">Maps</a>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty"><b>${job.status === 'running' ? 'Buscando empresas…' : 'Nada por aqui'}</b>${job.status === 'running' ? 'Os resultados aparecem conforme o Google responde.' : 'Nenhuma empresa neste filtro.'}</div>`}
  </div>`;
}
const mapsBar = () => { const n = S.mapsSel.size, c = $('#m_cnt'), b = $('#m_imp'); if (c) c.textContent = `${num(n)} selecionada${n === 1 ? '' : 's'}`; if (b) b.disabled = !n; };
const prevAfter = AFTER.maps; AFTER.maps = (soft) => { prevAfter(soft); mapsBar(); };
Object.assign(ACT, {
  'm-pick': e => { $('#m_q').value = e.dataset.id; S.mapsQ = e.dataset.id; $('#m_loc').focus(); },
  'm-qty': e => { S.mapsQty = +e.dataset.id; $('#m_n').value = ''; $$('#m_qty .chip').forEach(c => c.classList.toggle('on', c === e)); },
  'm-open': e => { S.mapsJob = +e.dataset.id; S.mapsFor = null; render(); },
  'm-back': () => { S.mapsJob = null; S.mapsData = null; render(); },
  'm-filter': e => { S.mapsFilter = e.dataset.id; render(true); },
  'm-sel': e => { const id = +e.dataset.id; e.checked ? S.mapsSel.add(id) : S.mapsSel.delete(id); mapsBar(); },
  'm-all': e => { $$('#mt input[data-act="m-sel"]').forEach(c => { c.checked = e.checked; const id = +c.dataset.id; e.checked ? S.mapsSel.add(id) : S.mapsSel.delete(id); }); mapsBar(); },
  'm-selmob': () => { S.mapsSel = new Set(S.mapsData.leads.filter(l => l.mobile).map(l => l.id)); $$('#mt input[data-act="m-sel"]').forEach(c => c.checked = S.mapsSel.has(+c.dataset.id)); mapsBar(); },
  'm-selnone': () => { S.mapsSel.clear(); $$('#mt input[data-act="m-sel"], #mt input[data-act="m-all"]').forEach(c => c.checked = false); mapsBar(); },
  'm-stop': guard(async () => { await POST(`/maps/jobs/${S.mapsJob}/cancel`); toast('Busca interrompida'); render(true); }),
  'm-del': guard(async () => { if (!await confirmBox('Excluir busca', 'A busca e as empresas encontradas serão apagadas. Contatos já importados continuam nas listas.', 'Excluir')) return; await DEL('/maps/jobs/' + S.mapsJob); S.mapsJob = null; S.mapsData = null; render(); }),
  'm-csv': () => {
    const { job, leads } = S.mapsData; const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '﻿' + ['Empresa;Telefone;Tipo;Endereco;Site;Nota', ...leads.map(l => [l.name, l.wa_phone, l.mobile ? 'celular' : 'fixo/outro', l.address, l.website, l.rating].map(q).join(';'))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `${job.query}-${job.location}.csv`.replace(/[^\w.\-]+/g, '_'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  'm-import': guard(async () => {
    const lists = await api('/lists'), { job } = S.mapsData, n = S.mapsSel.size; if (!n) return;
    const m = openModal('Importar para contatos', `<form id="fmi" class="stack">
      <p class="mut" style="margin:0"><b class="g">${num(n)}</b> empresa${n === 1 ? '' : 's'} vão virar contatos, com nome da empresa e as variáveis <span class="mono g">{{endereco}}</span>, <span class="mono g">{{cidade}}</span> e <span class="mono g">{{categoria}}</span>.</p>
      <div class="field"><label for="mi_t">Destino</label><select class="in" id="mi_t"><option value="new">Criar uma lista nova</option>${lists.map(l => `<option value="${l.id}">Adicionar a: ${esc(l.name)}</option>`).join('')}</select></div>
      <div class="field" id="mi_nw"><label for="mi_n">Nome da nova lista</label><input class="in" id="mi_n" value="${esc(job.query + ' · ' + job.location)}"></div>
      <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="mi_v" checked><span></span></span><span class="grow">Conferir no WhatsApp depois de importar<span class="hint" style="display:block">Telefones fixos e números sem WhatsApp ficam marcados e não recebem disparo.</span></span></label>
      <button class="btn pri" style="justify-content:center">${ic('upload', 'sm')}Importar ${num(n)}</button></form>`);
    $('#mi_t', m).onchange = e => { $('#mi_nw').hidden = e.target.value !== 'new'; };
    $('#fmi', m).onsubmit = guard(async ev => {
      ev.preventDefault(); const t = $('#mi_t').value;
      const r = await POST(`/maps/jobs/${job.id}/import`, { ids: [...S.mapsSel], list_id: t === 'new' ? null : +t, new_list_name: $('#mi_n').value.trim(), validate: $('#mi_v').checked });
      closeModal(); toast(`${num(r.added)} contatos importados${r.duplicates ? ` (${num(r.duplicates)} já existiam)` : ''}${r.validation?.started ? '. Conferindo no WhatsApp…' : r.validation?.reason ? '. ' + r.validation.reason : ''}`);
      S.listId = r.list_id; S.contactPage = 1; S.contactQ = ''; S.mapsJob = null; go('contacts');
    });
  }),
  'maps-test': guard(async () => {
    const r = $('#gk-res'); r.textContent = 'Testando…'; r.className = 'hint'; const k = $('#s_gk').value;
    try { await POST('/settings/test-maps', k ? { google_maps_key: k } : {}); r.innerHTML = '<span class="g">● Chave válida</span>'; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; }
  })
});

/* ================= actions / boot ================= */
/* ================= INSTAGRAM (não oficial) ================= */
const igpill = st => `<span class="pill ${st === 'open' ? 'ok' : st === 'connecting' ? 'wait' : 'off'}">${st === 'open' ? 'Conectada' : st === 'connecting' ? 'Verificação pendente' : 'Desconectada'}</span>`;
const IG_WARN = `<div class="card" style="border-color:rgba(240,183,72,.45);margin-bottom:14px"><b class="warn">Uso não oficial do Instagram</b><div class="hint" style="margin-top:4px">Este modo entra com usuário e senha e vai contra os termos do Instagram: as contas podem ser limitadas ou banidas. Use contas secundárias, comece com 20 a 40 DMs por dia, deixe intervalos longos e varie o texto. Quem não segue você recebe a DM em “solicitações de mensagem”.</div></div>`;
const igCard = i => `<div class="card inst">
  <div class="row nw"><div class="av ${i.status === 'open' ? '' : 'off'}">${esc(initials(i.label))}</div><div class="grow"><div class="ttl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</div><div class="hint mono">@${esc(i.ig_user)}</div></div>${igpill(i.status)}</div>
  ${i.note && i.status !== 'open' ? `<div class="hint warn">${esc(i.note)}</div>` : ''}
  <div><div class="row nw hint" style="justify-content:space-between;margin-bottom:5px"><span>DMs hoje</span><span class="mono">${i.sent_today} / ${i.daily_limit}</span></div><div class="bar ${i.sent_today / i.daily_limit > .85 ? 'warn' : ''}"><i style="width:${pct(i.sent_today, i.daily_limit)}%"></i></div></div>
  <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" data-act="inst-toggle" data-id="${i.id}" ${i.enabled ? 'checked' : ''}><span></span></span><span class="grow">Usar nas campanhas e automações</span></label>
  <div class="acts">${i.status === 'open' ? `<button class="btn sm" data-act="ig-fol" data-id="${i.id}">${ic('users', 'sm')}Seguidores</button><button class="btn sm" data-act="ig-logout" data-id="${i.id}">Desconectar</button>` : `<button class="btn sm pri" data-act="ig-login" data-id="${i.id}">Entrar</button>`}
    <button class="btn sm ghost" data-act="inst-edit" data-id="${i.id}">${ic('edit', 'sm')}Editar</button><button class="btn sm dng right" data-act="ig-del" data-id="${i.id}" aria-label="Excluir">${ic('trash', 'sm')}</button></div></div>`;
const autoCard = a => `<div class="card stack" style="gap:10px">
  <div class="row nw"><b class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name)}</b><span class="pill ${a.active ? 'ok run' : 'off'}">${a.active ? 'Ativa' : 'Pausada'}</span></div>
  <div class="hint">${a.type === 'comment' ? 'Comentário → DM' : 'Curtida → DM'} · @${esc(a.ig_user)} · ${esc(a.media_label || 'Últimas 5 publicações')}${a.keyword ? ' · palavra: ' + esc(a.keyword) : ''}</div>
  <div class="bub out" style="max-width:100%;align-self:stretch;max-height:120px;overflow:hidden">${fmtWA(previewText(a.message))}</div>
  <div class="row hint mono"><span>${num(a.triggered)} gatilhos</span><span>·</span><span>${num(a.pending)} na fila</span><span>·</span><span>${num(a.sent)} enviadas</span>${a.failed ? `<span>·</span><span class="bad">${num(a.failed)} falhas</span>` : ''}</div>
  <div class="row nw"><label class="switch" title="Ativar/pausar"><input type="checkbox" data-act="auto-toggle" data-id="${a.id}" ${a.active ? 'checked' : ''}><span></span></label><span class="grow"></span>
    <button class="btn sm" data-act="auto-log" data-id="${a.id}">Envios</button><button class="btn sm ghost" data-act="auto-edit" data-id="${a.id}">${ic('edit', 'sm')}</button><button class="btn sm dng ghost" data-act="auto-del" data-id="${a.id}" aria-label="Excluir">${ic('trash', 'sm')}</button></div></div>`;
PAGES.instagram = async () => {
  const [all, autos] = await Promise.all([api('/instances'), api('/ig/automations')]); const ins = all.filter(i => i.channel === 'instagram');
  const tab = S.tab.instagram || 'contas';
  $('#topact').innerHTML = tab === 'contas'
    ? `<button class="btn pri" data-act="ig-new">${ic('plus', 'sm')}Adicionar conta</button>`
    : `<button class="btn pri" data-act="auto-new">${ic('bolt', 'sm')}Nova automação</button>`;
  if (tab === 'automacoes') {
    return `${IG_WARN}${autos.length ? `<div class="cards">${autos.map(autoCard).join('')}</div>`
      : `<div class="empty"><b>Nenhuma automação</b>Mande uma DM automática para quem comentar uma palavra-chave ou curtir suas publicações.<br><button class="btn pri" style="margin-top:14px" data-act="auto-new">Criar automação</button></div>`}`;
  }
  return `${IG_WARN}${ins.length ? `<div class="cards">${ins.map(igCard).join('')}</div>`
    : `<div class="empty"><b>Nenhuma conta do Instagram</b>Adicione uma conta secundária para disparar DMs e criar automações.<br><button class="btn pri" style="margin-top:14px" data-act="ig-new">Adicionar conta</button></div>`}`;
};

/* ---------- Messenger (NÃO OFICIAL) ---------- */
const MSN_WARN = `<div class="card" style="border-color:rgba(240,183,72,.45);margin-bottom:14px"><b class="warn">Uso não oficial do Messenger</b><div class="hint" style="margin-top:4px">Este canal entra pela API privada do Facebook (o mesmo caminho do Instagram) e vai contra os termos da Meta: a conta pode ser limitada ou banida. Use uma <b>conta secundária</b> — a de atendimento, nunca a pessoal. Se o Facebook pedir confirmação de segurança, cole o cookie da sessão no lugar da senha. Aqui não há disparo em massa: o sistema só atende quem já escreveu.</div></div>`;
const msnCard = (i, auto) => `<div class="card inst">
  <div class="row nw"><div class="av ${i.status === 'open' ? '' : 'off'}">${esc(initials(i.label))}</div><div class="grow"><div class="ttl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</div><div class="hint mono">${esc(i.phone || i.profile_name || 'Messenger')}</div></div>${igpill(i.status)}</div>
  ${i.note && i.status !== 'open' ? `<div class="hint warn">${esc(i.note)}</div>` : ''}
  <div class="hint">${auto?.on ? 'Quem escreve na página recebe a <b>mensagem automática</b> configurada ao lado.' : 'Ninguém responde automaticamente ainda — configure a mensagem automática ao lado.'}</div>
  <div class="acts">${i.status === 'open' ? `<button class="btn sm" data-act="msn-logout" data-id="${i.id}">Desconectar</button>` : `<button class="btn sm pri" data-act="msn-login" data-id="${i.id}">Entrar</button>`}
    <button class="btn sm ghost" data-act="inst-edit" data-id="${i.id}">${ic('edit', 'sm')}Editar</button><button class="btn sm dng right" data-act="msn-del" data-id="${i.id}" aria-label="Excluir">${ic('trash', 'sm')}</button></div></div>`;
PAGES.messenger = async () => {
  const tab = S.tab.messenger || 'contas';
  if (tab === 'auto') {
    $('#topact').innerHTML = '';
    const a = await api('/msn/auto');
    return `${MSN_WARN}<div class="card" style="max-width:640px">
      <label class="row nw" style="cursor:pointer;margin-bottom:12px"><span class="switch"><input type="checkbox" id="ma_on" ${a.on ? 'checked' : ''}><span></span></span><span class="grow"><b>Responder automaticamente</b><div class="hint">Enquanto estiver ligado, quem escrever pela página do Messenger recebe só esta mensagem — <b>não cai no Atendimento nem na Atendente IA</b>.</div></span></label>
      <form id="fma" class="stack">
        <div class="field"><label for="ma_m">Mensagem automática</label><textarea class="in" id="ma_m" style="min-height:120px" placeholder="Oi! Recebemos sua mensagem e já já alguém te responde por aqui 🙂">${esc(a.message)}</textarea></div>
        <div class="field" style="max-width:260px"><label for="ma_h">Não repetir pela mesma pessoa durante (horas)</label><input class="in" id="ma_h" type="number" min="0" max="168" value="${a.hours}"><span class="hint">Se a mesma pessoa escrever de novo antes de passar esse tempo, não manda a mensagem de novo.</span></div>
        <button class="btn pri" style="justify-content:center;align-self:start">Salvar</button>
      </form></div>`;
  }
  if (tab === 'conversas') {
    $('#topact').innerHTML = '';
    return `${MSN_WARN}<div class="inbox"><div class="lst" id="clist"></div><div class="thread" id="cthread"><div class="empty" style="margin:auto;border:0"><b>Selecione uma conversa</b>As mensagens de quem escreve pela página aparecem aqui.</div></div></div>`;
  }
  const [all, auto] = await Promise.all([api('/instances'), api('/msn/auto')]); const ins = all.filter(i => i.channel === 'messenger');
  $('#topact').innerHTML = `<button class="btn pri" data-act="msn-new">${ic('plus', 'sm')}Adicionar conta</button>`;
  return `${MSN_WARN}<div class="row" style="margin:0 0 14px"><button class="btn" data-act="msn-test">${ic('chat', 'sm')}Testar serviço</button><span id="msn-res" class="hint"></span></div>${ins.length ? `<div class="cards">${ins.map(i => msnCard(i, auto)).join('')}</div>`
    : `<div class="empty"><b>Nenhuma conta do Messenger</b>Conecte a conta do Facebook que atende a página para falar com quem escreve por lá.<br><button class="btn pri" style="margin-top:14px" data-act="msn-new">Adicionar conta</button></div>`}`;
};
// trava o formulário e mostra o spinner "Conectando…" assim que a pessoa clica — antes só
// desabilitava o botão, sem nenhum sinal visível de que algo estava rolando, e a conta do
// Facebook/Instagram pode demorar bem mais que uma chamada normal pra responder (parecia
// que o clique "não tinha feito nada").
function conectando(modalEl, formId, ligar) {
  const f = $('#' + formId, modalEl); if (!f) return;
  const btn = f.querySelector('button[type="submit"], button:not([type])'); const st = $('#' + formId + '_st', modalEl);
  if (btn) btn.disabled = ligar;
  if (st) st.hidden = !ligar;
}
function msnLoginResult(res) {
  const st = res?.login?.status;
  if (st === 'open') { toast('Conta conectada'); return; }
  toast(res?.login?.message || 'Não foi possível entrar no Messenger', true);
}
function igLoginResult(res, onDone) {
  const st = res.login.status, id = res.account.id;
  if (st === 'open') { closeModal(); toast('Conta conectada'); onDone?.(); return; }
  if (st === '2fa' || st === 'challenge') {
    const m = openModal('Verificação do Instagram', `<p class="mut" style="margin:0">${esc(res.login.message)}</p><form id="f2" class="stack"><div class="field"><label for="g_c">Código</label><input class="in mono" id="g_c" inputmode="numeric" autocomplete="one-time-code" placeholder="123456"></div><div class="bad" id="g_e"></div>
      <div class="row nw hint" id="f2_st" style="gap:8px" hidden><span class="spinmini"></span><span>Confirmando…</span></div>
      <button class="btn pri" style="justify-content:center">Confirmar</button></form>`, '', false, () => render());
    $('#f2', m).onsubmit = async ev => { ev.preventDefault(); conectando(m, 'f2', true); try { const r = await POST(`/ig/accounts/${id}/login`, { code: $('#g_c').value.trim() }); igLoginResult(r, onDone); } catch (e) { $('#g_e').textContent = e.message; } finally { conectando(m, 'f2', false); } };
    return;
  }
  closeModal(); toast(res.login.message || 'Não foi possível entrar', true); render();
}
Object.assign(ACT, {
  'ig-new': () => {
    const m = openModal('Adicionar conta do Instagram', `<form id="fg" class="stack">
      <div class="card" style="border-color:rgba(240,183,72,.45);padding:12px"><span class="hint warn">Use uma conta secundária. A senha fica guardada criptografada no seu servidor, só para entrar de novo quando a sessão cair.</span></div>
      <div class="grid2"><div class="field"><label for="g_u">Usuário</label><input class="in" id="g_u" placeholder="@suaconta" autocomplete="off" required></div><div class="field"><label for="g_p">Senha</label><input class="in" id="g_p" type="password" autocomplete="new-password" required></div></div>
      <div class="grid2"><div class="field"><label for="g_l">Nome (opcional)</label><input class="in" id="g_l" placeholder="Ex.: Loja principal"></div><div class="field"><label for="g_d">Limite de DMs por dia</label><input class="in" id="g_d" type="number" min="1" value="40"></div></div>
      <div class="field"><label for="g_x">Proxy (opcional)</label><input class="in" id="g_x" placeholder="http://usuario:senha@host:porta" autocomplete="off"><span class="hint">Recomendado ao usar várias contas: um proxy residencial brasileiro por conta.</span></div>
      <div class="row nw hint" id="fg_st" style="gap:8px" hidden><span class="spinmini"></span><span>Conectando com o Instagram… pode levar até um minuto</span></div>
      <button class="btn pri" style="justify-content:center">${ic('insta', 'sm')}Entrar e conectar</button></form>`);
    $('#fg', m).onsubmit = guard(async e => { e.preventDefault(); conectando(m, 'fg', true); try { const r = await POST('/ig/accounts', { username: $('#g_u').value.trim(), password: $('#g_p').value, label: $('#g_l').value.trim(), daily_limit: +$('#g_d').value || 40, proxy: $('#g_x').value.trim() }); igLoginResult(r, () => render()); } finally { conectando(m, 'fg', false); } });
  },
  'ig-login': e => {
    const id = e.dataset.id, m = openModal('Entrar na conta', `<form id="fl2" class="stack"><div class="field"><label for="g_p2">Senha (deixe vazio para usar a salva)</label><input class="in" id="g_p2" type="password" autocomplete="new-password"></div><div class="field"><label for="g_c2">Código de verificação (se pedir)</label><input class="in mono" id="g_c2" inputmode="numeric" autocomplete="one-time-code"></div>
      <div class="row nw hint" id="fl2_st" style="gap:8px" hidden><span class="spinmini"></span><span>Conectando com o Instagram… pode levar até um minuto</span></div>
      <button class="btn pri" style="justify-content:center">Entrar</button></form>`);
    $('#fl2', m).onsubmit = guard(async ev => { ev.preventDefault(); conectando(m, 'fl2', true); try { const r = await POST(`/ig/accounts/${id}/login`, { password: $('#g_p2').value || undefined, code: $('#g_c2').value.trim() || undefined }); igLoginResult(r, () => render()); } finally { conectando(m, 'fl2', false); } });
  },
  'msn-new': () => {
    const m = openModal('Adicionar conta do Messenger', `<form id="fm" class="stack">
      <div class="card" style="border-color:rgba(240,183,72,.45);padding:12px"><span class="hint warn">Use uma conta secundária do Facebook — a de atendimento, nunca a pessoal. A senha (ou o cookie) fica guardada criptografada no seu servidor, só para entrar de novo quando a sessão cair.</span></div>
      <div class="grid2"><div class="field"><label for="m_e">E-mail do Facebook</label><input class="in" id="m_e" type="email" placeholder="voce@email.com" autocomplete="username"></div><div class="field"><label for="m_p">Senha</label><input class="in" id="m_p" type="password" autocomplete="new-password"></div></div>
      <div class="field"><label for="m_c">Cookie da sessão (se o Facebook pedir confirmação)</label><input class="in mono" id="m_c" placeholder="c_user=...; xs=..." autocomplete="off"><span class="hint">No Chrome: abra facebook.com logado → F12 → Application → Cookies → copie <b>c_user</b> e <b>xs</b> e cole aqui no formato <b>c_user=...; xs=...</b></span></div>
      <div class="grid2"><div class="field"><label for="m_l">Nome (opcional)</label><input class="in" id="m_l" placeholder="Ex.: Atendimento Facebook"></div><div class="field"><label for="m_d">Limite de mensagens por dia</label><input class="in" id="m_d" type="number" min="1" value="40"></div></div>
      <div class="field"><label for="m_x">Proxy (opcional)</label><input class="in" id="m_x" placeholder="http://usuario:senha@host:porta" autocomplete="off"><span class="hint">Recomendado ao usar várias contas: um proxy residencial brasileiro por conta.</span></div>
      <div class="row nw hint" id="fm_st" style="gap:8px" hidden><span class="spinmini"></span><span>Conectando com o Facebook… pode levar até um minuto</span></div>
      <button class="btn pri" style="justify-content:center">${ic('chat', 'sm')}Entrar e conectar</button></form>`);
    $('#fm', m).onsubmit = guard(async e => { e.preventDefault(); conectando(m, 'fm', true); try { const r = await POST('/msn/accounts', { email: $('#m_e').value.trim(), password: $('#m_p').value, cookie: $('#m_c').value.trim(), label: $('#m_l').value.trim(), daily_limit: +$('#m_d').value || 40, proxy: $('#m_x').value.trim() }); closeModal(); msnLoginResult(r); render(); } finally { conectando(m, 'fm', false); } });
  },
  'msn-login': e => {
    const id = e.dataset.id, m = openModal('Entrar na conta do Messenger', `<form id="fl3" class="stack"><div class="field"><label for="m_p3">Senha (deixe vazio para usar a salva)</label><input class="in" id="m_p3" type="password" autocomplete="new-password"></div><div class="field"><label for="m_c3">Cookie da sessão (só se pedir confirmação)</label><input class="in mono" id="m_c3" placeholder="c_user=...; xs=..." autocomplete="off"></div>
      <div class="row nw hint" id="fl3_st" style="gap:8px" hidden><span class="spinmini"></span><span>Conectando com o Facebook… pode levar até um minuto</span></div>
      <button class="btn pri" style="justify-content:center">Entrar</button></form>`);
    $('#fl3', m).onsubmit = guard(async ev => { ev.preventDefault(); conectando(m, 'fl3', true); try { const r = await POST(`/msn/accounts/${id}/login`, { password: $('#m_p3').value || undefined, cookie: $('#m_c3').value.trim() || undefined }); closeModal(); msnLoginResult(r); render(); } finally { conectando(m, 'fl3', false); } });
  },
  'msn-logout': guard(async e => { if (!await confirmBox('Desconectar conta', 'A sessão será encerrada no serviço. Para voltar a usar, é preciso entrar de novo.', 'Desconectar')) return; await POST(`/msn/accounts/${e.dataset.id}/logout`); toast('Conta desconectada'); render(); }),
  'msn-del': guard(async e => { if (!await confirmBox('Excluir conta', 'A conta será removida do sistema. O histórico das conversas é mantido.', 'Excluir')) return; await DEL('/instances/' + e.dataset.id); toast('Conta excluída'); render(); }),
  'msn-test': guard(async () => { const r = $('#msn-res'); r.textContent = 'Testando…'; r.className = 'hint'; try { const d = await api('/msn/health'); r.innerHTML = `<span class="g">● Serviço no ar · ${d.accounts} conta(s) logada(s)</span>`; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'ig-fol': guard(async e => {
    const id = +e.dataset.id; let timer = null, last = null;
    const m = openModal('Seguidores da conta', '<div class="empty" style="padding:30px">Carregando…</div>', '', false, () => clearInterval(timer));
    const [me, lists, jobs] = await Promise.all([api(`/ig/accounts/${id}/me`).catch(er => ({ error: er.message })), api('/lists'), api('/ig/follow-jobs')]);
    const igl = lists.filter(l => l.channel === 'instagram'), mine = jobs.find(j => j.instance_id === id && ['running', 'waiting'].includes(j.status));
    const body = html => { $('.mb', m).innerHTML = html; };
    const bar = j => { const tot = Math.min(j.limit_n || Infinity, me.followers || Infinity); return `<div class="bar" style="margin:10px 0"><i style="width:${j.status === 'done' ? 100 : isFinite(tot) ? pct(j.found, tot) : 0}%"></i></div>`; };
    const progress = j => {
      const run = ['running', 'waiting'].includes(j.status), st = { running: 'Importando…', waiting: 'Aguardando o Instagram liberar…', done: 'Concluído', cancelled: 'Interrompido', error: 'Parou com erro' }[j.status];
      body(`<div class="row nw"><b class="grow">${st}</b>${j.status === 'done' ? '<span class="pill ok">Pronto</span>' : run ? '<span class="pill ok run">Em andamento</span>' : `<span class="pill ${j.status === 'error' ? 'err' : 'off'}">${j.status === 'error' ? 'Erro' : 'Parado'}</span>`}</div>
        ${bar(j)}<div class="grid3" style="margin-bottom:12px"><div><div class="hint">Lidos</div><b class="mono">${num(j.found)}</b></div><div><div class="hint">Na lista</div><b class="mono g">${num(j.added)}</b></div><div><div class="hint">Ignorados</div><b class="mono">${num(j.skipped)}</b></div></div>
        ${j.note ? `<div class="hint ${j.status === 'error' ? 'bad' : 'warn'}" style="margin-bottom:10px">${esc(j.note)}</div>` : ''}
        <div class="hint" style="margin-bottom:12px">Lista: <b>${esc(j.list_name)}</b>. A importação continua mesmo se você fechar esta janela.</div>
        <div class="row">${run ? '<button class="btn dng" id="f_cancel">Interromper</button>' : ''}${j.status === 'error' || j.status === 'cancelled' ? '<button class="btn" id="f_resume">Continuar de onde parou</button>' : ''}<span class="grow"></span>
        ${j.status === 'done' || j.added ? `<button class="btn" id="f_list">Ver lista</button><button class="btn pri" id="f_camp">${ic('send', 'sm')}Criar campanha</button>` : ''}</div>`);
      const q = s => $(s, m);
      q('#f_cancel') && (q('#f_cancel').onclick = guard(async () => { await POST(`/ig/follow-jobs/${j.id}/cancel`); }));
      q('#f_resume') && (q('#f_resume').onclick = guard(async () => { await POST(`/ig/follow-jobs/${j.id}/resume`); watch(j.id); }));
      q('#f_list') && (q('#f_list').onclick = () => { closeModal(); go('contacts', { listId: j.list_id, contactPage: 1, contactQ: '' }); });
      q('#f_camp') && (q('#f_camp').onclick = () => { closeModal(); go('campaigns'); });
    };
    const watch = jid => {
      clearInterval(timer); const tick = async () => { try { const j = await api('/ig/follow-jobs/' + jid); const key = JSON.stringify([j.status, j.found, j.added, j.note]); if (key !== last) { last = key; progress(j); } if (!['running', 'waiting'].includes(j.status)) clearInterval(timer); } catch {} };
      tick(); timer = setInterval(tick, 2000);
    };
    if (mine) return watch(mine.id);
    if (me.error) return body(`<div class="hint bad">${esc(me.error)}</div>`);
    const form = () => {
      body(`<p class="mut" style="margin:0 0 12px"><b>@${esc(me.username)}</b> tem <b class="g">${num(me.followers)}</b> seguidores. Escolha quantos puxar para uma lista; depois é só criar uma campanha com ela.</p>
      <form id="ff" class="stack">
        <div class="grid2"><div class="field"><label for="f_n">Quantos seguidores</label><select class="in" id="f_n"><option value="0">Todos</option><option value="100">100</option><option value="500">500</option><option value="1000">1.000</option><option value="-1">Outra quantidade…</option></select></div>
        <div class="field" id="f_ow" hidden><label for="f_o">Quantidade</label><input class="in" id="f_o" type="number" min="1" value="300"></div></div>
        <div class="field"><label for="f_l">Salvar em</label><select class="in" id="f_l"><option value="">Nova lista…</option>${igl.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
        <div class="field" id="f_nw"><label for="f_nm">Nome da nova lista</label><input class="in" id="f_nm" value="Seguidores @${esc(me.username)}"></div>
        <label class="row nw" style="cursor:pointer"><span class="switch"><input type="checkbox" id="f_s" checked><span></span></span><span class="grow">Pular quem já recebeu DM desta conta<span class="hint" style="display:block">Quem pediu para sair nunca entra, independente disso.</span></span></label>
        <div class="card flat" style="border-color:rgba(240,183,72,.45);padding:12px"><div class="hint" id="f_est"></div><div class="hint" style="margin-top:6px">Mandar muitas DMs de uma vez é o que mais leva a bloqueio. O ZapFlow envia no limite diário da conta (<b>${num(me.daily_limit)}/dia</b>), com pausas, de forma espalhada.</div></div>
        <button class="btn pri" style="justify-content:center">${ic('users', 'sm')}Importar seguidores</button></form>`);
      const n = () => { const v = $('#f_n', m).value; return v === '-1' ? Math.max(1, +$('#f_o', m).value || 1) : +v || me.followers; };
      const est = () => { const t = Math.min(n(), me.followers || n()), d = Math.max(1, Math.ceil(t / Math.max(1, me.daily_limit))); $('#f_est', m).innerHTML = `Enviar para <b>${num(t)}</b> pessoas leva cerca de <b>${d} ${d > 1 ? 'dias' : 'dia'}</b> no limite atual.`; };
      $('#f_n', m).onchange = () => { $('#f_ow', m).hidden = $('#f_n', m).value !== '-1'; est(); }; $('#f_o', m).oninput = est; est();
      $('#f_l', m).onchange = ev => { $('#f_nw', m).hidden = !!ev.target.value; };
      $('#ff', m).onsubmit = guard(async ev => { ev.preventDefault(); ev.target.querySelector('button').disabled = true;
        const v = $('#f_n', m).value, limit = v === '-1' ? +$('#f_o', m).value : +v;
        try { const j = await POST(`/ig/accounts/${id}/followers`, { limit, list_id: +$('#f_l', m).value || undefined, list_name: $('#f_nm', m).value, skip_sent: $('#f_s', m).checked }); watch(j.id); }
        catch (er) { ev.target.querySelector('button').disabled = false; throw er; } });
    };
    form();
  }),
  'ig-logout': guard(async e => { if (!await confirmBox('Desconectar conta', 'A sessão será encerrada no serviço. Para voltar a usar, é preciso entrar de novo.', 'Desconectar')) return; await POST(`/instances/${e.dataset.id}/logout`); toast('Conta desconectada'); render(); }),
  'ig-del': guard(async e => { if (!await confirmBox('Excluir conta', 'A conta e as automações dela serão removidas do sistema. O histórico de campanhas é mantido.', 'Excluir')) return; await DEL('/instances/' + e.dataset.id); toast('Conta excluída'); render(); }),
  'ig-test': guard(async () => { const r = $('#ig-res'); r.textContent = 'Testando…'; r.className = 'hint'; try { const d = await api('/ig/health'); r.innerHTML = `<span class="g">● Serviço no ar · ${d.accounts} conta(s) logada(s)</span>`; } catch (e) { r.innerHTML = `<span class="bad">● ${esc(e.message)}</span>`; } }),
  'auto-toggle': guard(async e => { await PATCH('/ig/automations/' + e.dataset.id, { active: e.checked }); toast(e.checked ? 'Automação ativada' : 'Automação pausada'); render(true); }),
  'auto-del': guard(async e => { if (!await confirmBox('Excluir automação', 'A automação e o histórico de envios dela serão apagados.', 'Excluir')) return; await DEL('/ig/automations/' + e.dataset.id); render(); }),
  'auto-log': guard(async e => {
    const rows = await api(`/ig/automations/${e.dataset.id}/messages`);
    openModal('Envios da automação', rows.length ? `<div class="tblwrap"><table><thead><tr><th>Perfil</th><th>Status</th><th>Quando</th><th>Detalhe</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.handle ? '@' + esc(r.handle) : '—'}</td><td>${mpill(r.status)}</td><td class="hint mono">${fdt(r.sent_at)}</td><td class="hint">${esc(r.error || '')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">Nenhum gatilho ainda.</div>`, '', true);
  }),
  'auto-edit': guard(async e => {
    const a = (await api('/ig/automations')).find(x => x.id == e.dataset.id);
    const m = openModal('Editar automação', `<form id="fa" class="stack"><div class="field"><label for="a_n">Nome</label><input class="in" id="a_n" value="${esc(a.name)}" required></div>${a.type === 'comment' ? `<div class="field"><label for="a_k">Palavras-chave</label><input class="in" id="a_k" value="${esc(a.keyword)}" placeholder="quero, eu quero"><span class="hint">Separe por vírgula. Vazio = qualquer comentário.</span></div>` : ''}<div class="field"><label for="a_m">Mensagem</label><textarea class="in" id="a_m" style="min-height:130px" required>${esc(a.message)}</textarea></div><button class="btn pri" style="justify-content:center">Salvar</button></form>`);
    $('#fa', m).onsubmit = guard(async ev => { ev.preventDefault(); await PATCH('/ig/automations/' + a.id, { name: $('#a_n').value.trim(), keyword: $('#a_k')?.value, message: $('#a_m').value }); closeModal(); toast('Salvo'); render(); });
  }),
  'auto-new': guard(async () => {
    const accs = (await api('/instances')).filter(i => i.channel === 'instagram' && i.status === 'open');
    if (!accs.length) return toast('Conecte uma conta do Instagram primeiro', true);
    let type = 'comment', scope = 'last', picked = null;
    const m = openModal('Nova automação', `<form id="fa" class="stack">
      <div class="field"><label for="a_i">Conta</label><select class="in" id="a_i">${accs.map(i => `<option value="${i.id}">@${esc(i.ig_user)}</option>`).join('')}</select></div>
      <div class="field"><label>Quando</label><div class="row" id="a_t"><span class="chip on" data-k="comment">Alguém comentar</span><span class="chip" data-k="like">Alguém curtir</span></div><span class="hint" id="a_th"></span></div>
      <div class="field"><label>Em qual publicação</label><div class="row" id="a_s"><span class="chip on" data-k="last">Últimas 5 publicações</span><span class="chip" data-k="one">Uma publicação</span></div></div>
      <div class="field" id="a_one" hidden><label for="a_u">Link da publicação</label><div class="row nw"><input class="in" id="a_u" placeholder="https://www.instagram.com/p/XXXXXXX/"><button type="button" class="btn" id="a_pick">Escolher</button></div><div id="a_list" class="stack" style="gap:6px"></div></div>
      <div class="field" id="a_kw"><label for="a_k">Palavras-chave</label><input class="in" id="a_k" placeholder="quero, eu quero, link"><span class="hint">Separe por vírgula. Vazio = qualquer comentário recebe a DM.</span></div>
      <div class="field"><label for="a_m">Mensagem enviada por DM</label><textarea class="in" id="a_m" style="min-height:120px" required placeholder="{Oi|Olá}, {{primeiro_nome}}! Vi seu comentário 🖤 Segue o link: ..."></textarea><div class="vars">${['{{primeiro_nome}}', '{{usuario}}', '{{comentario}}', '{Oi|Olá|E aí}'].map(x => `<button type="button" data-act="auto-var" data-id="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>
      <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(110px,1fr))"><div class="field"><label for="a_d1">Intervalo mín. (s)</label><input class="in" id="a_d1" type="number" min="20" value="40"></div><div class="field"><label for="a_d2">Intervalo máx. (s)</label><input class="in" id="a_d2" type="number" min="20" value="120"></div><div class="field"><label for="a_w1">Das (h)</label><input class="in" id="a_w1" type="number" min="0" max="23" value="8"></div><div class="field"><label for="a_w2">Até (h)</label><input class="in" id="a_w2" type="number" min="1" max="24" value="22"></div></div>
      <button class="btn pri" style="justify-content:center">${ic('bolt', 'sm')}Criar e ativar</button></form>`, '', true);
    const sync = () => { $('#a_kw').hidden = type !== 'comment'; $('#a_one').hidden = scope !== 'one'; $('#a_th').textContent = type === 'like' ? 'Só recebe quem curtir depois de ativar a automação. Quem já tinha curtido não é avisado. O Instagram pode limitar a lista de curtidas.' : 'Só vale para comentários feitos depois de ativar a automação. Cada pessoa recebe no máximo uma DM por automação.'; };
    const chips = (id, cb) => $(id, m).addEventListener('click', ev => { const c = ev.target.closest('.chip'); if (!c) return; $$('.chip', $(id, m)).forEach(x => x.classList.toggle('on', x === c)); cb(c.dataset.k); sync(); });
    chips('#a_t', k => type = k); chips('#a_s', k => scope = k); sync();
    $('#a_pick', m).onclick = guard(async () => {
      const list = await api(`/ig/accounts/${$('#a_i').value}/media`); const box = $('#a_list', m);
      box.innerHTML = list.length ? list.map(x => `<button type="button" class="btn sm" style="justify-content:flex-start;white-space:normal;text-align:left" data-pk="${esc(x.pk)}" data-code="${esc(x.code)}">${esc(x.caption || 'Sem legenda')} <span class="hint mono">· ${num(x.like_count)} curtidas · ${num(x.comment_count)} comentários</span></button>`).join('') : '<span class="hint">Nenhuma publicação encontrada.</span>';
      box.onclick = ev => { const b = ev.target.closest('button[data-pk]'); if (!b) return; picked = { pk: b.dataset.pk, label: b.textContent.trim().slice(0, 100) }; $('#a_u').value = `https://www.instagram.com/p/${b.dataset.code}/`; box.innerHTML = `<span class="g hint">● Selecionada: ${esc(picked.label)}</span>`; };
    });
    $('#a_u', m).oninput = () => { picked = null; };
    $('#fa', m).onsubmit = guard(async ev => {
      ev.preventDefault(); const b = { instance_id: +$('#a_i').value, type, message: $('#a_m').value, keyword: $('#a_k').value, delay_min: +$('#a_d1').value, delay_max: +$('#a_d2').value, window_start: +$('#a_w1').value, window_end: +$('#a_w2').value };
      if (scope === 'one') { if (picked) { b.media_pk = picked.pk; b.media_label = picked.label; } else if ($('#a_u').value.trim()) b.media_url = $('#a_u').value.trim(); else return toast('Informe o link da publicação', true); }
      await POST('/ig/automations', b); closeModal(); toast('Automação criada'); render();
    });
  }),
  'auto-var': e => { const t = $('#a_m'); const a = t.selectionStart ?? t.value.length; t.setRangeText(e.dataset.id, a, t.selectionEnd ?? a, 'end'); t.focus(); }
});
Object.assign(ACT, {
  nav: e => go(e.dataset.page), goto: e => go(e.dataset.id), close: () => closeModal(), copy: e => copyText(e.dataset.id),
  menu: () => { $('#side').classList.toggle('open'); $('#scrim').classList.toggle('open'); }, logout: () => doLogout(),
  'theme-toggle': e => { const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; applyTheme(t); ls.set('zf_theme', t); e.innerHTML = ic(t === 'light' ? 'moon' : 'sun'); e.title = t === 'light' ? 'Mudar para escuro' : 'Mudar para claro'; },
  'acessivel-toggle': e => { const on = !document.documentElement.classList.contains('acessivel'); applyAcessivel(on); ls.set('zf_acessivel', on ? '1' : ''); e.classList.toggle('on', on); },
  'nav-toggle': e => { const fechado = !document.documentElement.classList.contains('navfechado'); applyNav(fechado); ls.set('zf_nav', fechado ? 'fechado' : ''); e.title = fechado ? 'Abrir menu' : 'Fechar menu'; },
  tab: e => { S.tab[e.dataset.page] = e.dataset.id; render(); }, cmdk: () => abrirCmdk(),
  'goto-saude': () => { S.tab.instances = 'saude'; go('instances'); }
});
document.addEventListener('click', e => { if (!e.target.closest('.atmais') || e.target.closest('.atmenu .mi')) $$('.atmenu').forEach(x => x.hidden = true); });
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b || b.type === 'checkbox') return; ACT[b.dataset.act]?.(b, e); });
document.addEventListener('change', e => { const b = e.target.closest('[data-act]'); if (b && b.type === 'checkbox') ACT[b.dataset.act]?.(b, e); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (CMDK) return fecharCmdk(); closeModal(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); CMDK ? fecharCmdk() : abrirCmdk(); }
  if (e.key === 'Enter' && e.target.matches('#nav a')) e.target.click();
});

/* ---------------- busca rápida (Ctrl+K) ----------------
   Com o painel cheio de telas, o atalho para pular direto para uma delas vale mais
   do que mais um botão. */
let CMDK = null, CMDK_BUSCA_T = null, CMDK_BUSCA_SEQ = 0; // a busca de conversas vai direto no servidor (?q=) — uma
// lista só com as 200 mais recentes em cache nunca ia achar uma conversa antiga que parou de aparecer ali
function abrirCmdk() {
  if (CMDK) return;
  const el = document.createElement('div'); el.className = 'cmdk';
  el.innerHTML = `<div class="box"><input id="ck_q" placeholder="Ir para uma tela, conversa ou contato…" autocomplete="off" spellcheck="false"><div class="list" id="ck_l"></div></div>`;
  document.body.append(el); CMDK = el;
  const q = $('#ck_q', el), lista = $('#ck_l', el);
  const todos = () => NAV_GROUPS.flatMap(g => g.items.filter(([k]) => canSee(k)).map(([k, l, i]) => ({ tipo: 'pagina', k, l, i, g: g.sec })));
  let achados = [];
  const desenhar = () => {
    lista.innerHTML = achados.length
      ? achados.map((x, n) => `<button data-n="${n}">${ic(x.i)}<span>${esc(x.l)}</span><span class="grp">${x.g}</span></button>`).join('')
      : `<div class="empty">Nada encontrado para "${esc(q.value)}".</div>`;
    $$('button', lista).forEach((b, n) => b.onclick = () => {
      const x = achados[n]; fecharCmdk();
      if (x.tipo === 'conversa') { S.atSel = x.k; go('atendimento'); } else go(x.k);
    });
  };
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    achados = todos().filter(x => !t || x.l.toLowerCase().includes(t) || x.k.includes(t));
    desenhar();
    clearTimeout(CMDK_BUSCA_T);
    if (t.length < 2) return;
    const minha = ++CMDK_BUSCA_SEQ;
    CMDK_BUSCA_T = setTimeout(() => {
      api(`/conversations?q=${encodeURIComponent(q.value.trim())}`).then(lista2 => {
        if (minha !== CMDK_BUSCA_SEQ || q.value.trim().toLowerCase() !== t) return; // a pessoa já digitou outra coisa
        achados = achados.concat(lista2.slice(0, 8).map(c => ({ tipo: 'conversa', k: c.instance_id + '|' + c.phone, l: c.name || who(c.channel, c.phone), i: 'chat', g: esc(c.instance_label || 'Conversa') })));
        desenhar();
      }).catch(() => {});
    }, 220);
  };
  draw();
  q.oninput = draw;
  q.onkeydown = e => { if (e.key === 'Enter') { const b = $('button', lista); if (b) b.click(); } };
  el.onmousedown = e => { if (e.target === el) fecharCmdk(); };
  q.focus();
}
function fecharCmdk() { if (CMDK) { CMDK.remove(); CMDK = null; } }

// Plano B quando o tempo real (SSE) não passa por um proxy: atualiza as telas ao vivo a cada 15 s.
setInterval(() => { if (DEMO || document.hidden || MODAL || !TOKEN) return; marcarPresenca(); if (sseOk) return; if (S.page === 'atendimento') { atRefresh(); if (S.atSel) atLoad(false); } else if (S.page === 'inbox') inboxRefresh(); else if (['dashboard', 'instances', 'instagram', 'campaigns', 'logs', 'maps', 'equipe'].includes(S.page) || (S.page === 'ia' && ['sug', 'conv'].includes(S.iaTab))) render(true, 'auto'); }, 15000);
// o motor da IA pode trocar (nuvem cai -> IA local assume) sem o painel receber nada: atualiza sozinho
setInterval(() => { if (DEMO || !TOKEN || document.hidden) return; pintarMotor(); }, 20000);

async function start() {
  try { const me = await api('/me'); S.user = me.user; S.role = me.role || 'admin'; S.nome = me.nome; S.avatar_url = me.avatar_url || ''; } catch { return loginView(); }
  shell(); connectEvents();
  const h0 = location.hash.slice(1), [h0page, h0sel] = h0.split(':'), h = PAGE_OF[h0page] || h0page;
  // "Saúde dos chips" virou aba do WhatsApp: o link antigo continua funcionando
  if (h === 'saude') { S.tab.instances = 'saude'; go('instances'); return; }
  // link direto para uma conversa (ex.: abrir o simulador numa aba nova já na conversa certa)
  if (h === 'atendimento' && h0sel) { go('atendimento', { atSel: decodeURIComponent(h0sel) }); return; }
  go(PAGES[h] ? h : (S.role === 'admin' ? 'dashboard' : 'atendimento'));
}
if (DEMO || TOKEN) start(); else loginView();
