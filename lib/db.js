// Banco SQLite embutido no Node (node:sqlite). Sem dependências externas.
//
// Multi-empresa (dez/2026): cada empresa tem seu PRÓPRIO arquivo zapflow.db, escolhido
// sozinho a cada chamada de q()/q1()/run()/tx() a partir da empresa da requisição atual
// (lib/tenancy.js, via AsyncLocalStorage) — nenhuma das funções abaixo mudou de assinatura,
// então todo o resto do código (ia.js, atendimento.js, worker.js, etc.) continua funcionando
// sem precisar saber que agora existe mais de uma empresa. Fora de uma requisição (rotina de
// fundo que ainda não foi adaptada pra rodar por empresa), cai na empresa "default" — ou seja,
// o comportamento de antes do multi-empresa, intacto.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT_DATA_DIR, DEFAULT_COMPANY_ID, getCompanyById, companyDir, currentCompanyId } from './tenancy.js';
import { buscaExterna } from './rede.js';

export const DATA_DIR = ROOT_DATA_DIR; // nome antigo mantido (vários lib/*.js importam DATA_DIR daqui)

const PORT = process.env.PORT || 3000;
const DEFAULTS = {
  evolution_url: process.env.EVOLUTION_URL || 'http://localhost:8080',
  evolution_key: process.env.EVOLUTION_API_KEY || '',
  public_url: process.env.PUBLIC_URL || `http://localhost:${PORT}`,
  google_maps_key: process.env.GOOGLE_MAPS_API_KEY || '',
  ig_url: process.env.IG_URL || 'http://localhost:8090', ig_key: process.env.IG_API_KEY || '',
  msn_url: process.env.MSN_URL || 'http://localhost:8091', msn_key: process.env.MSN_API_KEY || '',
  default_country: '55', timezone: 'America/Sao_Paulo',
  optout_keywords: 'sair,parar,stop,cancelar,remover', optout_reply: '',
  ia_enabled: '0', ia_mode: 'copiloto', ia_sugestoes: 'clique', ia_estudo_on: '1', ia_estudo_auto: '1', ia_instances: '', ia_ignorar: '', ia_pausa_horas: '12', ia_debounce: '8', ia_max_respostas: '30',
  ollama_url: process.env.OLLAMA_URL || 'http://localhost:11434', ollama_model: process.env.OLLAMA_MODEL || 'qwen2.5:7b',
  crm_url: process.env.CRM_URL || 'https://xwcuaicofmufcdzhtkqr.supabase.co', crm_key: process.env.CRM_KEY || 'sb_publishable_qoWyaUf5UbuD3JvznqlxAg_UoCFHUuX',
  crm_token: process.env.CRM_TOKEN || '', ia_nome: 'Estela', ia_agendar: '1',
  saude_auto_pausar: '1', site_url: process.env.SITE_URL || 'https://crmestrela.vercel.app', visitas_grupo_ativo: '0', visitas_grupo_instancia: '', visitas_grupo_jid: '', visitas_grupo_nome: '', visitas_grupo_modelo: '', visitas_grupo_cancelar: '1', audio_transcrever: '1', whisper_url: process.env.WHISPER_URL || 'http://localhost:9000', audio_max_segundos: '300', ia_empresa: 'Imobiliária Estrela de Davi', ia_instrucoes: '',
  delay_min: '15', delay_max: '40', batch_size: '20', batch_pause: '120', daily_limit: '200', window_start: '8', window_end: '20',
  assinatura_on: '1', assinatura_texto: '— {nome}', sla_alerta_min: '15',
  distribuicao_on: '0',
  fora_horario_on: '0', horario_aten_inicio: '8', horario_aten_fim: '20', fora_horario_cooldown_h: '6',
  fora_horario_msg: 'Nosso atendimento é das {inicio}h às {fim}h. Recebemos sua mensagem e, assim que abrirmos, alguém te responde por aqui! 🙂',
  pesquisa_on: '0', pesquisa_msg: 'Antes de encerrar: de 0 a 10, qual nota você dá para o nosso atendimento? Responda só com o número 🙂',
  pesquisa_agradecimento: 'Muito obrigado pela nota! 🙏',
  ip_restrito_on: '0', ip_restrito_lista: ''
};

/* ---- o que é do SERVIDOR, o que é da IMOBILIÁRIA e o que é de CADA empresa ----
   Falha crítica corrigida (01/jan/2027): todos os DEFAULTS acima eram gravados no banco de TODA
   empresa nova, e o cadastro é aberto na internet. Quem criasse uma conta recebia a chave da
   Evolution compartilhada (dava para importar o WhatsApp da imobiliária e mandar mensagem por
   ele), o token do CRM dela e, com empresas criadas na mesma subida do servidor, até o mesmo
   segredo de login, então a sessão de uma valia na outra. */
// segredos: sorteados na hora, um por empresa (nunca no topo do arquivo, que roda uma vez só)
const SEGREDOS = { webhook_secret: 18, jwt_secret: 32, secret_key: 32 };
// serviços compartilhados do servidor: só a empresa dona dele guarda e edita; as outras usam sem ver
const INFRA = new Set(['evolution_url', 'evolution_key', 'public_url', 'ig_url', 'ig_key', 'msn_url', 'msn_key', 'ollama_url', 'whisper_url']);
// coisas da imobiliária que nunca podem vir de fábrica numa empresa nova
const SO_DA_CASA = ['crm_url', 'crm_key', 'crm_token', 'google_maps_key', 'site_url', 'ia_empresa'];
export const ehInfra = k => INFRA.has(k);
export const donaDoServidor = (id = currentCompanyId()) => id === DEFAULT_COMPANY_ID;
function padroesDa(company) {
  const o = { ...DEFAULTS };
  if (!donaDoServidor(company.id)) { for (const k of INFRA) delete o[k]; for (const k of SO_DA_CASA) o[k] = ''; o.ia_empresa = company.name || ''; }
  for (const [k, n] of Object.entries(SEGREDOS)) o[k] = crypto.randomBytes(n).toString('hex');
  return o;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, pass TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS instances(
  id INTEGER PRIMARY KEY, name TEXT UNIQUE, label TEXT, status TEXT DEFAULT 'connecting', phone TEXT, profile_name TEXT,
  qr TEXT, qr_at INTEGER DEFAULT 0, daily_limit INTEGER DEFAULT 200, sent_today INTEGER DEFAULT 0, sent_day TEXT,
  enabled INTEGER DEFAULT 1, next_at INTEGER DEFAULT 0, batch_count INTEGER DEFAULT 0, fails INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS lists(id INTEGER PRIMARY KEY, name TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS contacts(
  id INTEGER PRIMARY KEY, list_id INTEGER REFERENCES lists(id) ON DELETE CASCADE, name TEXT DEFAULT '', phone TEXT,
  vars TEXT DEFAULT '{}', opted_out INTEGER DEFAULT 0, valid INTEGER, created_at INTEGER, UNIQUE(list_id, phone));
CREATE INDEX IF NOT EXISTS ix_contacts_phone ON contacts(phone);
CREATE TABLE IF NOT EXISTS templates(id INTEGER PRIMARY KEY, name TEXT, body TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS campaigns(
  id INTEGER PRIMARY KEY, name TEXT, message TEXT, media_url TEXT, media_type TEXT, media_name TEXT, media_mimetype TEXT,
  list_id INTEGER, instance_ids TEXT, delay_min INTEGER, delay_max INTEGER, batch_size INTEGER, batch_pause INTEGER,
  window_start INTEGER, window_end INTEGER, validate_numbers INTEGER DEFAULT 1, status TEXT DEFAULT 'draft',
  scheduled_at INTEGER, note TEXT DEFAULT '', created_at INTEGER, started_at INTEGER, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE, contact_id INTEGER, phone TEXT,
  name TEXT, status TEXT DEFAULT 'pending', instance_id INTEGER, text TEXT, error TEXT, external_id TEXT, sent_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_msg_c ON messages(campaign_id, status);
CREATE INDEX IF NOT EXISTS ix_msg_ext ON messages(external_id);
CREATE TABLE IF NOT EXISTS inbox(
  id INTEGER PRIMARY KEY, instance_id INTEGER, phone TEXT, name TEXT, direction TEXT, text TEXT, external_id TEXT, ts INTEGER, read INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_inbox ON inbox(instance_id, phone, ts);
CREATE UNIQUE INDEX IF NOT EXISTS ux_inbox_ext ON inbox(external_id) WHERE external_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS maps_jobs(
  id INTEGER PRIMARY KEY, query TEXT, location TEXT, limit_n INTEGER DEFAULT 0, only_phone INTEGER DEFAULT 1, status TEXT DEFAULT 'running',
  found INTEGER DEFAULT 0, scanned INTEGER DEFAULT 0, requests INTEGER DEFAULT 0, max_requests INTEGER DEFAULT 120, note TEXT DEFAULT '', created_at INTEGER, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS maps_leads(
  id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES maps_jobs(id) ON DELETE CASCADE, place_id TEXT, name TEXT, address TEXT, wa_phone TEXT, phone_label TEXT,
  mobile INTEGER DEFAULT 0, website TEXT, rating REAL, ratings INTEGER, maps_uri TEXT, imported INTEGER DEFAULT 0, UNIQUE(job_id, place_id));
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, ts INTEGER, level TEXT, source TEXT, msg TEXT);
CREATE TABLE IF NOT EXISTS media(
  id INTEGER PRIMARY KEY, instance_id INTEGER, phone TEXT, path TEXT, mimetype TEXT, origem TEXT,
  ts INTEGER, descricao TEXT, filtros TEXT, visto INTEGER DEFAULT 0, external_id TEXT);
CREATE TABLE IF NOT EXISTS ig_automations(
  id INTEGER PRIMARY KEY, instance_id INTEGER REFERENCES instances(id) ON DELETE CASCADE, type TEXT, name TEXT, media_pk TEXT, media_label TEXT,
  keyword TEXT DEFAULT '', message TEXT, active INTEGER DEFAULT 1, since_ts INTEGER, last_run INTEGER DEFAULT 0, campaign_id INTEGER, triggered INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ig_jobs(id INTEGER PRIMARY KEY, instance_id INTEGER REFERENCES instances(id) ON DELETE CASCADE, list_id INTEGER REFERENCES lists(id) ON DELETE CASCADE, limit_n INTEGER DEFAULT 0, skip_sent INTEGER DEFAULT 1, status TEXT DEFAULT 'running', found INTEGER DEFAULT 0, added INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0, cursor TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS ig_seen(automation_id INTEGER REFERENCES ig_automations(id) ON DELETE CASCADE, user_id TEXT, ts INTEGER, PRIMARY KEY(automation_id, user_id));
CREATE TABLE IF NOT EXISTS ig_media_seen(automation_id INTEGER REFERENCES ig_automations(id) ON DELETE CASCADE, media_pk TEXT, PRIMARY KEY(automation_id, media_pk));
CREATE TABLE IF NOT EXISTS msn_auto_sent(instance_id INTEGER, phone TEXT, last_ts INTEGER, PRIMARY KEY(instance_id, phone));
`;

const addCol = (raw, t, c, d) => { try { raw.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch (e) { if (!/duplicate column name/i.test(e.message)) console.error(`[zapflow] Falha ao migrar ${t}.${c}:`, e.message); } };
function migrate(raw) {
  addCol(raw, 'instances', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol(raw, 'instances', 'ig_user', 'TEXT'); addCol(raw, 'instances', 'ig_pass', 'TEXT');
  addCol(raw, 'instances', 'ig_proxy', 'TEXT'); addCol(raw, 'instances', 'ig_since', 'INTEGER DEFAULT 0'); addCol(raw, 'instances', 'note', "TEXT DEFAULT ''");
  addCol(raw, 'instances', 'msn_email', 'TEXT'); addCol(raw, 'instances', 'msn_pass', 'TEXT'); addCol(raw, 'instances', 'msn_cookie', 'TEXT');
  addCol(raw, 'instances', 'msn_proxy', 'TEXT'); addCol(raw, 'instances', 'msn_since', 'INTEGER DEFAULT 0');
  addCol(raw, 'lists', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol(raw, 'campaigns', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol(raw, 'campaigns', 'kind', "TEXT DEFAULT 'normal'");
  addCol(raw, 'messages', 'handle', 'TEXT');
  addCol(raw, 'users', 'role', "TEXT DEFAULT 'admin'"); addCol(raw, 'users', 'nome', "TEXT DEFAULT ''"); addCol(raw, 'users', 'ativo', 'INTEGER DEFAULT 1');
  addCol(raw, 'users', 'avatar_url', "TEXT DEFAULT ''");
  addCol(raw, 'users', 'token_v', 'INTEGER DEFAULT 0'); addCol(raw, 'users', 'last_login', 'INTEGER DEFAULT 0');
  addCol(raw, 'users', 'instances', "TEXT DEFAULT '[]'");
  addCol(raw, 'inbox', 'autor', 'TEXT');
  addCol(raw, 'inbox', 'ts_envio', 'INTEGER DEFAULT 0');
  addCol(raw, 'inbox', 'media_id', 'INTEGER DEFAULT 0');
  addCol(raw, 'inbox', 'media_url', 'TEXT');
  addCol(raw, 'inbox', 'media_tipo', "TEXT DEFAULT ''");
  addCol(raw, 'inbox', 'media_nome', "TEXT DEFAULT ''");
  addCol(raw, 'inbox', 'ack', "TEXT DEFAULT ''");
}

// Vários lib/*.js (ia.js, atendimento.js, saude.js, historico.js, wa_labels.js, estudo.js,
// instances.js) criam tabelas próprias rodando `db.exec(...)` uma vez, no topo do arquivo, na
// hora que o módulo é importado. Isso bastava quando só existia UM banco — agora, pra cada
// empresa nova ganhar essas tabelas também (e não só a empresa "default", que já estava aberta
// quando esses módulos foram importados), eles registram a função de schema aqui em vez de
// rodar na hora: aplicamos em toda empresa já aberta e em toda empresa nova, ao abrir o banco.
const extraSchemas = [];
export const registerSchema = fn => { extraSchemas.push(fn); for (const e of pool.values()) fn(e.raw); };

/* ---- abertura/cache de um banco por empresa ---- */
const pool = new Map(); // companyId -> { raw: DatabaseSync, stmts: Map, settings: Map }

function openRaw(dbPath) {
  // restauração de backup pedida pelo painel (ver nota original): move o trio .db/-wal/-shm
  // junto nos dois sentidos, pra não perder escrita recente nem deixar WAL órfão pra trás.
  const novo = dbPath.replace(/\.db$/, '') + '-restaurar.db', atual = dbPath;
  const moverTrio = (de, para) => { for (const x of ['', '-wal', '-shm']) { try { if (fs.existsSync(de + x)) fs.renameSync(de + x, para + x); } catch {} } };
  if (fs.existsSync(novo)) { try {
    if (fs.existsSync(atual)) moverTrio(atual, atual.replace(/\.db$/, '') + `-antes-de-restaurar-${Date.now()}.db`);
    moverTrio(novo, atual);
    console.log('[zapflow] Backup restaurado:', dbPath);
  } catch (e) { console.error('[zapflow] Falha ao restaurar backup:', e.message); } }
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;');
  raw.exec(SCHEMA);
  migrate(raw);
  return raw;
}

function entryFor(companyId, bootstrap) {
  let e = pool.get(companyId);
  if (e) return e;
  const company = getCompanyById(companyId);
  if (!company) throw new Error(`Empresa ${companyId} não encontrada`);
  const dir = companyDir(company);
  fs.mkdirSync(dir, { recursive: true });
  const raw = openRaw(path.join(dir, 'zapflow.db'));
  for (const fn of extraSchemas) fn(raw);
  const stmts = new Map();
  const st = sql => { let s = stmts.get(sql); if (!s) { s = raw.prepare(sql); stmts.set(sql, s); } return s; };
  const isNew = !st('SELECT value FROM settings LIMIT 1').get();
  for (const [k, v] of Object.entries(padroesDa(company))) st('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, String(v));
  if (!donaDoServidor(companyId)) limparHeranca(raw, company);
  // env vence valor salvo só pra empresa default (facilita trocar token/Ollama pelo .env em produção)
  if (companyId === DEFAULT_COMPANY_ID) for (const k of ['crm_token', 'ollama_url', 'whisper_url']) {
    const v = process.env[k.toUpperCase()]; if (v) st('UPDATE settings SET value=? WHERE key=?').run(v, k);
  }
  const settings = new Map(st('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));
  e = { raw, st, settings };
  pool.set(companyId, e);
  // usuário inicial: só quando o banco acabou de ser criado (sem nenhum usuário ainda).
  if (isNew && !st('SELECT id FROM users LIMIT 1').get()) {
    const u = bootstrap?.username || (companyId === DEFAULT_COMPANY_ID ? (process.env.ADMIN_USER || 'admin') : 'admin');
    const p = bootstrap?.password || (companyId === DEFAULT_COMPANY_ID ? (process.env.ADMIN_PASS || 'admin123') : crypto.randomBytes(9).toString('base64url'));
    run_(e, 'INSERT INTO users(username,pass,role,created_at) VALUES(?,?,?,?)', u, hashPass(p), 'admin', Date.now());
    // nunca loga senha em texto puro (nem a gerada aleatoriamente no caso sem bootstrap —
    // esse caminho só existe como reforço; o cadastro de empresa sempre informa a senha).
    if (companyId === DEFAULT_COMPANY_ID) console.log(`[zapflow] Usuário inicial criado: ${u}${process.env.ADMIN_PASS ? '' : ' (senha padrão — TROQUE em Configurações)'}`);
  }
  return e;
}

/** Tira do banco de uma empresa o que ela herdou da dona do servidor antes da correção acima. */
function limparHeranca(raw, company) {
  for (const k of INFRA) raw.prepare('DELETE FROM settings WHERE key=?').run(k);
  for (const k of SO_DA_CASA) if (DEFAULTS[k]) raw.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').run(k === 'ia_empresa' ? company.name || '' : '', k, String(DEFAULTS[k]));
}
/** Mesma limpeza num arquivo de backup antigo (a empresa pode baixar os dela). */
export function limparBackupHerdado(arquivo, company) {
  const raw = new DatabaseSync(arquivo);
  try { raw.exec('PRAGMA journal_mode=DELETE;'); const tinha = raw.prepare(`SELECT COUNT(*) n FROM settings WHERE key IN (${[...INFRA].map(() => '?').join(',')})`).get(...INFRA).n; limparHeranca(raw, company); if (tinha) raw.exec('VACUUM'); return !!tinha; }
  finally { raw.close(); }
}

const run_ = (e, sql, ...p) => { const r = e.st(sql).run(...p); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; };
const current = () => entryFor(currentCompanyId());

// alguns lib/*.js chamam db.exec(...)/db.prepare(...) direto (em vez de q/q1/run) — esse Proxy
// resolve "qual é o banco da empresa atual" a cada acesso, igual q()/q1()/run() fazem.
export const db = new Proxy({}, { get(_, prop) { const raw = current().raw; const v = raw[prop]; return typeof v === 'function' ? v.bind(raw) : v; } });

export const q = (sql, ...p) => current().st(sql).all(...p).map(r => ({ ...r }));
export const q1 = (sql, ...p) => { const r = current().st(sql).get(...p); return r ? { ...r } : null; };
export const run = (sql, ...p) => run_(current(), sql, ...p);
export const tx = fn => { const e = current(); e.raw.exec('BEGIN'); try { const r = fn(); e.raw.exec('COMMIT'); return r; } catch (err) { e.raw.exec('ROLLBACK'); throw err; } };

const lendo = k => (INFRA.has(k) ? entryFor(DEFAULT_COMPANY_ID) : current()).settings;   // infraestrutura: sempre a do servidor
export const getS = k => lendo(k).get(k) ?? '';
export const numS = (k, d = 0) => { const n = Number(lendo(k).get(k)); return Number.isFinite(n) ? n : d; };
export const setS = (k, v) => { if (INFRA.has(k) && !donaDoServidor()) throw new Error(`"${k}" é do servidor e não pode ser mudado por aqui`); const e = current(); e.settings.set(k, String(v)); run_(e, 'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v)); };
export const allS = () => Object.fromEntries([...current().settings].filter(([k]) => donaDoServidor() || !INFRA.has(k)));

// usado pelo cadastro de empresa nova (server.js): abre/cria o banco dela já com o primeiro
// usuário (dono da empresa) usando o e-mail/senha escolhidos no cadastro, em vez de admin/admin123.
export function initCompanyDatabase(companyId, { username, password }) {
  entryFor(companyId, { username, password });
}

// Fecha o banco de UMA empresa e tira do cache (pool), sem mexer nas outras e sem reiniciar
// o processo. Usado pela restauração de backup (lib/backup.js): antes, restaurar o backup de
// qualquer empresa dava process.exit(0) no servidor inteiro — derrubava a conexão de TODAS as
// empresas por causa de uma só. Agora só essa empresa reabre (com o arquivo restaurado) na
// próxima vez que algo pedir o banco dela; as outras nem percebem.
export function reabrirEmpresa(companyId) {
  const e = pool.get(companyId);
  if (e) { try { e.raw.close(); } catch {} pool.delete(companyId); }
}

/* ---- pastas de arquivos, separadas por empresa ----
   A dona do servidor continua nas pastas de sempre; as outras ganham uma subpasta própria. Antes
   era tudo junto: a foto de perfil do "admin" de uma empresa sobrescrevia a do "admin" de outra. */
const pasta = nome => {
  const dir = donaDoServidor() ? path.join(ROOT_DATA_DIR, nome) : path.join(ROOT_DATA_DIR, nome, 'empresas', String(currentCompanyId()));
  fs.mkdirSync(dir, { recursive: true }); return dir;
};
export const pastaUploads = () => pasta('uploads');
export const pastaAvatares = () => pasta('avatars');
export const pastaMidia = () => pasta('media');
/** Caminho de um arquivo da pasta da empresa atual, ou null. Usa só o NOME: o resto do caminho pode
 *  ter vindo de fora (o endereço da página, ou um banco "restaurado" por quem quer ler ou apagar
 *  outro arquivo do servidor). */
export function arquivoDa(dir, nome) {
  const f = path.join(dir, path.basename(String(nome || '')));
  try { return path.dirname(f) === dir && fs.statSync(f).isFile() ? f : null; } catch { return null; }
}
export const arquivoDaMidia = m => (m?.path ? arquivoDa(pastaMidia(), m.path) : null);

/** Baixa um arquivo de uma URL externa (ex.: foto de imóvel que a Estela manda do CRM) e guarda
    uma cópia local na tabela "media", do mesmo jeito que a foto/áudio que o cliente manda.
    Sem isso, o painel ficava exibindo a URL externa direto no histórico da conversa — funciona
    na hora do envio (quem busca a imagem ali é a Evolution, pra mandar pro WhatsApp), mas pode
    parar de funcionar depois (URL assinada que expira, bucket que passa a exigir login, CRM que
    troca o link) e a foto fica quebrada pra sempre na conversa salva. Devolve o id da mídia (ou
    null se não deu pra baixar — nesse caso quem chamou pode cair de volta pra guardar a própria
    URL, sabendo que ela pode não durar). */
export async function guardaMediaExterna(instanceId, phone, url, mimePadrao = 'image/jpeg') {
  try {
    const r = await buscaExterna(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 20) return null;
    const mime = (r.headers.get('content-type') || mimePadrao).split(';')[0].trim();
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) return null;   // só foto: qualquer outra coisa aqui não é imagem de imóvel
    const ext = /png/.test(mime) ? 'png' : /webp/.test(mime) ? 'webp' : 'jpg';
    const arq = path.join(pastaMidia(), `${instanceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
    fs.writeFileSync(arq, buf);
    const r2 = run('INSERT INTO media(instance_id,phone,path,mimetype,origem,ts,visto,external_id) VALUES(?,?,?,?,?,?,1,?)',
      instanceId, phone, arq, mime, 'crm', Date.now(), null);
    return r2.id;
  } catch { return null; }
}

/* ---- senha / token ---- */
export const hashPass = (p, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(p, salt, 64).toString('hex')}`;
export const checkPass = (p, stored) => {
  const [salt, h] = String(stored || '').split(':'); if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(p, salt, 64); return a.length === b.length && crypto.timingSafeEqual(a, b);
};
export const signToken = (user, days = 7) => {
  const v = q1('SELECT token_v FROM users WHERE username=?', user)?.token_v || 0;
  const body = Buffer.from(JSON.stringify({ u: user, v, e: currentCompanyId(), exp: Date.now() + days * 864e5 })).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', getS('jwt_secret')).update(body).digest('base64url');
};
export const verifyToken = t => {
  try {
    const [body, sig] = String(t).split('.'); const good = crypto.createHmac('sha256', getS('jwt_secret')).update(body).digest('base64url');
    if (!sig || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()); if (!(p.exp > Date.now())) return null;
    if (p.e !== undefined && p.e !== currentCompanyId()) return null;   // sessão de outra empresa
    const u = q1('SELECT username, ativo, token_v FROM users WHERE username=?', p.u);
    return u && u.ativo && (u.token_v || 0) === (p.v || 0) ? u.username : null;
  } catch { return null; }
};

// abre (ou cria) a empresa default logo na subida do processo, igual sempre foi — garante que
// o banco de produção existente continua sendo inicializado/migrado mesmo antes da 1ª requisição.
entryFor(DEFAULT_COMPANY_ID);
