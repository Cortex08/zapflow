// Painel de resultados: funil (mensagem → resposta → visita → contrato), tempo de resposta, equipe e campanhas.
import { q, q1, getS } from './db.js';
import { crmCall } from './ia.js';

const DAY = 86400e3;
const AUTOR = `COALESCE(o.autor, CASE WHEN EXISTS(SELECT 1 FROM ia_enviadas e WHERE e.external_id=o.external_id) THEN 'ia'
  WHEN EXISTS(SELECT 1 FROM messages mm WHERE mm.external_id=o.external_id) THEN 'campanha' ELSE 'celular' END)`;
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

export async function resultados(dias = 30) {
  dias = [7, 30, 90].includes(+dias) ? +dias : 30; const desde = Date.now() - dias * DAY;

  // conversas que começaram/receberam mensagem no período
  const convs = q(`SELECT instance_id, phone, MIN(ts) first_in FROM inbox WHERE direction='in' AND ts>=? GROUP BY instance_id, phone`, desde);
  // mensagens do período com o autor de cada resposta
  const rows = q(`SELECT o.instance_id, o.phone, o.direction, o.ts, CASE WHEN o.direction='out' THEN ${AUTOR} END autor
    FROM inbox o WHERE o.ts>=? ORDER BY o.instance_id, o.phone, o.ts, o.id`, desde);

  const tempos = {}; const respondeu = new Set(), porIa = new Set(), porHumano = new Set();
  let key = '', pend = null;
  for (const r of rows) {
    const k = r.instance_id + '|' + r.phone; if (k !== key) { key = k; pend = null; }
    if (r.direction === 'in') { if (pend === null) pend = r.ts; continue; }
    if (r.autor === 'campanha' || r.autor === 'envio rápido') continue;
    respondeu.add(k); (r.autor === 'ia' ? porIa : porHumano).add(k);
    if (pend !== null) { (tempos[r.autor] ||= []).push(r.ts - pend); pend = null; }
  }
  const todos = Object.values(tempos).flat(), hum = Object.entries(tempos).filter(([a]) => a !== 'ia').flatMap(([, v]) => v);
  const t = a => ({ mediana_s: a.length ? Math.round(med(a) / 1000) : null, media_s: a.length ? Math.round(avg(a) / 1000) : null, ate5min: a.length ? Math.round(a.filter(x => x <= 300e3).length * 100 / a.length) : null, n: a.length });

  const vis = q1(`SELECT COUNT(*) marcadas, SUM(status='cancelada') canceladas FROM ia_visitas WHERE ts>=?`, desde);
  let crm = null; try { if (getS('crm_token')) crm = await crmCall('ia_resultados', { p_desde: new Date(desde).toISOString() }); } catch { crm = null; }

  // equipe
  const users = q('SELECT username, nome, role FROM users WHERE ativo=1');
  const ev = q('SELECT quem, tipo, COUNT(*) n FROM atend_eventos WHERE ts>=? GROUP BY quem, tipo', desde);
  const evN = (u, tipos) => ev.filter(e => e.quem === u && tipos.includes(e.tipo)).reduce((a, e) => a + e.n, 0);
  const respostas = q(`SELECT ${AUTOR} autor, COUNT(*) n FROM inbox o WHERE o.direction='out' AND o.ts>=? GROUP BY 1`, desde);
  const rN = a => respostas.find(r => r.autor === a)?.n || 0;
  const equipe = [
    { quem: 'ia', nome: getS('ia_nome') || 'IA', tipo: 'IA', mensagens: rN('ia'), tempo: t(tempos.ia || []), assumiu: 0, finalizou: 0, visitas: vis.marcadas || 0 },
    ...users.map(u => ({ quem: u.username, nome: u.nome || u.username, tipo: u.role === 'admin' ? 'Administrador' : 'Atendente', mensagens: rN(u.username), tempo: t(tempos[u.username] || []), assumiu: evN(u.username, ['assumiu', 'transferiu']), finalizou: evN(u.username, ['finalizou']) })),
    ...(rN('celular') ? [{ quem: 'celular', nome: 'Pelo celular', tipo: 'Celular', mensagens: rN('celular'), tempo: t(tempos.celular || []), assumiu: 0, finalizou: 0 }] : [])
  ];

  // campanhas: quem respondeu em até 7 dias e quem marcou visita depois (a subquery de
  // "responderam" tinha teto de 7 dias, mas a de "visitas" não tinha NENHUM — então uma visita
  // marcada meses depois de uma campanha antiga continuava contando pra ela, e pior: um mesmo
  // telefone que recebeu mensagem de VÁRIAS campanhas ao longo do tempo tinha a mesma visita
  // contada em todas elas de uma vez (v.ts>m.sent_at batia pra qualquer campanha anterior),
  // inflando o total de visitas de campanhas antigas. Agora usa a mesma janela de 7 dias dos
  // dois lados, igual ao "responderam" (bug corrigido em dez/2026).
  const campanhas = q(`SELECT c.id, c.name, COUNT(*) enviados,
      SUM(EXISTS(SELECT 1 FROM inbox i WHERE i.direction='in' AND substr(i.phone,-8)=substr(m.phone,-8) AND i.ts>m.sent_at AND i.ts<m.sent_at+?)) responderam,
      SUM(EXISTS(SELECT 1 FROM ia_visitas v WHERE substr(v.phone,-8)=substr(m.phone,-8) AND v.ts>m.sent_at AND v.ts<m.sent_at+?)) visitas
    FROM messages m JOIN campaigns c ON c.id=m.campaign_id
    WHERE m.sent_at>=? AND m.status IN ('sent','delivered','read') GROUP BY c.id ORDER BY responderam DESC, enviados DESC LIMIT 15`, 7 * DAY, 7 * DAY, desde)
    .map(c => ({ ...c, taxa: c.enviados ? Math.round(c.responderam * 1000 / c.enviados) / 10 : 0 }));

  // série diária
  const serie = []; const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: getS('timezone') || 'America/Sao_Paulo' });
  const porDia = {}, visDia = {};
  for (const c of convs) { const d = fmt.format(c.first_in); porDia[d] = (porDia[d] || 0) + 1; }
  for (const v of q('SELECT ts FROM ia_visitas WHERE ts>=?', desde)) { const d = fmt.format(v.ts); visDia[d] = (visDia[d] || 0) + 1; }
  for (let k = dias - 1; k >= 0; k--) { const d = fmt.format(Date.now() - k * DAY); serie.push({ dia: d, conversas: porDia[d] || 0, visitas: visDia[d] || 0 }); }

  return {
    dias, funil: { conversas: convs.length, respondidas: [...respondeu].filter(k => convs.some(c => c.instance_id + '|' + c.phone === k)).length,
      pela_ia: porIa.size, por_humano: porHumano.size, visitas: vis.marcadas || 0, visitas_canceladas: vis.canceladas || 0 },
    tempo: { geral: t(todos), ia: t(tempos.ia || []), humano: t(hum) }, crm, equipe, campanhas, serie
  };
}
