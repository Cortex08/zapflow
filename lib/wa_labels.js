// Etiquetas do WhatsApp Business (as que aparecem no próprio app, tipo "Rubia" ou
// "Vitória" na imobiliária) — só existem em números Business. A Evolution não tem uma
// rota para "baixar tudo de uma vez"; o jeito é ir guardando cada evento que ela manda
// (LABELS_EDIT quando uma etiqueta é criada/editada, LABELS_ASSOCIATION quando alguém
// etiqueta ou desetiqueta uma conversa). Por isso: etiquetas postas ANTES de ligar esse
// webhook só aparecem aqui depois que alguém tocar nelas de novo (tirar e pôr, por
// exemplo) — não tem jeito de puxar o histórico.
//
// A parte que poupa trabalho manual: se o NOME da etiqueta bate com o nome de um
// atendente ativo do ZapFlow (ex.: etiqueta "Rubia" e tem um usuário "Rubia" cadastrado
// em Equipe), a conversa já é atribuída a ela sozinha — sem precisar clicar em "Assumir".
import { db, q, q1, run, registerSchema } from './db.js';
import { emit, log, logOnce } from './bus.js';

// o módulo de atendimento se pendura aqui (mesmo jeito que o ia.js faz) — evita import
// circular, já que é o atendimento.js quem decide o que significa "assumir uma conversa"
export const ganchos = { atribuir: null };

registerSchema(raw => raw.exec(`
CREATE TABLE IF NOT EXISTS wa_labels(instance_id INTEGER NOT NULL, label_id TEXT NOT NULL, name TEXT DEFAULT '', color TEXT DEFAULT '', PRIMARY KEY(instance_id,label_id));
CREATE TABLE IF NOT EXISTS wa_chat_labels(instance_id INTEGER NOT NULL, phone TEXT NOT NULL, label_id TEXT NOT NULL, ts INTEGER DEFAULT 0, PRIMARY KEY(instance_id,phone,label_id));
`));

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const phoneDeChat = chatId => String(chatId || '').split('@')[0].split(':')[0].replace(/\D/g, '');

// evento "labels.edit": a etiqueta em si foi criada, renomeada ou apagada
export function onLabelEdit(inst, d) {
  for (const l of (Array.isArray(d) ? d : [d])) {
    if (!l || l.id == null) continue;
    const id = String(l.id);
    if (l.deleted) { run('DELETE FROM wa_labels WHERE instance_id=? AND label_id=?', inst.id, id); run('DELETE FROM wa_chat_labels WHERE instance_id=? AND label_id=?', inst.id, id); continue; }
    run(`INSERT INTO wa_labels(instance_id,label_id,name,color) VALUES(?,?,?,?)
      ON CONFLICT(instance_id,label_id) DO UPDATE SET name=excluded.name, color=excluded.color`, inst.id, id, String(l.name || ''), String(l.color ?? ''));
  }
}

// evento "labels.association": uma conversa ganhou ou perdeu uma etiqueta
export function onLabelAssociation(inst, d) {
  for (const raw of (Array.isArray(d) ? d : [d])) {
    if (!raw) continue;
    // a Evolution pode mandar isso "cru" (como o Baileys emite: {association:{...}, type}) ou já achatado
    const a = raw.association || raw; const acao = raw.type || a.type || 'add';
    const chatId = a.chatId || a.jid, labelId = a.labelId != null ? String(a.labelId) : null;
    if (!chatId || !labelId) { logOnce('wa-label-shape', 'warn', 'webhook', `Evento de etiqueta em formato inesperado (verificar depois): ${JSON.stringify(raw).slice(0, 300)}`); continue; }
    const phone = phoneDeChat(chatId); if (!phone) continue;
    if (acao === 'remove') { run('DELETE FROM wa_chat_labels WHERE instance_id=? AND phone=? AND label_id=?', inst.id, phone, labelId); emit({ type: 'atendimento' }); continue; }
    run(`INSERT INTO wa_chat_labels(instance_id,phone,label_id,ts) VALUES(?,?,?,?)
      ON CONFLICT(instance_id,phone,label_id) DO UPDATE SET ts=excluded.ts`, inst.id, phone, labelId, Date.now());
    // nome da etiqueta bate com o de um atendente ativo? assume a conversa por ele sozinho
    const lbl = q1('SELECT name FROM wa_labels WHERE instance_id=? AND label_id=?', inst.id, labelId);
    if (lbl?.name) {
      const alvo = norm(lbl.name);
      const user = alvo ? q("SELECT username, nome FROM users WHERE ativo=1").find(u => norm(u.nome || u.username) === alvo) : null;
      if (user) { ganchos.atribuir?.(inst.id, phone, user.username); log('info', 'etiquetas', `${phone} foi etiquetado como "${lbl.name}" no WhatsApp — atribuído a ${user.nome || user.username} no ZapFlow`); }
    }
    emit({ type: 'atendimento' });
  }
}

export const deChat = (iid, phone) => q(`SELECT l.label_id id, l.name, l.color FROM wa_chat_labels cl
  JOIN wa_labels l ON l.instance_id=cl.instance_id AND l.label_id=cl.label_id WHERE cl.instance_id=? AND cl.phone=? ORDER BY cl.ts DESC`, iid, phone);
export const todasDoInstance = iid => q('SELECT label_id id, name, color FROM wa_labels WHERE instance_id=? ORDER BY name', iid);
