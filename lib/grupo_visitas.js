// Avisa um grupo do WhatsApp (ex.: "Visitas Estrela de Davi") sempre que a IA marca ou cancela uma visita.
import { q1, getS } from './db.js';
import { log } from './bus.js';
import { getInst, sendText } from './instances.js';

export const MODELO_PADRAO = `📅 *NOVA VISITA MARCADA*

🗓️ *Dia:* {dia}
📍 *Endereço:* {endereco}
👤 *Cliente:* {cliente}
🏠 *Imóvel:* {codigo} – {imovel}
🔗 *Ver o imóvel:* {link}
📱 *WhatsApp do cliente:* {whatsapp}
🧑‍💼 *Corretor(a):* {corretor}

_Marcada pela {ia} pelo WhatsApp._`;

export const MODELO_CANCELADA = `❌ *VISITA CANCELADA*

🗓️ *Era:* {dia}
👤 *Cliente:* {cliente}
🏠 *Imóvel:* {codigo}
📱 *WhatsApp do cliente:* {whatsapp}

_O cliente cancelou pelo WhatsApp._`;

export const VARIAVEIS = ['dia', 'endereco', 'cliente', 'codigo', 'imovel', 'link', 'whatsapp', 'corretor', 'ia'];

export function foneBR(p) {
  const d = String(p || '').replace(/\D/g, ''); const m = d.match(/^55(\d{2})(9?\d{4})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]} · wa.me/${d}` : (d ? '+' + d + ' · wa.me/' + d : '');
}
export const linkImovel = (codigo, publicado = true) => {
  const base = getS('site_url').replace(/\/+$/, ''); return base && codigo && publicado !== false ? `${base}/site/imovel/${encodeURIComponent(codigo)}` : '';
};
/** Troca {variavel} e apaga a linha inteira quando a variável vier vazia (ex.: imóvel sem link). */
export function montar(modelo, v, vars = VARIAVEIS) {
  return String(modelo || '').split('\n').map(l => {
    let vazio = false; const out = l.replace(/\{(\w+)\}/g, (_, k) => { const x = v[k]; if (x === undefined || x === null || x === '') { if (vars.includes(k)) vazio = true; return ''; } return String(x); });
    return vazio ? null : out;
  }).filter(l => l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const grupoConfig = () => ({ ativo: getS('visitas_grupo_ativo') === '1', instancia: +getS('visitas_grupo_instancia') || 0, jid: getS('visitas_grupo_jid'),
  nome: getS('visitas_grupo_nome'), modelo: getS('visitas_grupo_modelo') || MODELO_PADRAO, cancelar: getS('visitas_grupo_cancelar') !== '0' });

export function dadosVisita(v, phone, nomeWhats) {
  return { dia: v.quando || '', endereco: v.endereco || '', cliente: v.cliente || nomeWhats || 'Cliente', codigo: v.imovel || '', imovel: v.titulo || '',
    link: linkImovel(v.imovel, v.publicado_site), whatsapp: foneBR(phone), corretor: v.corretor || '', ia: getS('ia_nome') || 'IA' };
}

async function enviar(texto, origem) {
  const c = grupoConfig(); if (!c.jid.endsWith('@g.us')) throw new Error('Escolha o grupo de visitas');
  const i = getInst(c.instancia); if (!i) throw new Error('Escolha por qual número o aviso sai');
  if (i.status !== 'open') throw new Error(`O número ${i.label} está desconectado`);
  await sendText(i.name, c.jid, texto, 1500);
  log('info', 'visitas', `${origem} enviado no grupo ${c.nome || c.jid} (${i.label})`);
}

export async function avisarVisita(v, phone, nomeWhats) {
  const c = grupoConfig(); if (!c.ativo || !c.jid) return;
  try { await enviar(montar(c.modelo, dadosVisita(v, phone, nomeWhats)), 'Aviso de visita'); }
  catch (e) { log('warn', 'visitas', `Não consegui avisar o grupo de visitas: ${e.message}`); }
}
export async function avisarCancelamento(row, phone, nomeWhats) {
  const c = grupoConfig(); if (!c.ativo || !c.jid || !c.cancelar) return;
  const v = { quando: row?.quando, imovel: row?.imovel, cliente: row?.cliente, corretor: row?.corretor };
  try { await enviar(montar(MODELO_CANCELADA, dadosVisita(v, phone, nomeWhats)), 'Aviso de cancelamento'); }
  catch (e) { log('warn', 'visitas', `Não consegui avisar o cancelamento no grupo: ${e.message}`); }
}
// o cliente avisou que está chegando: o corretor fica sabendo na hora
export async function avisarChegada(v, phone, nomeWhats) {
  const c = grupoConfig(); if (!c.ativo || !c.jid) return;
  const d = dadosVisita(v, phone, nomeWhats);
  const texto = montar(`🚶 *CLIENTE CHEGANDO PARA A VISITA*

👤 *Cliente:* {cliente}
🗓️ *Visita:* {dia}
📍 *Endereço:* {endereco}
🏠 *Imóvel:* {codigo} – {imovel}
📱 *WhatsApp do cliente:* {whatsapp}
🧑‍💼 *Corretor(a):* {corretor}`, d);
  try { await enviar(texto, 'Aviso de chegada'); }
  catch (e) { log('warn', 'visitas', `Não consegui avisar a chegada no grupo: ${e.message}`); }
}
export const exemplo = () => ({ quando: 'seg 30/11 às 10:00', endereco: 'Rua Ervin Fuhrmann, nº 11, Jardim Varginha, São Paulo', cliente: 'Carla Souza', imovel: '012', titulo: '4 COMODOS', publicado_site: true, corretor: 'Rubia' });
export async function testarGrupo(modelo) {
  const texto = '🧪 *TESTE — pode ignorar*\n\n' + montar(modelo || grupoConfig().modelo, dadosVisita(exemplo(), '5511987650001'));
  await enviar(texto, 'Teste'); return { ok: true, texto };
}
export const previa = modelo => montar(modelo || grupoConfig().modelo, dadosVisita(exemplo(), '5511987650001'));
