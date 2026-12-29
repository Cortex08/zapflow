// Central de atendimento: fila, assumir, finalizar, devolver à IA, etiquetas e anotações.
// Trabalha junto com a Atendente IA: quem está "em atendimento" fica sem IA até ser finalizado.
import { db, q, q1, run, numS, getS, registerSchema } from './db.js';
import { emit, log } from './bus.js';
import * as ia from './ia.js';
import * as waLabels from './wa_labels.js';
import { getInst, sendText } from './instances.js';
import { status as historicoStatus } from './historico.js';

registerSchema(raw => {
  raw.exec(`
CREATE TABLE IF NOT EXISTS atendimentos(
  instance_id INTEGER NOT NULL, phone TEXT NOT NULL,
  status TEXT DEFAULT 'aberto', responsavel TEXT DEFAULT '', tags TEXT DEFAULT '[]', nota TEXT DEFAULT '',
  assumido_em INTEGER DEFAULT 0, finalizado_em INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0, fora_horario_em INTEGER DEFAULT 0,
  PRIMARY KEY(instance_id, phone));
CREATE TABLE IF NOT EXISTS atend_eventos(id INTEGER PRIMARY KEY, ts INTEGER, instance_id INTEGER, phone TEXT, tipo TEXT, quem TEXT);
CREATE INDEX IF NOT EXISTS ix_atev ON atend_eventos(ts);
-- uma pesquisa de satisfação pendente/respondida por conversa (a mais recente substitui a anterior)
CREATE TABLE IF NOT EXISTS pesquisas(instance_id INTEGER NOT NULL, phone TEXT NOT NULL, enviado_em INTEGER DEFAULT 0,
  nota INTEGER, respondido_em INTEGER DEFAULT 0, PRIMARY KEY(instance_id, phone));
`);
  try { raw.exec('ALTER TABLE atendimentos ADD COLUMN fora_horario_em INTEGER DEFAULT 0'); } catch {}   // quem já tinha o banco antigo
});
const evento = (iid, phone, tipo, quem) => { try { run('INSERT INTO atend_eventos(ts,instance_id,phone,tipo,quem) VALUES(?,?,?,?,?)', Date.now(), iid, phone, tipo, quem || ''); } catch {} };

const get = (iid, phone) => q1('SELECT * FROM atendimentos WHERE instance_id=? AND phone=?', iid, phone);
function save(iid, phone, f) {
  const cur = get(iid, phone) || { status: 'aberto', responsavel: '', tags: '[]', nota: '', assumido_em: 0, finalizado_em: 0, fora_horario_em: 0 };
  const n = { ...cur, ...f };
  run(`INSERT INTO atendimentos(instance_id,phone,status,responsavel,tags,nota,assumido_em,finalizado_em,updated_at,fora_horario_em) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(instance_id,phone) DO UPDATE SET status=excluded.status, responsavel=excluded.responsavel, tags=excluded.tags, nota=excluded.nota,
    assumido_em=excluded.assumido_em, finalizado_em=excluded.finalizado_em, updated_at=excluded.updated_at, fora_horario_em=excluded.fora_horario_em`,
    iid, phone, n.status, n.responsavel || '', n.tags || '[]', n.nota || '', n.assumido_em || 0, n.finalizado_em || 0, Date.now(), n.fora_horario_em || 0);
  emit({ type: 'atendimento' });
}
// A IA fica quieta enquanto um humano atende. Antes essa pausa valia 30 dias: como quase ninguém
// clica em "Finalizar", a IA ficava muda para sempre em todas as conversas. Agora vale o mesmo
// tempo de ia_pausa_horas (12h por padrão) e "Finalizar"/"Devolver à IA" liberam na hora.
const PAUSA_HUMANO = () => Math.max(1, numS('ia_pausa_horas', 12));

waLabels.ganchos.atribuir = (iid, phone, username) => assumir(iid, phone, username, true);

export function assumir(iid, phone, quem = '', forcar = false) {
  const a = get(iid, phone);
  if (a?.status === 'em_atendimento') {
    if (quem && (!a.responsavel || a.responsavel === 'celular' || (forcar && a.responsavel !== quem))) { save(iid, phone, { responsavel: quem }); evento(iid, phone, a.responsavel ? 'transferiu' : 'assumiu', quem); }
  } else { save(iid, phone, { status: 'em_atendimento', responsavel: quem, assumido_em: Date.now() }); evento(iid, phone, 'assumiu', quem); }
  // no simulador a IA nunca "é assumida": o admin tem que continuar vendo as sugestões para treinar
  if (getInst(iid)?.channel === 'simulado') return;
  ia.pausar(iid, phone, PAUSA_HUMANO(), 'em atendimento humano');
  run("UPDATE ia_sugestoes SET status='substituida' WHERE instance_id=? AND phone=? AND status='pendente'", iid, phone);
  // se a IA tinha reservado um horário na agenda para essa sugestão, ele volta: o humano assume
  ia.liberarSugestao?.(iid, phone, 'atendente assumiu').catch(() => {});
}
export async function finalizar(iid, phone, quem = '') {
  save(iid, phone, { status: 'finalizado', finalizado_em: Date.now() }); ia.retomar(iid, phone); evento(iid, phone, 'finalizou', quem || get(iid, phone)?.responsavel);
  const inst = getInst(iid);
  // pesquisa de satisfação: só no WhatsApp de verdade (é a mesma trava do "buscar histórico" —
  // Instagram/Messenger não mandam texto solto pelo mesmo caminho, e o simulador não é cliente de verdade).
  if (inst && (inst.channel || 'whatsapp') === 'whatsapp' && getS('pesquisa_on') === '1') {
    const msg = String(getS('pesquisa_msg') || '').trim();
    if (msg) {
      run(`INSERT INTO pesquisas(instance_id,phone,enviado_em,nota,respondido_em) VALUES(?,?,?,NULL,0)
        ON CONFLICT(instance_id,phone) DO UPDATE SET enviado_em=excluded.enviado_em, nota=NULL, respondido_em=0`, iid, phone, Date.now());
      try {
        const ext = await sendText(inst.name, phone, msg, 700);
        run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,1)', iid, phone, '', 'out', msg, ext || null, Date.now());
        emit({ type: 'inbox' });
      } catch (e) { log('warn', 'atendimento', `Não consegui mandar a pesquisa de satisfação para ${phone}: ${e.message}`); }
    }
  }
}
// alguém respondeu a pesquisa de satisfação (um número de 0 a 10) em vez de uma mensagem de
// verdade: guarda a nota, agradece e NÃO deixa virar mensagem normal (não reabre a conversa,
// não vai para a IA). Devolve true quando consumiu a mensagem.
export async function capturarPesquisa(inst, phone, text) {
  const pend = q1('SELECT enviado_em FROM pesquisas WHERE instance_id=? AND phone=? AND enviado_em>0 AND respondido_em=0 AND enviado_em>?', inst.id, phone, Date.now() - 48 * 3600e3);
  if (!pend) return false;
  const m = String(text).trim().match(/^(10|\d)$/); if (!m) return false;
  // só é nota se a pesquisa ainda for a ÚLTIMA coisa que a gente mandou e o cliente não falou
  // nada no meio. Antes, por 48h, QUALQUER número solto virava nota e sumia: o cliente
  // voltava, a IA perguntava "quantos quartos?" (ou o atendente mandava um menu de 1 a 6),
  // ele respondia "2" — e a resposta era engolida como nota da pesquisa, sem ir pra IA nem
  // pro atendimento.
  const outDepois = q1("SELECT COUNT(*) n FROM inbox WHERE instance_id=? AND phone=? AND direction='out' AND ts>?", inst.id, phone, pend.enviado_em + 15000).n;
  const inDepois = q1("SELECT COUNT(*) n FROM inbox WHERE instance_id=? AND phone=? AND direction='in' AND ts>?", inst.id, phone, pend.enviado_em).n;
  if (outDepois > 0 || inDepois > 1) return false;   // (a própria mensagem com o número já está gravada: conta 1)
  const nota = +m[1];
  run('UPDATE pesquisas SET nota=?, respondido_em=? WHERE instance_id=? AND phone=?', nota, Date.now(), inst.id, phone);
  log('info', 'atendimento', `${phone} deu nota ${nota}/10 para o atendimento`);
  const obrigado = String(getS('pesquisa_agradecimento') || '').trim();
  if (obrigado) {
    try {
      const ext = await sendText(inst.name, phone, obrigado, 600);
      run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,1)', inst.id, phone, '', 'out', obrigado, ext || null, Date.now());
      emit({ type: 'inbox' });
    } catch {}
  }
  return true;
}
export function devolverIa(iid, phone, quem = '') { save(iid, phone, { status: 'aberto', responsavel: '' }); ia.retomar(iid, phone, true); evento(iid, phone, 'devolveu_ia', quem); }
export function transferir(iid, phone, para, quem) {
  const a = get(iid, phone); save(iid, phone, { status: 'em_atendimento', responsavel: para, assumido_em: a?.assumido_em || Date.now() });
  evento(iid, phone, 'transferiu', para); log('info', 'atendimento', `${quem} passou o atendimento de ${phone} para ${para}`);
  if (getInst(iid)?.channel === 'simulado') return;   // simulador: a IA continua sugerindo mesmo "transferido"
  ia.pausar(iid, phone, PAUSA_HUMANO(), 'em atendimento humano');
}
export function anotar(iid, phone, { tags, nota }) {
  const f = {};
  if (tags !== undefined) f.tags = JSON.stringify([...new Set((Array.isArray(tags) ? tags : []).map(t => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 12));
  if (nota !== undefined) f.nota = String(nota).slice(0, 4000);
  save(iid, phone, f);
}

// true quando essa conversa NÃO vai ficar com a Atendente IA agora (ou seja, cairia na fila
// para um humano) — mesma regra do classify() lá embaixo, usada tanto para decidir se manda o
// aviso de fora de horário quanto para a distribuição automática (nenhum dos dois deve "roubar"
// uma conversa que a IA ainda vai responder sozinha).
function semIaAgora(inst, phone) {
  const c = ia.cfg();
  const ic = q1('SELECT paused_until, handoff FROM ia_conversas WHERE instance_id=? AND phone=?', inst.id, phone);
  const iaOn = c.enabled && (inst.channel || 'whatsapp') === 'whatsapp' && (!c.instances.length || c.instances.includes(inst.id))
    && !c.ignorar.includes(String(phone).slice(-8)) && !ic?.handoff && !(ic?.paused_until > Date.now());
  return !iaOn;
}
function dentroDoHorarioAtendimento() {
  // só para o teste automatizado conseguir simular "de madrugada"/"de dia" sem depender da hora real
  if (process.env.FORA_HORARIO_FORCAR === '1') return false;
  if (process.env.FORA_HORARIO_FORCAR === '0') return true;
  const ini = Math.max(0, Math.min(23, numS('horario_aten_inicio', 8)));
  const fim = Math.max(1, Math.min(24, numS('horario_aten_fim', 20)));
  const h = +new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date());
  return h >= ini && h < fim;
}
async function enviarForaDeHorario(inst, phone) {
  const ini = Math.max(0, Math.min(23, numS('horario_aten_inicio', 8))), fim = Math.max(1, Math.min(24, numS('horario_aten_fim', 20)));
  const msg = String(getS('fora_horario_msg') || '').replace('{inicio}', ini).replace('{fim}', fim).trim(); if (!msg) return;
  save(inst.id, phone, { fora_horario_em: Date.now() });
  let ext = null;
  try { ext = await sendText(inst.name, phone, msg, 600); } catch (e) { log('warn', 'atendimento', `Não consegui mandar o aviso de fora de horário para ${phone}: ${e.message}`); return; }
  try { run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,1)', inst.id, phone, '', 'out', msg, ext || null, Date.now()); emit({ type: 'inbox' }); } catch {}
}
function agentesElegiveis(iid) {
  return q("SELECT username, instances FROM users WHERE ativo=1 AND role='atendente'")
    .filter(u => { const a = JSON.parse(u.instances || '[]'); return !a.length || a.map(Number).includes(+iid); })
    .map(u => u.username);
}
function distribuirSeNecessario(inst, phone) {
  if (getS('distribuicao_on') !== '1') return;
  const a = get(inst.id, phone);
  if (a && (a.status === 'em_atendimento' || a.status === 'finalizado')) return;   // já tem dono, ou já foi encerrada
  if (!semIaAgora(inst, phone)) return;   // a IA ainda vai responder essa: a distribuição não disputa com ela
  const elegiveis = agentesElegiveis(inst.id).sort(); if (!elegiveis.length) return;
  const carga = new Map(elegiveis.map(u => [u, 0]));
  for (const r of q(`SELECT responsavel, COUNT(*) n FROM atendimentos WHERE status='em_atendimento' AND responsavel IN (${elegiveis.map(() => '?').join(',')}) GROUP BY responsavel`, ...elegiveis)) carga.set(r.responsavel, r.n);
  const escolhido = elegiveis.reduce((a, b) => (carga.get(b) < carga.get(a) ? b : a));
  assumir(inst.id, phone, escolhido);
  log('info', 'atendimento', `${phone} distribuído automaticamente para ${escolhido}`);
}

/* ---- ganchos do webhook ---- */
export function onInbound(inst, phone) {
  const a = get(inst.id, phone);
  if (a?.status === 'finalizado') { save(inst.id, phone, { status: 'aberto', responsavel: '' }); log('info', 'atendimento', `Conversa com ${phone} reaberta (nova mensagem)`); }
  else emit({ type: 'atendimento' });
  if (getS('fora_horario_on') === '1' && !dentroDoHorarioAtendimento() && semIaAgora(inst, phone)) {
    const ultimo = get(inst.id, phone)?.fora_horario_em || 0;
    if (Date.now() - ultimo > Math.max(1, numS('fora_horario_cooldown_h', 6)) * 3600e3) enviarForaDeHorario(inst, phone).catch(() => {});
  }
  distribuirSeNecessario(inst, phone);
}
export function onOutbound(inst, phone, extId) {
  if (!extId) return;
  setTimeout(() => {
    if (q1('SELECT 1 FROM ia_enviadas WHERE external_id=?', extId)) return;      // foi a IA
    if (q1('SELECT 1 FROM messages WHERE external_id=?', extId)) return;         // foi campanha
    const a = get(inst.id, phone); if (a?.status === 'em_atendimento') return;
    assumir(inst.id, phone, 'celular');
  }, 5200);
}

/* ---- listas ---- */
const DAY = 86400e3;
function base() {
  // ANTES tinha "WHERE ts>hoje-30 dias" aqui: um cliente que escreveu e nunca foi respondido (ex.:
  // IA fora do ar, número caiu, feriado) e só voltou a aparecer depois de 30 dias sumia da Fila,
  // do Atendendo e da IA inteiros — o atendente não tinha como nem saber que ele existia. O
  // LIMIT 500 (pelas mais recentes) já segura o tamanho da consulta; não precisa também esconder
  // conversa por ela ser "velha" — só "Finalizados" tem corte por data (linha abaixo), de propósito.
  return q(`
    SELECT b.instance_id, ins.label instance_label, COALESCE(ins.channel,'whatsapp') channel, b.phone, b.last_ts, b.last_in_ts, b.unread,
      (SELECT text FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone ORDER BY ts DESC,id DESC LIMIT 1) last_text,
      (SELECT direction FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone ORDER BY ts DESC,id DESC LIMIT 1) last_dir,
      COALESCE((SELECT name FROM inbox x WHERE x.instance_id=b.instance_id AND x.phone=b.phone AND name<>'' ORDER BY ts DESC LIMIT 1),(SELECT name FROM contacts c WHERE substr(c.phone,-8)=substr(b.phone,-8) AND name<>'' LIMIT 1),'') name,
      a.status, a.responsavel, a.tags, a.assumido_em, a.finalizado_em,
      ic.paused_until, ic.handoff, ic.motivo
    FROM (SELECT instance_id, phone, MAX(ts) last_ts, MAX(CASE WHEN direction='in' THEN ts END) last_in_ts,
            SUM(CASE WHEN direction='in' AND read=0 THEN 1 ELSE 0 END) unread, SUM(direction='in') ins_n
          FROM inbox GROUP BY instance_id, phone HAVING ins_n>0) b
    JOIN instances ins ON ins.id=b.instance_id AND COALESCE(ins.channel,'whatsapp')<>'simulado'
    LEFT JOIN atendimentos a ON a.instance_id=b.instance_id AND a.phone=b.phone
    LEFT JOIN ia_conversas ic ON ic.instance_id=b.instance_id AND ic.phone=b.phone
    ORDER BY b.last_ts DESC LIMIT 500`);
}
function classify(r, c) {
  if (r.status === 'finalizado') return 'finalizados';
  if (r.status === 'em_atendimento') return 'atendendo';
  const iaOn = c.enabled && r.channel === 'whatsapp' && (!c.instances.length || c.instances.includes(r.instance_id))
    && !c.ignorar.includes(String(r.phone).slice(-8)) && !r.handoff && !(r.paused_until > Date.now());
  return iaOn ? 'ia' : 'fila';
}
export function listar(aba = 'fila', instsPermitidas = null) {
  const c = ia.cfg(); const rows = base(); const counts = { fila: 0, aguardando: 0, atendendo: 0, ia: 0, finalizados: 0 }; const out = [];
  // conversas com sugestão da IA esperando um clique (uma consulta só, não uma por linha) —
  // vira o selo "Sugestão pronta" na lista, pra equipe ver de longe quem dá pra responder já
  const comSugestao = new Set(q("SELECT DISTINCT instance_id||'|'||phone k FROM ia_sugestoes WHERE status='pendente'").map(x => x.k));
  for (const r of rows) {
    if (instsPermitidas && !instsPermitidas.has(r.instance_id)) continue; // atendente só vê os números dela
    const k = classify(r, c);
    if (k === 'finalizados' && r.finalizado_em < Date.now() - 7 * DAY) continue;
    const esperando = k !== 'finalizados' && r.last_dir === 'in';
    counts[k]++; if (k === 'fila' && esperando) counts.aguardando++;
    if (aba !== 'todas' && k !== aba) continue;
    out.push({ aba: k, instance_id: r.instance_id, instance_label: r.instance_label, channel: r.channel, phone: r.phone, name: r.name, last_text: r.last_text, last_dir: r.last_dir,
      last_ts: r.last_ts, unread: r.unread, esperando, espera_desde: esperando ? r.last_in_ts : null, responsavel: r.responsavel || '',
      tags: JSON.parse(r.tags || '[]'), handoff: !!r.handoff, motivo: r.handoff ? r.motivo : '',
      sugestao: comSugestao.has(r.instance_id + '|' + r.phone), analisando: ia.analisando(r.instance_id, r.phone) });
  }
  if (aba === 'fila' || aba === 'atendendo') out.sort((a, b) => (b.esperando - a.esperando) || (a.esperando ? a.espera_desde - b.espera_desde : b.last_ts - a.last_ts));
  return { rows: out, counts };
}
// quem está esperando há mais tempo do que o configurado (sla_alerta_min, 15min por padrão) —
// o painel usa isso para tocar um aviso (som/toast) mesmo em outra tela, não só dentro da Fila.
export function contagem(instsPermitidas) {
  const { rows, counts } = listar('fila', instsPermitidas);
  const min = Math.max(1, numS('sla_alerta_min', 15));
  const alertas = rows.filter(r => r.esperando && Date.now() - r.espera_desde >= min * 60e3)
    .sort((a, b) => a.espera_desde - b.espera_desde).slice(0, 12)
    .map(r => ({ instance_id: r.instance_id, phone: r.phone, name: r.name, instance_label: r.instance_label, espera_desde: r.espera_desde }));
  return { ...counts, alertas, sla_alerta_min: min };
}

export function detalhe(iid, phone) {
  const a = get(iid, phone) || { status: 'aberto', responsavel: '', tags: '[]', nota: '' };
  const tail = String(phone).slice(-8);
  const listas = q("SELECT DISTINCT l.name FROM contacts c JOIN lists l ON l.id=c.list_id WHERE substr(c.phone,-8)=? LIMIT 10", tail).map(x => x.name);
  const campanhas = q(`SELECT c.name, MAX(m.sent_at) sent_at FROM messages m JOIN campaigns c ON c.id=m.campaign_id
    WHERE substr(m.phone,-8)=? AND m.status IN ('sent','delivered','read') GROUP BY c.id ORDER BY sent_at DESC LIMIT 5`, tail);
  const prim = q1('SELECT MIN(ts) t, COUNT(*) n FROM inbox WHERE instance_id=? AND phone=?', iid, phone);
  const sug = q1("SELECT id, texto FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente' ORDER BY id DESC LIMIT 1", iid, phone);
  const r = base().find(x => x.instance_id === +iid && x.phone === phone);
  return { status: a.status, aba: r ? classify(r, ia.cfg()) : 'fila', responsavel: a.responsavel, tags: JSON.parse(a.tags || '[]'), nota: a.nota,
    assumido_em: a.assumido_em, ia: ia.iaState(iid, phone), listas, campanhas, primeiro_contato: prim?.t || null, mensagens: prim?.n || 0, sugestao: sug || null,
    analisando: !sug && ia.analisando(iid, phone), etiquetas_whatsapp: waLabels.deChat(iid, phone), historico: historicoStatus(iid, phone) };
}
export const todasTags = () => [...new Set(q("SELECT tags FROM atendimentos WHERE tags<>'[]'").flatMap(r => JSON.parse(r.tags || '[]')))].sort();

// Painel só do admin: como está o atendimento de cada funcionário — conversas que assumiu/
// finalizou e, juntando com a IA, quantas sugestões usou como veio ou editou antes de mandar.
export function metricas(dias = 30) {
  const d0 = Date.now() - Math.max(1, dias) * 86400e3;
  const porPessoa = q(`SELECT responsavel quem, SUM(status='finalizado') finalizados, COUNT(*) total
    FROM atendimentos WHERE responsavel<>'' AND updated_at>? GROUP BY responsavel`, d0);
  const sug = ia.metricasSugestoes(dias);
  const nomes = Object.fromEntries(q("SELECT username, nome FROM users WHERE ativo=1").map(u => [u.username, u.nome || u.username]));
  const porUsuario = new Map();
  const pega = quem => { if (!porUsuario.has(quem)) porUsuario.set(quem, { quem, nome: nomes[quem] || quem, conversas: 0, finalizados: 0, sugestoes_aprovadas: 0, sugestoes_editadas: 0 }); return porUsuario.get(quem); };
  for (const p of porPessoa) Object.assign(pega(p.quem), { conversas: p.total, finalizados: p.finalizados });
  for (const s of sug.porPessoa) if (s.quem !== '(sem registro)') Object.assign(pega(s.quem), { sugestoes_aprovadas: s.aprovadas, sugestoes_editadas: s.editadas });
  // nota da pesquisa de satisfação: liga quem respondeu (pesquisas) a quem tinha finalizado aquela
  // conversa pouco antes (atend_eventos) — não dá pra guardar o nome direto na pesquisa porque ela é
  // mandada DEPOIS do finalizar, sem saber ainda se o cliente vai responder.
  for (const p of q('SELECT instance_id, phone, nota, enviado_em FROM pesquisas WHERE respondido_em>0 AND enviado_em>?', d0)) {
    const quem = q1("SELECT quem FROM atend_eventos WHERE instance_id=? AND phone=? AND tipo='finalizou' AND ts<=? ORDER BY ts DESC LIMIT 1", p.instance_id, p.phone, p.enviado_em)?.quem;
    if (!quem) continue;
    const o = pega(quem); (o._notas = o._notas || []).push(p.nota);
  }
  const lista = [...porUsuario.values()].map(({ _notas, ...p }) => ({ ...p, pct_editada: (p.sugestoes_aprovadas + p.sugestoes_editadas) ? Math.round(p.sugestoes_editadas * 100 / (p.sugestoes_aprovadas + p.sugestoes_editadas)) : 0,
    media_pesquisa: _notas?.length ? +(_notas.reduce((a, b) => a + b, 0) / _notas.length).toFixed(1) : null }))
    .sort((a, b) => b.conversas - a.conversas);
  return { dias, geradas: sug.geradas, descartadas: sug.descartadas, pessoas: lista };
}

// quando a IA marca/cancela visita: etiqueta + linha nas anotações
ia.ganchos.visita = (iid, phone, v, cancelada) => {
  const a = get(iid, phone); const tags = new Set(JSON.parse(a?.tags || '[]'));
  const quando = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date());
  let linha;
  if (v) { tags.add('visita marcada'); linha = `📅 ${quando} — IA marcou visita: imóvel ${v.imovel}, ${v.quando}${v.corretor ? ' com ' + v.corretor : ''}.`; }
  else { tags.delete('visita marcada'); linha = `📅 ${quando} — cliente cancelou a visita de ${cancelada}.`; }
  save(iid, phone, { tags: JSON.stringify([...tags]), nota: [a?.nota, linha].filter(Boolean).join('\n').slice(-4000) });
};
