// Banco SQLite embutido no Node (node:sqlite). Sem dependências externas.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
// foto de perfil da equipe (tela "quem está atendendo", estilo Netflix): fica num diretório
// à parte porque, ao contrário do UPLOAD_DIR (anexos de conversa, privados), é servida sem
// login — precisa aparecer ANTES da pessoa entrar.
export const AVATAR_DIR = path.join(DATA_DIR, 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });

// restauração de backup pedida pelo painel: troca o banco antes de abrir
// SQLite em modo WAL guarda escritas recentes nos arquivos -wal/-shm ao lado do .db principal —
// só renomear/mover o .db e IGNORAR (ou pior, apagar) esses dois arquivos tinha dois efeitos
// ruins: (1) a cópia de segurança "antes de restaurar" ficava sem o -wal/-shm que tinha
// acabado, perdendo as escritas mais recentes bem na hora que mais precisava de uma cópia
// íntegra; (2) se o backup enviado pra restaurar também viesse com seu próprio -wal/-shm (nem
// sempre vem, mas pode), eles ficavam pra trás em restaurar.db-wal/-shm e nunca entravam no
// banco restaurado. Agora move os três arquivos (.db, -wal, -shm) juntos nos dois sentidos
// (bug corrigido em dez/2026).
{ const novo = path.join(DATA_DIR, 'restaurar.db'), atual = path.join(DATA_DIR, 'zapflow.db');
  const moverTrio = (de, para) => { for (const x of ['', '-wal', '-shm']) { try { if (fs.existsSync(de + x)) fs.renameSync(de + x, para + x); } catch {} } };
  if (fs.existsSync(novo)) { try {
    if (fs.existsSync(atual)) moverTrio(atual, path.join(DATA_DIR, `zapflow-antes-de-restaurar-${Date.now()}.db`));
    moverTrio(novo, atual);
    console.log('[zapflow] Backup restaurado');
  } catch (e) { console.error('[zapflow] Falha ao restaurar backup:', e.message); } } }
export const db = new DatabaseSync(path.join(DATA_DIR, 'zapflow.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;');

const cache = new Map();
const st = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
export const q = (sql, ...p) => st(sql).all(...p).map(r => ({ ...r }));
export const q1 = (sql, ...p) => { const r = st(sql).get(...p); return r ? { ...r } : null; };
export const run = (sql, ...p) => { const r = st(sql).run(...p); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; };
export const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

db.exec(`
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
-- mídia recebida do cliente (foto do imóvel): o arquivo fica em /data/media e aqui
-- ficam os dados (o que a IA viu, o que ela deduziu e com que confiança).
CREATE TABLE IF NOT EXISTS media(
  id INTEGER PRIMARY KEY, instance_id INTEGER, phone TEXT, path TEXT, mimetype TEXT, origem TEXT,
  ts INTEGER, descricao TEXT, filtros TEXT, visto INTEGER DEFAULT 0, external_id TEXT);
CREATE TABLE IF NOT EXISTS ig_automations(
  id INTEGER PRIMARY KEY, instance_id INTEGER REFERENCES instances(id) ON DELETE CASCADE, type TEXT, name TEXT, media_pk TEXT, media_label TEXT,
  keyword TEXT DEFAULT '', message TEXT, active INTEGER DEFAULT 1, since_ts INTEGER, last_run INTEGER DEFAULT 0, campaign_id INTEGER, triggered INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ig_jobs(id INTEGER PRIMARY KEY, instance_id INTEGER REFERENCES instances(id) ON DELETE CASCADE, list_id INTEGER REFERENCES lists(id) ON DELETE CASCADE, limit_n INTEGER DEFAULT 0, skip_sent INTEGER DEFAULT 1, status TEXT DEFAULT 'running', found INTEGER DEFAULT 0, added INTEGER DEFAULT 0, skipped INTEGER DEFAULT 0, cursor TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS ig_seen(automation_id INTEGER REFERENCES ig_automations(id) ON DELETE CASCADE, user_id TEXT, ts INTEGER, PRIMARY KEY(automation_id, user_id));
CREATE TABLE IF NOT EXISTS ig_media_seen(automation_id INTEGER REFERENCES ig_automations(id) ON DELETE CASCADE, media_pk TEXT, PRIMARY KEY(automation_id, media_pk));
-- controla, por conversa do Messenger, quando foi a última vez que mandamos a mensagem
-- automática (painel do Messenger) — é o que evita mandar ela de novo a cada mensagem
-- da mesma pessoa, só depois que passar o prazo configurado.
CREATE TABLE IF NOT EXISTS msn_auto_sent(instance_id INTEGER, phone TEXT, last_ts INTEGER, PRIMARY KEY(instance_id, phone));
`);
// Colunas novas (bancos criados antes do suporte ao Instagram)
// o catch vazio escondia QUALQUER erro de migração, não só o esperado ("coluna já existe" —
// que acontece toda vez que o servidor reinicia com o banco já migrado antes). Um erro de
// verdade aqui (nome de tabela errado, SQL inválido) ficava completamente mudo e só aparecia
// muito depois, de um jeito confuso, em algum outro código que esperava a coluna existir (bug
// corrigido em dez/2026).
const addCol = (t, c, d) => { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch (e) { if (!/duplicate column name/i.test(e.message)) console.error(`[zapflow] Falha ao migrar ${t}.${c}:`, e.message); } };
addCol('instances', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol('instances', 'ig_user', 'TEXT'); addCol('instances', 'ig_pass', 'TEXT');
addCol('instances', 'ig_proxy', 'TEXT'); addCol('instances', 'ig_since', 'INTEGER DEFAULT 0'); addCol('instances', 'note', "TEXT DEFAULT ''");
// Messenger (não oficial): e-mail da conta, senha/cookie guardados criptografados e o
// cursor da caixa de entrada (como no Instagram).
addCol('instances', 'msn_email', 'TEXT'); addCol('instances', 'msn_pass', 'TEXT'); addCol('instances', 'msn_cookie', 'TEXT');
addCol('instances', 'msn_proxy', 'TEXT'); addCol('instances', 'msn_since', 'INTEGER DEFAULT 0');
addCol('lists', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol('campaigns', 'channel', "TEXT DEFAULT 'whatsapp'"); addCol('campaigns', 'kind', "TEXT DEFAULT 'normal'");
addCol('messages', 'handle', 'TEXT');
addCol('users', 'role', "TEXT DEFAULT 'admin'"); addCol('users', 'nome', "TEXT DEFAULT ''"); addCol('users', 'ativo', 'INTEGER DEFAULT 1');
addCol('users', 'avatar_url', "TEXT DEFAULT ''");
addCol('users', 'token_v', 'INTEGER DEFAULT 0'); addCol('users', 'last_login', 'INTEGER DEFAULT 0');
// conexões (instâncias) que esse atendente pode ver/atender — '[]' = vê todas (sem restrição).
// útil quando tem gente cuidando de números diferentes, pra cada um só ver o que é dele.
addCol('users', 'instances', "TEXT DEFAULT '[]'");
addCol('inbox', 'autor', 'TEXT');
addCol('inbox', 'ts_envio', 'INTEGER DEFAULT 0');   // hora em que o cliente escreveu (pode ser bem antes da chegada)
addCol('inbox', 'media_id', 'INTEGER DEFAULT 0');     // foto que o cliente mandou (para o painel mostrar a imagem)
addCol('inbox', 'media_url', 'TEXT');                 // foto/áudio/arquivo ENVIADO (atendente ou IA) — link público em /uploads
addCol('inbox', 'media_tipo', "TEXT DEFAULT ''");     // 'image' | 'video' | 'audio' | 'document' (do envio acima)
addCol('inbox', 'media_nome', "TEXT DEFAULT ''");     // nome original do arquivo enviado (pro chip mostrar algo melhor que a URL)
addCol('inbox', 'ack', "TEXT DEFAULT ''");            // confirmação do WhatsApp para mensagem NOSSA: '' (mandada) | 'sent' | 'delivered' | 'read' — vira os tiquinhos no painel

/* ---- configurações ---- */
const PORT = process.env.PORT || 3000;
const DEFAULTS = {
  evolution_url: process.env.EVOLUTION_URL || 'http://localhost:8080',
  evolution_key: process.env.EVOLUTION_API_KEY || '',
  public_url: process.env.PUBLIC_URL || `http://localhost:${PORT}`,
  webhook_secret: crypto.randomBytes(18).toString('hex'),
  jwt_secret: crypto.randomBytes(32).toString('hex'),
  google_maps_key: process.env.GOOGLE_MAPS_API_KEY || '',
  ig_url: process.env.IG_URL || 'http://localhost:8090', ig_key: process.env.IG_API_KEY || '', secret_key: crypto.randomBytes(32).toString('hex'),
  msn_url: process.env.MSN_URL || 'http://localhost:8091', msn_key: process.env.MSN_API_KEY || '',
  default_country: '55', timezone: 'America/Sao_Paulo',
  optout_keywords: 'sair,parar,stop,cancelar,remover', optout_reply: '',
  ia_enabled: '0', ia_mode: 'copiloto', ia_sugestoes: 'clique', ia_estudo_on: '1', ia_estudo_auto: '1', ia_instances: '', ia_ignorar: '', ia_pausa_horas: '12', ia_debounce: '8', ia_max_respostas: '30',
  ollama_url: process.env.OLLAMA_URL || 'http://localhost:11434', ollama_model: process.env.OLLAMA_MODEL || 'qwen2.5:7b',
  crm_url: process.env.CRM_URL || 'https://xwcuaicofmufcdzhtkqr.supabase.co', crm_key: process.env.CRM_KEY || 'sb_publishable_qoWyaUf5UbuD3JvznqlxAg_UoCFHUuX',
  crm_token: process.env.CRM_TOKEN || '', ia_nome: 'Estela', ia_agendar: '1',
  saude_auto_pausar: '1', site_url: process.env.SITE_URL || 'https://crmestrela.vercel.app', visitas_grupo_ativo: '0', visitas_grupo_instancia: '', visitas_grupo_jid: '', visitas_grupo_nome: '', visitas_grupo_modelo: '', visitas_grupo_cancelar: '1', audio_transcrever: '1', whisper_url: process.env.WHISPER_URL || 'http://localhost:9000', audio_max_segundos: '300', ia_empresa: 'Imobiliária Estrela de Davi', ia_instrucoes: '',
  delay_min: '15', delay_max: '40', batch_size: '20', batch_pause: '120', daily_limit: '200', window_start: '8', window_end: '20',
  // assinatura automática nas respostas do painel (pedido de 16/12: deixar o atendimento mais "profissional" —
  // o cliente passa a saber quem, de carne e osso, está falando com ele) e aviso de demora na Fila.
  assinatura_on: '1', assinatura_texto: '— {nome}', sla_alerta_min: '15',
  // distribuição automática entre atendentes (pega o de menor carga, só quando a IA não ia
  // responder de qualquer jeito), aviso de fora de horário e pesquisa de satisfação ao finalizar
  distribuicao_on: '0',
  fora_horario_on: '0', horario_aten_inicio: '8', horario_aten_fim: '20', fora_horario_cooldown_h: '6',
  fora_horario_msg: 'Nosso atendimento é das {inicio}h às {fim}h. Recebemos sua mensagem e, assim que abrirmos, alguém te responde por aqui! 🙂',
  pesquisa_on: '0', pesquisa_msg: 'Antes de encerrar: de 0 a 10, qual nota você dá para o nosso atendimento? Responda só com o número 🙂',
  pesquisa_agradecimento: 'Muito obrigado pela nota! 🙏'
};
for (const [k, v] of Object.entries(DEFAULTS)) db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, String(v));
// variáveis de ambiente vencem o valor salvo quando definidas (facilita trocar o token / Ollama pelo .env)
for (const k of ['crm_token', 'ollama_url', 'whisper_url']) { const e = process.env[k.toUpperCase()]; if (e) db.prepare('UPDATE settings SET value=? WHERE key=?').run(e, k); }
const S = new Map(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));
export const getS = k => S.get(k) ?? '';
export const numS = (k, d = 0) => { const n = Number(S.get(k)); return Number.isFinite(n) ? n : d; };
export const setS = (k, v) => { S.set(k, String(v)); db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); };
export const allS = () => Object.fromEntries(S);

/* ---- senha / token ---- */
export const hashPass = (p, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(p, salt, 64).toString('hex')}`;
export const checkPass = (p, stored) => {
  const [salt, h] = String(stored || '').split(':'); if (!salt || !h) return false;
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(p, salt, 64); return a.length === b.length && crypto.timingSafeEqual(a, b);
};
export const signToken = (user, days = 7) => {
  const v = q1('SELECT token_v FROM users WHERE username=?', user)?.token_v || 0;
  const body = Buffer.from(JSON.stringify({ u: user, v, exp: Date.now() + days * 864e5 })).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', getS('jwt_secret')).update(body).digest('base64url');
};
export const verifyToken = t => {
  try {
    const [body, sig] = String(t).split('.'); const good = crypto.createHmac('sha256', getS('jwt_secret')).update(body).digest('base64url');
    if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()); if (!(p.exp > Date.now())) return null;
    const u = q1('SELECT username, ativo, token_v FROM users WHERE username=?', p.u);   // conta desativada ou senha trocada derruba a sessão
    return u && u.ativo && (u.token_v || 0) === (p.v || 0) ? u.username : null;
  } catch { return null; }
};

/* ---- usuário admin inicial ---- */
if (!q1('SELECT id FROM users LIMIT 1')) {
  const u = process.env.ADMIN_USER || 'admin', p = process.env.ADMIN_PASS || 'admin123';
  run('INSERT INTO users(username,pass,created_at) VALUES(?,?,?)', u, hashPass(p), Date.now());
  console.log(`[zapflow] Usuário inicial criado: ${u}${process.env.ADMIN_PASS ? '' : ' / senha padrão admin123 (TROQUE em Configurações)'}`);
}
