// Histórico antigo de uma conversa — puxado direto da Evolution, sob pedido.
//
// O ZapFlow só grava no seu próprio banco o que chega pelo webhook, dali pra frente
// (desde que a conexão foi criada aqui). Mensagens de antes disso — ex.: a atendente já
// conversava com esse cliente há 3 semanas, antes do número ser ligado no ZapFlow — não
// entram sozinhas. Só que a própria Evolution guarda (sincronizado do WhatsApp quando o
// número conecta) um histórico de mensagens de cada conversa, e dá pra pedir com o
// endpoint /chat/findMessages. Essa função busca esse histórico e preenche o que estiver
// faltando no nosso inbox, sem duplicar o que já tínhamos — e guarda quanto por cento do
// que a Evolution diz ter a gente já conseguiu trazer pra cá, pra mostrar pro atendente.
import { db, q, q1, run, registerSchema } from './db.js';
import { evo } from './evo.js';
import { textOf } from './webhook.js';
import { enc } from './util.js';
import { currentCompanyId, withCompany } from './tenancy.js';
import { log, emit } from './bus.js';

registerSchema(raw => raw.exec(`CREATE TABLE IF NOT EXISTS historico_status(
  instance_id INTEGER NOT NULL, phone TEXT NOT NULL, total INTEGER, percentual INTEGER, atualizado_em INTEGER,
  PRIMARY KEY(instance_id, phone));`));
// Job de "completar histórico de todas as conversas" (botão no painel, dispara sob pedido do
// admin — não roda sozinho). Guardamos 1 linha por execução pra dar pra acompanhar o progresso
// na tela (quantas conversas já foram, quantas mensagens novas apareceram) e pra saber se já
// tem um rodando (não deixa começar 2 ao mesmo tempo pra não martelar a Evolution em dobro).
registerSchema(raw => raw.exec(`CREATE TABLE IF NOT EXISTS historico_jobs(
  id INTEGER PRIMARY KEY, iniciado_em INTEGER, finalizado_em INTEGER DEFAULT 0, status TEXT DEFAULT 'rodando',
  total INTEGER DEFAULT 0, verificadas INTEGER DEFAULT 0, novas INTEGER DEFAULT 0, erro TEXT DEFAULT '');`));

// a Evolution devolve formatos um pouco diferentes conforme a versão: às vezes uma lista
// pura, às vezes dentro de messages.records (paginado), às vezes messages direto.
function registros(d) {
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.messages?.records)) return d.messages.records;
  if (Array.isArray(d?.messages)) return d.messages;
  if (Array.isArray(d?.records)) return d.records;
  return [];
}
// quando a resposta vem paginada, algumas versões da Evolution avisam o total de
// mensagens que ela tem guardado pra essa conversa (não só o que veio nessa página) —
// é esse número que usamos pra calcular quanto por cento já trouxemos pra cá.
function totalDe(d) {
  const t = d?.messages?.total ?? d?.messages?.totalItems ?? d?.total ?? d?.totalItems;
  return Number.isFinite(t) ? t : null;
}
function paginaDe(d) {
  const pag = d?.messages?.pages ?? d?.totalPages, atual = d?.messages?.currentPage ?? d?.page;
  return Number.isFinite(pag) && Number.isFinite(atual) ? { pag, atual } : null;
}
const MAX_PAGINAS = 20; // trava de segurança — não fica puxando página atrás de página pra sempre

/** Última porcentagem calculada pra essa conversa (fica no banco, sobrevive mesmo quando
 *  o cooldown abaixo pula uma nova busca na Evolution — assim a tela sempre tem algo pra
 *  mostrar). `null` quando a gente nunca conseguiu saber (ou a Evolution dessa pessoa não
 *  informa o total). */
export const jaBuscou = (iid, phone) => !!q1('SELECT 1 FROM historico_status WHERE instance_id=? AND phone=?', iid, phone);
export function status(iid, phone) {
  const r = q1('SELECT total, percentual, atualizado_em FROM historico_status WHERE instance_id=? AND phone=?', iid, phone);
  return r && r.percentual != null ? { percentual: r.percentual, total: r.total, atualizado_em: r.atualizado_em } : null;
}

// Isso roda sozinho toda vez que alguém ABRE a conversa (não fica repetindo nos
// atualizações automáticas de 15 em 15s, só no abrir) — mas se a mesma conversa for
// aberta de novo em seguida (ou por outra atendente, em outra aba), não martela a
// Evolution de novo: espera passar esse tempo antes de buscar de novo.
// Multi-empresa: id de instância não é único globalmente — sem a empresa na chave, o cooldown
// de uma empresa podia pular por engano a busca de outra empresa com o mesmo id local.
const ultimaBusca = new Map(); // "empresa:instance_id|phone" -> timestamp da última busca
const COOLDOWN = 5 * 60e3;

/** Busca o histórico da conversa com `phone` na conexão `inst` e grava o que faltar.
 *  Devolve { encontradas, novas, percentual, total } — "encontradas" é tudo que a Evolution
 *  tinha pra essa conversa (somando todas as páginas), "novas" é só o que a gente não tinha
 *  gravado ainda. "percentual" é quanto por cento do total que a Evolution relata já está
 *  salvo aqui (null se essa versão da Evolution não informar o total). Se já tiver buscado
 *  essa mesma conversa há pouco tempo, nem chama a Evolution de novo (pulado:true) — nesse
 *  caso devolve a última porcentagem conhecida (se tiver), pra tela não ficar sem nada. */
export async function buscarHistorico(inst, phone, { forcar = false } = {}) {
  const chave = `${currentCompanyId()}:${inst.id}|${phone}`, agora = Date.now();
  if (!forcar) {
    const ultima = ultimaBusca.get(chave);
    if (ultima && agora - ultima < COOLDOWN) return { encontradas: 0, novas: 0, pulado: true, ...status(inst.id, phone) };
  }
  ultimaBusca.set(chave, agora);
  const remoteJid = phone + '@s.whatsapp.net';
  let encontradas = 0, novas = 0, total = null, page = 1, assinaturaAnterior = null;
  for (; page <= MAX_PAGINAS; page++) {
    const d = await evo('POST', '/chat/findMessages/' + enc(inst.name), { where: { key: { remoteJid } }, limit: 1000, page }, 30000);
    const regs = registros(d);
    // algumas Evolutions dizem "tem mais páginas" mas ignoram o `page` que a gente manda e
    // devolvem sempre a mesma coisa — sem essa checagem, ficaríamos martelando a mesma
    // página MAX_PAGINAS vezes à toa toda vez que alguém abre a conversa.
    const assinatura = regs.length ? regs[0]?.key?.id + '|' + regs[regs.length - 1]?.key?.id : '';
    if (page > 1 && assinatura === assinaturaAnterior) break;
    assinaturaAnterior = assinatura;
    encontradas += regs.length;
    if (total == null) total = totalDe(d);
    for (const m of regs) {
      const key = m.key || {};
      const text = textOf(m); if (!text) continue;
      const id = key.id || null;
      if (id && q1('SELECT id FROM inbox WHERE external_id=?', id)) continue; // já tínhamos essa
      const bruto = Number(m.messageTimestamp) || 0;
      const ts = bruto > 1e12 ? bruto : (bruto ? bruto * 1000 : Date.now());
      const dir = key.fromMe ? 'out' : 'in';
      // marca como lida (read=1) mesmo as recebidas — são antigas, não é "mensagem nova chegando"
      try {
        run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,ts_envio,read) VALUES(?,?,?,?,?,?,?,?,1)',
          inst.id, phone, dir === 'in' ? (m.pushName || '') : '', dir, text, id, ts, ts);
        novas++;
      } catch { /* sem id (não dá pra saber se já tinha) ou external_id repetido — pula */ }
    }
    const pg = paginaDe(d);
    if (!pg || pg.atual >= pg.pag || !regs.length) break; // sem mais páginas (ou essa Evolution nem pagina)
  }
  let percentual = null;
  // marca que essa conversa JÁ foi puxada pelo menos uma vez (mesmo quando a Evolution não
  // informa o total) — a IA usa isso pra não buscar de novo a cada mensagem (ver atender)
  if (total == null) { try { run(`INSERT INTO historico_status(instance_id,phone,total,percentual,atualizado_em) VALUES(?,?,NULL,NULL,?)
      ON CONFLICT(instance_id,phone) DO UPDATE SET atualizado_em=excluded.atualizado_em`, inst.id, phone, agora); } catch {} }
  if (total != null) {
    const local = q1('SELECT COUNT(*) n FROM inbox WHERE instance_id=? AND phone=?', inst.id, phone)?.n || 0;
    percentual = total > 0 ? Math.max(0, Math.min(100, Math.round(100 * local / total))) : 100;
    run(`INSERT INTO historico_status(instance_id,phone,total,percentual,atualizado_em) VALUES(?,?,?,?,?)
      ON CONFLICT(instance_id,phone) DO UPDATE SET total=excluded.total, percentual=excluded.percentual, atualizado_em=excluded.atualizado_em`,
      inst.id, phone, total, percentual, agora);
  }
  return { encontradas, novas, percentual, total };
}

/* ---- "Completar histórico de todas as conversas" (botão no painel, sob pedido do admin) ----
   Criado em 30/dez/2026: durante a janela em que o webhook ficou recusando mensagens recebidas
   (chave desatualizada — ver server.js), tudo que chegou nesse intervalo nunca foi gravado no
   nosso banco, mesmo a Evolution tendo recebido. buscarHistorico() já sabia resgatar isso
   conversa por conversa (sob pedido, ao abrir); isso aqui faz o mesmo pra TODAS as conversas
   de uma vez, de propósito devagar (meio segundo entre cada uma) pra não martelar a Evolution. */
export function statusCompletarTudo() {
  return q1('SELECT id, iniciado_em, finalizado_em, status, total, verificadas, novas, erro FROM historico_jobs ORDER BY id DESC LIMIT 1') || null;
}
export function iniciarCompletarTudo() {
  const atual = statusCompletarTudo();
  if (atual && atual.status === 'rodando') return atual; // já tem um rodando pra essa empresa — não duplica
  const companyId = currentCompanyId();
  const jobId = run("INSERT INTO historico_jobs(iniciado_em,status) VALUES(?,'rodando')", Date.now()).id;
  rodarCompletarTudo(companyId, jobId).catch(e => {
    try { run("UPDATE historico_jobs SET status='erro', erro=?, finalizado_em=? WHERE id=?", String(e.message || e), Date.now(), jobId); } catch {}
    log('error', 'historico', `Completar histórico de todas as conversas: ${e.message}`);
  });
  return statusCompletarTudo();
}
async function rodarCompletarTudo(companyId, jobId) {
  await withCompany(companyId, async () => {
    const alvos = [];
    for (const inst of q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp'"))
      for (const r of q('SELECT DISTINCT phone FROM inbox WHERE instance_id=?', inst.id)) alvos.push({ inst, phone: r.phone });
    run('UPDATE historico_jobs SET total=? WHERE id=?', alvos.length, jobId);
    let verificadas = 0, novas = 0;
    for (const { inst, phone } of alvos) {
      try { novas += (await buscarHistorico(inst, phone, { forcar: true })).novas || 0; }
      catch (e) { log('warn', 'historico', `Completar histórico de ${phone} (${inst.label || inst.name}): ${e.message}`); }
      verificadas++;
      run('UPDATE historico_jobs SET verificadas=?, novas=? WHERE id=?', verificadas, novas, jobId);
      await new Promise(r => setTimeout(r, 250));
    }
    run("UPDATE historico_jobs SET status='concluido', finalizado_em=? WHERE id=?", Date.now(), jobId);
    log('info', 'historico', `Completar histórico de todas as conversas: ${verificadas} conversa(s) verificada(s), ${novas} mensagem(ns) nova(s) encontrada(s)`);
    if (novas) emit({ type: 'inbox' });
  });
}
