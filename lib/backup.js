// Backup automático diário do banco do ZapFlow (contatos, campanhas, conversas, atendimentos, configurações)
// + restauração. Com Docker, a pasta "backups" fica ao lado do projeto no computador.
//
// Multi-empresa (dez/2026): antes, a pasta de backups e a lista de arquivos eram UMA só, global —
// qualquer empresa via (e podia baixar, e até restaurar!) o backup de QUALQUER outra. Agora cada
// empresa tem sua própria subpasta (a empresa "default" continua na pasta raiz de sempre, pra não
// perder nem mexer nos backups que já existiam antes do SaaS). A restauração também não reinicia
// mais o processo inteiro — antes, restaurar o backup de 1 empresa derrubava a conexão de TODAS
// (process.exit) por causa de uma só; agora só o banco daquela empresa é fechado e reaberto
// (lib/db.js: reabrirEmpresa), sem afetar as outras.
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR, reabrirEmpresa } from './db.js';
import { log } from './bus.js';
import { currentCompanyId, getCompanyById, companyDir, DEFAULT_COMPANY_ID, forEachCompany } from './tenancy.js';

// Bug corrigido (dez/2026): quando a pasta pedida não tinha permissão de escrita (ex.: o bind
// mount ./backups:/backups criado pelo dono do host, com um dono diferente do usuário do
// container), essa função só AVISAVA no log e devolvia o MESMO caminho quebrado mesmo assim —
// então todo backup automático falhava silenciosamente (só aparecia um "unable to open database"
// no log, de hora em hora, sem derrubar nada). Agora, se a pasta pedida não puder ser usada,
// cai de verdade para DATA_DIR/backups (dentro do volume do Docker, que é sempre gravável).
function pastaEscrevivel(p) {
  try { fs.mkdirSync(p, { recursive: true }); const t = path.join(p, '.teste'); fs.writeFileSync(t, '1'); fs.rmSync(t); return true; }
  catch { return false; }
}
function pastaGravavel(p) {
  if (pastaEscrevivel(p)) return path.resolve(p);
  const alternativa = path.join(DATA_DIR, 'backups');
  console.warn(`[zapflow] Sem permissão para gravar backups em ${p} — usando ${alternativa} no lugar.`);
  if (pastaEscrevivel(alternativa)) return path.resolve(alternativa);
  // Nem a alternativa deu certo (bem raro): segue com ela mesmo assim, os erros aparecem por
  // backup individual (fazerBackup/VACUUM INTO) em vez de travar a inicialização do servidor.
  return path.resolve(alternativa);
}
const BACKUP_ROOT = pastaGravavel(process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups'));
const empresaAtual = () => getCompanyById(currentCompanyId());
function dirDaEmpresa(company) {
  // mesma pasta fixa dos dados (coluna "pasta"), nunca o slug: o slug pode mudar (a empresa troca
  // o próprio endereço em Configurações) e o backup já existente não pode se perder por isso.
  const dir = company.id === DEFAULT_COMPANY_ID ? BACKUP_ROOT : path.join(BACKUP_ROOT, 'empresas', company.pasta || company.slug);
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}
export const BACKUP_DIR = BACKUP_ROOT; // compat: só usado pra exibir texto no painel da empresa default
export const backupDirAtual = () => dirDaEmpresa(empresaAtual());

const MANTER = 14;
const nomeOk = n => /^zapflow-[\d-]+_\d{4}(-manual)?\.db$/.test(n);

export function listarBackups() {
  const dir = dirDaEmpresa(empresaAtual());
  return fs.readdirSync(dir).filter(nomeOk).map(n => { const st = fs.statSync(path.join(dir, n)); return { nome: n, bytes: st.size, ts: st.mtimeMs }; }).sort((a, b) => b.ts - a.ts);
}
export function fazerBackup(manual = false) {
  const dir = dirDaEmpresa(empresaAtual());
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  const nome = `zapflow-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${manual ? '-manual' : ''}.db`;
  const dest = path.join(dir, nome); try { fs.rmSync(dest, { force: true }); } catch {}
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  const todos = listarBackups(); for (const b of todos.filter(b => !b.nome.includes('-manual')).slice(MANTER)) { try { fs.rmSync(path.join(dir, b.nome)); } catch {} }
  for (const b of todos.filter(b => b.nome.includes('-manual')).slice(MANTER)) { try { fs.rmSync(path.join(dir, b.nome)); } catch {} }
  log('info', 'backup', `Backup ${manual ? 'manual' : 'automático'} salvo: ${nome}`);
  return listarBackups().find(b => b.nome === nome);
}
export const arquivoBackup = nome => {
  const dir = dirDaEmpresa(empresaAtual());
  return nomeOk(nome) && fs.existsSync(path.join(dir, nome)) ? path.join(dir, nome) : null;
};

/** Grava o arquivo enviado como restauração da empresa ATUAL e reabre só o banco dela — sem
    derrubar o servidor inteiro nem afetar as outras empresas. */
export function agendarRestauracao(buf) {
  if (buf.length < 1024 || buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error('Esse arquivo não é um backup do ZapFlow');
  const company = empresaAtual();
  fs.writeFileSync(path.join(companyDir(company), 'zapflow-restaurar.db'), buf);
  reabrirEmpresa(company.id);
  log('warn', 'backup', 'Backup restaurado para esta empresa.');
}

function talvezBackupDeHoje() {
  try { const ult = listarBackups().filter(b => !b.nome.includes('-manual'))[0]; if (!ult || Date.now() - ult.ts > 23.5 * 3600e3) fazerBackup(false); }
  catch (e) { log('error', 'backup', e.message); }
}
export function iniciarBackup() {
  const todasEmpresas = () => forEachCompany(talvezBackupDeHoje);
  setTimeout(todasEmpresas, 10 * 60e3).unref?.(); setInterval(todasEmpresas, 60 * 60e3).unref?.();
}
