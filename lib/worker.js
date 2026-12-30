// Motor de disparo: cada número tem seu próprio ritmo (intervalo aleatório + pausas), em paralelo.
import { q, q1, run, tx, numS } from './db.js';
import { evo } from './evo.js';
import { log, emit } from './bus.js';
import { rand, enc, today, inWindow, greeting, renderMessage, altPhoneNine } from './util.js';
import { sendText, sendMedia, isConnError, refreshInstance, getInst } from './instances.js';
import { sendDM, isConnErr, isLimitErr } from './ig.js';
import { limiteEfetivo } from './saude.js';
import { currentCompanyId, forEachCompany } from './tenancy.js';

// Multi-empresa: os ids de instância não são mais únicos globalmente (cada empresa tem seu
// próprio banco, cada uma começando do id 1) — sem isso, a instância #3 da empresa A travaria
// (ou liberaria) o processamento da instância #3 da empresa B por engano.
const inflight = new Set();
const chave = id => `${currentCompanyId()}:${id}`;

export function materialize(c) {
  return tx(() => {
    run('DELETE FROM messages WHERE campaign_id=?', c.id);
    run(`INSERT INTO messages(campaign_id,contact_id,phone,name,status)
         SELECT ?, id, phone, name, 'pending' FROM contacts WHERE list_id=? AND opted_out=0 AND (valid IS NULL OR valid=1) ORDER BY id`, c.id, c.list_id);
    return q1('SELECT COUNT(*) n FROM messages WHERE campaign_id=?', c.id).n;
  });
}

function schedule(inst, c, quick) {
  let delay = quick ? rand(2, 5) * 1000 : rand(c.delay_min, c.delay_max) * 1000, bc = inst.batch_count + (quick ? 0 : 1);
  if (!quick && c.batch_size > 0 && bc >= c.batch_size) { delay += c.batch_pause * 1000 * (0.8 + Math.random() * 0.4); bc = 0; log('info', 'envio', `${inst.label}: pausa de ${Math.round(c.batch_pause)}s após ${c.batch_size} mensagens`); }
  run('UPDATE instances SET next_at=?, batch_count=? WHERE id=?', Date.now() + delay, bc, inst.id);
}
const fail = (m, why) => run("UPDATE messages SET status='failed', error=?, updated_at=? WHERE id=?", String(why).slice(0, 250), Date.now(), m.id);

async function processIG(c, inst, m) {
  try {
    const ct = m.contact_id ? q1('SELECT * FROM contacts WHERE id=?', m.contact_id) : null;
    let vars = {}; try { vars = JSON.parse(ct?.vars || '{}'); } catch {}
    const handle = m.handle || (/^\d+$/.test(m.phone) ? '' : m.phone); const name = m.name || ct?.name || handle;
    const text = renderMessage(c.message, { ...vars, nome: name, primeiro_nome: String(name).replace(/^@/, '').split(/\s+/)[0], usuario: handle, comentario: m.text || '', saudacao: greeting() });
    const r = await sendDM(inst, m.phone, text); const now = Date.now();
    run("UPDATE messages SET status='sent', text=?, external_id=?, sent_at=?, updated_at=?, error=NULL WHERE id=?", text, 'ig:' + r.id, now, now, m.id);
    run('UPDATE instances SET sent_today=sent_today+1, fails=0 WHERE id=?', inst.id);
    try { run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read) VALUES(?,?,?,?,?,?,?,1)", inst.id, r.user_id, handle ? '@' + handle : name, 'out', text, 'ig:' + r.id, now); } catch {}
    schedule(inst, c, false);
  } catch (e) {
    if (isLimitErr(e)) {
      run("UPDATE messages SET status='pending', instance_id=NULL WHERE id=?", m.id);
      const wait = e.code === 'blocked' ? 3 * 3600e3 : 30 * 60e3; run('UPDATE instances SET next_at=? WHERE id=?', Date.now() + wait, inst.id);
      log('warn', 'envio', `@${inst.ig_user}: ${e.message} Conta pausada por ${Math.round(wait / 60e3)} minutos.`);
    } else if (isConnErr(e)) {
      run("UPDATE messages SET status='pending', instance_id=NULL WHERE id=?", m.id);
      run('UPDATE instances SET next_at=? WHERE id=?', Date.now() + 60000, inst.id);
      log('warn', 'envio', `@${inst.ig_user} sem conexão com o Instagram; mensagem devolvida à fila (${e.message})`);
      if (['needs_verify', 'bad_password'].includes(e.code)) run("UPDATE instances SET status='close' WHERE id=?", inst.id);
    } else {
      fail(m, e.message); const f = inst.fails + 1;
      if (/not.?found|n[ãa]o encontrad|UserNotFound/i.test(e.message) && m.contact_id) run('UPDATE contacts SET valid=0 WHERE id=?', m.contact_id);
      log('error', 'envio', `Falha para ${m.handle || m.phone} (@${inst.ig_user}): ${e.message}`);
      if (f >= 4) {
        // pausa de verdade: NÃO chama schedule() aqui, senão o próximo schedule(quick) sobrescreve
        // o next_at que acabamos de gravar com um atraso de só 2-5s (bug corrigido em dez/2026)
        run('UPDATE instances SET fails=0, next_at=? WHERE id=?', Date.now() + 15 * 60e3, inst.id);
        log('warn', 'envio', `@${inst.ig_user}: 4 falhas seguidas, pausado por 15 minutos`);
      } else {
        run('UPDATE instances SET fails=? WHERE id=?', f, inst.id);
        schedule(inst, c, true);
      }
    }
  } finally { emit({ type: 'campaign' }); }
}

async function processMsg(c, inst, m) {
  if (inst.channel === 'instagram') return processIG(c, inst, m);
  try {
    let number = m.phone;
    if (c.validate_numbers) {
      // Falha grave corrigida (30/dez/2026): a Evolution (via Baileys) às vezes só reconhece a
      // variante ANTIGA do celular (sem o 9 depois do DDD) mesmo que normalizePhone sempre produza
      // a variante nova (com o 9) — resultado: número que TEM WhatsApp de verdade vinha "exists:
      // false" na checagem e a campanha marcava "Número sem WhatsApp" por engano, sem nunca tentar
      // mandar. Agora, antes de desistir, testamos a outra variante do mesmo número.
      const candidatos = [number, altPhoneNine(number)].filter(Boolean);
      let it = null;
      for (const cand of candidatos) {
        const r = await evo('POST', `/chat/whatsappNumbers/${enc(inst.name)}`, { numbers: [cand] }, 20000);
        it = Array.isArray(r) ? r[0] : null;
        if (it && it.exists) break;
      }
      if (!it || !it.exists) { fail(m, 'Número sem WhatsApp'); run("UPDATE contacts SET valid=0 WHERE id=?", m.contact_id); schedule(inst, c, true); return; }
      if (it.jid) number = String(it.jid).split('@')[0];
    }
    const ct = m.contact_id ? q1('SELECT * FROM contacts WHERE id=?', m.contact_id) : null;
    let vars = {}; try { vars = JSON.parse(ct?.vars || '{}'); } catch {}
    const name = m.name || ct?.name || '';
    const text = renderMessage(c.message, { ...vars, nome: name, primeiro_nome: name.split(/\s+/)[0] || '', telefone: m.phone, saudacao: greeting() });
    const delay = rand(1200, 3500);
    const ext = c.media_url ? await sendMedia(inst.name, number, c, text, delay) : await sendText(inst.name, number, text, delay);
    const now = Date.now();
    run("UPDATE messages SET status='sent', text=?, external_id=?, sent_at=?, updated_at=?, error=NULL WHERE id=?", text, ext, now, now, m.id);
    run('UPDATE instances SET sent_today=sent_today+1, fails=0 WHERE id=?', inst.id);
    if (ext) { try { run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,'campanha')", inst.id, m.phone, name, 'out', text, ext, now); } catch { run("UPDATE inbox SET autor='campanha' WHERE external_id=?", ext); } }
    schedule(inst, c, false);
  } catch (e) {
    if (isConnError(e)) {
      run("UPDATE messages SET status='pending', instance_id=NULL WHERE id=?", m.id);
      log('warn', 'envio', `${inst.label} sem conexão com o WhatsApp; mensagem devolvida à fila (${e.message})`);
      run('UPDATE instances SET next_at=? WHERE id=?', Date.now() + 15000, inst.id);
      await refreshInstance(getInst(inst.id));
    } else {
      fail(m, e.message); const f = inst.fails + 1;
      log('error', 'envio', `Falha para ${m.phone} (${inst.label}): ${e.message}`);
      if (f >= 5) {
        // pausa de verdade: NÃO chama schedule() aqui, senão o próximo schedule(quick) sobrescreve
        // o next_at que acabamos de gravar com um atraso de só 2-5s (bug corrigido em dez/2026)
        run('UPDATE instances SET fails=0, next_at=? WHERE id=?', Date.now() + 5 * 60e3, inst.id);
        log('warn', 'envio', `${inst.label}: 5 falhas seguidas, pausado por 5 minutos`);
      } else {
        run('UPDATE instances SET fails=? WHERE id=?', f, inst.id);
        schedule(inst, c, true);
      }
    }
  } finally { emit({ type: 'campaign' }); }
}

function setNote(c, note) { if ((c.note || '') !== note) run('UPDATE campaigns SET note=? WHERE id=?', note, c.id); }

async function tick() {
  const now = Date.now();
  run("UPDATE campaigns SET status='running', started_at=COALESCE(started_at,?) WHERE status='scheduled' AND scheduled_at<=?", now, now);
  for (const c of q("SELECT * FROM campaigns WHERE status='running'")) {
    // cada campanha isolada num try/catch: uma campanha com dado corrompido (ex: instance_ids
    // não é JSON válido) não pode travar o processamento de todas as campanhas seguintes a cada
    // tick — isso rodava a cada 1s e silenciosamente parava a fila inteira (bug corrigido em dez/2026)
    try {
      const left = () => q1("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status IN ('pending','sending')", c.id).n;
      if (!inWindow(c.window_start, c.window_end)) { if (left()) setNote(c, `Fora da janela de envio (${c.window_start}h às ${c.window_end}h). Retoma sozinha no horário.`); continue; }
      let usable = 0;
      for (const id of JSON.parse(c.instance_ids || '[]')) {
        let inst = getInst(id); if (!inst || inst.status !== 'open' || !inst.enabled) continue;
        if (inst.sent_day !== today()) { run('UPDATE instances SET sent_today=0, sent_day=? WHERE id=?', today(), inst.id); inst = getInst(id); }
        if (inst.sent_today >= (inst.channel === 'instagram' ? inst.daily_limit : limiteEfetivo(inst))) continue;
        usable++;
        if (inflight.has(chave(inst.id)) || inst.next_at > now) continue;
        const m = q1("UPDATE messages SET status='sending', instance_id=?, updated_at=? WHERE id=(SELECT id FROM messages WHERE campaign_id=? AND status='pending' ORDER BY id LIMIT 1) RETURNING *", inst.id, now, c.id);
        if (!m) break;
        const k = chave(inst.id); inflight.add(k);
        processMsg(c, inst, m).catch(e => log('error', 'worker', e.message)).finally(() => inflight.delete(k));
      }
      const n = left();
      if (!n && c.kind === 'auto') continue; // automações ficam sempre ativas
      if (!n) {
        run("UPDATE campaigns SET status='done', finished_at=?, note='' WHERE id=?", now, c.id);
        log('info', 'campanha', `Campanha “${c.name}” concluída`); emit({ type: 'campaign' });
      } else setNote(c, usable ? '' : 'Nenhum número disponível (offline, desativado ou no limite diário). Aguardando…');
    } catch (e) {
      log('error', 'worker', `Campanha “${c.name}” com erro, pulando este ciclo: ${e.message}`);
    }
  }
}

function recuperarPresas() {
  // Mensagens travadas em 'sending' por um crash/reinício do processo: devolvemos pra fila pra não
  // perder o envio, mas isso tem um risco real de duplicar quem o processo conseguiu mandar com
  // sucesso no WhatsApp/Instagram um instante antes de cair (não dá pra saber com certeza, a Evolution
  // não garante idempotência) — então avisamos no log, com nome/telefone, pra conferir manualmente se
  // precisar (bug identificado em dez/2026; aqui mitigamos com visibilidade, não eliminamos o risco).
  const presas = q("SELECT id, phone, name, campaign_id FROM messages WHERE status='sending'");
  if (presas.length) {
    log('warn', 'worker', `${presas.length} mensagem(ns) presa(s) em "sending" de antes do reinício — voltando pra fila. Pode ter sido enviada e duplicar; confira se precisar: ${presas.slice(0, 10).map(m => `${m.name || m.phone} (msg #${m.id})`).join(', ')}${presas.length > 10 ? '…' : ''}`);
  }
  run("UPDATE messages SET status='pending', instance_id=NULL WHERE status='sending'");
}

export function startWorker() {
  forEachCompany(recuperarPresas);
  setInterval(() => forEachCompany(c => tick().catch(e => log('error', 'worker', `${c.slug}: ${e.message}`))), 1000);
}
