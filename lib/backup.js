// Backup automático diário do banco do ZapFlow (contatos, campanhas, conversas, atendimentos, configurações)
// + restauração. Com Docker, a pasta "backups" fica ao lado do projeto no computador.
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from './db.js';
import { log } from './bus.js';

function pastaGravavel() {
  for (const p of [process.env.BACKUP_DIR, path.join(DATA_DIR, 'backups')].filter(Boolean)) {
    try { fs.mkdirSync(p, { recursive: true }); const t = path.join(p, '.teste'); fs.writeFileSync(t, '1'); fs.rmSync(t); return path.resolve(p); }
    catch { console.warn(`[zapflow] Sem permissão para gravar backups em ${p}`); }
  }
  return path.resolve(path.join(DATA_DIR, 'backups'));
}
export const BACKUP_DIR = pastaGravavel();
const MANTER = 14;
const nomeOk = n => /^zapflow-[\d-]+_\d{4}(-manual)?\.db$/.test(n);

export function listarBackups() {
  try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); } catch {}
  return fs.readdirSync(BACKUP_DIR).filter(nomeOk).map(n => { const st = fs.statSync(path.join(BACKUP_DIR, n)); return { nome: n, bytes: st.size, ts: st.mtimeMs }; }).sort((a, b) => b.ts - a.ts);
}
export function fazerBackup(manual = false) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  const nome = `zapflow-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${manual ? '-manual' : ''}.db`;
  const dest = path.join(BACKUP_DIR, nome); try { fs.rmSync(dest, { force: true }); } catch {}
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  const todos = listarBackups(); for (const b of todos.filter(b => !b.nome.includes('-manual')).slice(MANTER)) { try { fs.rmSync(path.join(BACKUP_DIR, b.nome)); } catch {} }
  for (const b of todos.filter(b => b.nome.includes('-manual')).slice(MANTER)) { try { fs.rmSync(path.join(BACKUP_DIR, b.nome)); } catch {} }
  log('info', 'backup', `Backup ${manual ? 'manual' : 'automático'} salvo: ${nome}`);
  return listarBackups().find(b => b.nome === nome);
}
export const arquivoBackup = nome => nomeOk(nome) && fs.existsSync(path.join(BACKUP_DIR, nome)) ? path.join(BACKUP_DIR, nome) : null;

/** Guarda o arquivo enviado e reinicia: o db.js troca o banco antes de abrir. */
export function agendarRestauracao(buf) {
  if (buf.length < 1024 || buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error('Esse arquivo não é um backup do ZapFlow');
  fs.writeFileSync(path.join(DATA_DIR, 'restaurar.db'), buf);
  log('warn', 'backup', 'Restauração agendada: o ZapFlow vai reiniciar com o backup enviado');
  setTimeout(() => process.exit(0), 800);   // o Docker liga de novo sozinho (restart: unless-stopped)
}

export function iniciarBackup() {
  const talvez = () => { try { const ult = listarBackups().filter(b => !b.nome.includes('-manual'))[0]; if (!ult || Date.now() - ult.ts > 23.5 * 3600e3) fazerBackup(false); } catch (e) { log('error', 'backup', e.message); } };
  setTimeout(talvez, 10 * 60e3).unref?.(); setInterval(talvez, 60 * 60e3).unref?.();
}
