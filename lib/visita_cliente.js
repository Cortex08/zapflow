// O que o CLIENTE recebe sobre a visita: a confirmação (com o local), o pedido de
// "me avisa quando estiver chegando" (numa mensagem separada, logo abaixo), a despedida
// com o dia certo ("Até amanhã!", "Até quarta!") e os lembretes. É a mesma ideia do
// grupo de visitas, só que para o cliente.
import { getS } from './db.js';
import { montar, linkImovel } from './grupo_visitas.js';

export const MODELO_CLIENTE = `✅ *Visita confirmada!*

🗓️ *Dia:* {dia}
📍 *Endereço:* {endereco}
🏠 *Imóvel:* {imovel}
🔗 *Ver o imóvel:* {link}
🧑‍💼 *Corretor(a):* {corretor}

{ate}`;

export const MODELO_LEMBRETE_VESPERA = `Oi{nome}! Passando pra lembrar da sua visita *{quando}* 😊

📍 {endereco}

Está tudo certo pra você? Se precisar remarcar, é só me falar por aqui.`;

export const MODELO_LEMBRETE_HORAS = `Oi{nome}! Daqui a pouco, *{quando}*, é a sua visita 😊

📍 {endereco}

{chegada}`;

// mandada um tempo DEPOIS da visita, só pra quem ainda não voltou a falar — "como foi, ainda
// está interessado(a)?" — pra não deixar o lead esfriar só porque ninguém retomou o contato
export const MODELO_POSVISITA = `Oi{nome}! Passou pela visita *{imovel}* e fiquei pensando em você 😊

O que achou? Ainda está em dúvida entre outras opções, ou já consegue me dizer se faz sentido seguir com esse imóvel?`;

// {mapa} continua disponível para quem quiser pôr o link do Google Maps na mensagem
export const VARIAVEIS_CLIENTE = ['dia', 'endereco', 'mapa', 'imovel', 'link', 'corretor', 'chegada', 'ate'];
const VARS_LEMBRETE = ['quando', 'endereco', 'chegada'];
const VARS_POSVISITA = ['imovel', 'endereco', 'corretor'];

export const PERGUNTA_CHEGADA = 'Quando você estiver chegando no local, consegue me avisar por aqui? Assim o corretor já te espera 😊';

export const clienteConfig = () => ({
  local: getS('visita_cli_local') !== '0',          // manda endereço + link na confirmação
  chegada: getS('visita_cli_chegada') !== '0',      // "quando estiver chegando, me avisa?"
  lembrete: getS('visita_cli_lembrete') !== '0',    // lembretes automáticos
  vespera: getS('visita_cli_vespera') !== '0',      // lembrete na véspera
  horaVespera: /^\d{2}:\d{2}$/.test(getS('visita_cli_hora_vespera')) ? getS('visita_cli_hora_vespera') : '18:00',
  horasAntes: Math.min(12, Math.max(0, Number(getS('visita_cli_horas_antes') || 2))),  // 0 = desligado
  modelo: getS('visita_cli_modelo') || MODELO_CLIENTE,
  posVisita: getS('visita_cli_posvisita') === '1',  // desligado por padrão: é mensagem nova, sem pedir não manda sozinha
  horasPos: Math.min(72, Math.max(1, Number(getS('visita_cli_horas_pos') || 20))),
  modeloPos: getS('visita_cli_modelo_pos') || MODELO_POSVISITA,
});

export function textoPosVisita(v, modeloPos) {
  const c = clienteConfig(); if (modeloPos) c.modeloPos = modeloPos;
  const primeiro = String(v.cliente || '').trim().split(/\s+/)[0];
  const dados = { nome: primeiro && !/simulador|teste/i.test(primeiro) ? ' ' + primeiro : '', imovel: v.titulo || v.imovel || 'o imóvel', endereco: v.endereco || '', corretor: v.corretor || '' };
  return montar(c.modeloPos, dados, VARS_POSVISITA);
}

const tz = () => getS('timezone') || 'America/Sao_Paulo';
const isoHoje = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaSemana = data => { const [y, m, d] = data.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const diffDias = (a, b) => { const p = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 86400e3); };

/** "2026-12-07 15:00" → o instante (ms) no fuso da imobiliária */
export function epochDe(inicio) {
  const m = String(inicio || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const alvo = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: tz(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(alvo)).reduce((o, p) => (o[p.type] = p.value, o), {});
  const comoLocal = Date.UTC(+partes.year, +partes.month - 1, +partes.day, +partes.hour % 24, +partes.minute);
  return alvo - (comoLocal - alvo);
}

/** "hoje às 15:00" / "amanhã (terça, 08/12) às 15:00" / "quarta, 09/12 às 15:00" */
export function quandoTexto(inicio) {
  const [data, hora] = String(inicio || '').split(/[ T]/);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data || '')) return String(inicio || '');
  const [, mo, dd] = data.split('-');
  const n = diffDias(isoHoje(), data), sem = DIAS[diaSemana(data)];
  const h = hora ? ` às ${hora.slice(0, 5)}` : '';
  if (n === 0) return `hoje (${dd}/${mo})${h}`;
  if (n === 1) return `amanhã (${sem}, ${dd}/${mo})${h}`;
  return `${sem}, ${dd}/${mo}${h}`;
}

/** A despedida com o dia certo: "Até mais tarde!", "Até amanhã!", "Até quarta!", "Até dia 15/12!" */
export function ateQuando(inicio) {
  const data = String(inicio || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return 'Até lá! 😊';
  const n = diffDias(isoHoje(), data);
  if (n <= 0) return 'Até mais tarde! 😊';
  if (n === 1) return 'Até amanhã! 😊';
  if (n < 7) return `Até ${DIAS[diaSemana(data)]}! 😊`;
  const [, mo, dd] = data.split('-');
  return `Até dia ${dd}/${mo}! 😊`;
}

export const mapaLink = endereco => endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}` : '';

/** v = { inicio, endereco, titulo, imovel, corretor, publicado_site } */
export function confirmacaoVisita(v, modelo) {
  const c = clienteConfig(); if (modelo) c.modelo = modelo;
  const dados = {
    dia: quandoTexto(v.inicio) || v.quando || '',
    endereco: c.local ? (v.endereco || '') : '',
    mapa: c.local ? mapaLink(v.endereco) : '',
    imovel: v.titulo || '',
    link: c.local ? linkImovel(v.imovel, v.publicado_site) : '',
    corretor: v.corretor || '',
    chegada: c.chegada ? PERGUNTA_CHEGADA : '',
    ate: ateQuando(v.inicio),
  };
  return montar(c.modelo, dados, VARIAVEIS_CLIENTE);
}

/** As mensagens que saem quando a visita é marcada, uma atrás da outra:
    1) a confirmação; 2) "quando estiver chegando, consegue me avisar?" (se ligado e se a
    mensagem personalizada já não tiver a pergunta via {chegada}). */
export function mensagensConfirmacao(v) {
  const c = clienteConfig();
  const out = [confirmacaoVisita(v)];
  if (c.chegada && !c.modelo.includes('{chegada}')) out.push(PERGUNTA_CHEGADA);
  return out;
}

export function textoLembrete(v, tipo) {
  const c = clienteConfig();
  const primeiro = String(v.cliente || '').trim().split(/\s+/)[0];
  const dados = {
    nome: primeiro && !/simulador|teste/i.test(primeiro) ? ' ' + primeiro : '',
    quando: quandoTexto(v.inicio) || v.quando || '',
    endereco: v.endereco || '',
    chegada: c.chegada ? PERGUNTA_CHEGADA : 'Qualquer coisa, é só me chamar por aqui.',
  };
  return montar(tipo === 'vespera' ? MODELO_LEMBRETE_VESPERA : MODELO_LEMBRETE_HORAS, dados, VARS_LEMBRETE);
}

/** O cliente avisou que está chegando? (só vale no dia da visita) */
export const CHEGANDO = /\b(cheguei|chegamos|t[oô] chegando|tou chegando|estou chegando|estamos chegando|chegando a[ií]|chegando j[aá]|j[aá] (estou|to|t[oô]|tou) a[ií]|(estou|to|t[oô]|tou) (aqui )?(na|em) frente|(estou|to|t[oô]|tou) na porta|(estou|to|t[oô]|tou) aqui|5 minutos|cinco minutos|to perto|t[oô] perto|estou perto)\b/i;

export const visitaDeHoje = v => v && String(v.inicio || '').slice(0, 10) === isoHoje();

/** "ótima semana" depois de marcar uma visita para amanhã não faz sentido: troca pela despedida certa */
export function ajustarDespedida(texto, inicio) {
  if (!inicio) return texto;
  const ate = ateQuando(inicio).replace(/ 😊$/, '');
  return String(texto || '').replace(/\b(tenha (uma|um) )?([óo]tim[ao]|boa|bom|excelente) (semana|fim de semana|final de semana)\b[!.]?/gi, ate + '!')
    .replace(/!!+/g, '!');
}
