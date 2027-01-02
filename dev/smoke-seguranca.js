// Segurança entre empresas: o cadastro é aberto na internet, então a "empresa nova" aqui faz o papel
// de alguém mal-intencionado. Nada do que ela tenta pode alcançar a empresa principal.
// Uso: node dev/smoke-seguranca.js
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http'; import net from 'node:net';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const MP = 18430, SP = 13430, IP = 18431, DOMAIN = 'test.local', DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'zfseg-'));
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CHAVE = 'CHAVE-GLOBAL-DA-EVOLUTION', TOKEN_CRM = 'TOKEN-DO-CRM-DA-IMOBILIARIA';
const env = { ...process.env, MOCK_PORT: MP, MOCK_KEY: CHAVE, PORT: SP, DATA_DIR: DATA, EVOLUTION_URL: `http://127.0.0.1:${MP}`, EVOLUTION_API_KEY: CHAVE, PUBLIC_URL: `http://127.0.0.1:${SP}`, ADMIN_PASS: 'senha-da-imobiliaria', PANEL_DOMAIN: DOMAIN,
  CRM_URL: `http://127.0.0.1:${IP}`, CRM_KEY: 'crm-pub', CRM_TOKEN: TOKEN_CRM, IG_URL: `http://127.0.0.1:${IP}`, IG_API_KEY: 'CHAVE-DO-IG', MSN_URL: `http://127.0.0.1:${IP}`, MSN_API_KEY: 'CHAVE-DO-MSN', OLLAMA_URL: `http://127.0.0.1:${IP}`, WHISPER_URL: `http://127.0.0.1:${IP}` };
const sleep = ms => new Promise(r => setTimeout(r, ms)); let fails = 0, saida = '';
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const mockP = spawn('node', ['dev/mock-evolution.js'], { cwd: root, env, stdio: 'ignore' });
// serviço interno "secreto": guarda quem bateu nele e com que cabeçalhos
const batidas = []; const interno = http.createServer((q, r) => { batidas.push({ url: q.url, h: q.headers }); r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"segredo":"interno"}'); }).listen(IP, '127.0.0.1');
let srv = null;
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await sleep(150); } return false; }
function req(host, method, p, body, token, extra = {}) {
  return new Promise((resolve, reject) => {
    const bin = Buffer.isBuffer(body), data = body === undefined ? undefined : bin ? body : Buffer.from(JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port: SP, method, path: p, headers: { Host: host, ...(bin ? {} : { 'Content-Type': 'application/json' }), ...(data ? { 'Content-Length': data.length } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extra } },
      res => { const c = []; res.on('data', x => c.push(x)); res.on('end', () => { const buf = Buffer.concat(c); let d; try { d = JSON.parse(buf.toString()); } catch { d = buf.toString(); } resolve({ s: res.statusCode, d, buf }); }); });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cru = txt => new Promise(res => { let o = ''; const s = net.connect(SP, '127.0.0.1', () => s.write(txt)); s.on('data', d => o += d); s.on('close', () => res(o)); s.on('error', () => res(o)); setTimeout(() => { s.destroy(); res(o); }, 1200); });
const sobe = async () => { srv = spawn('node', ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] }); srv.saiu = false; srv.on('exit', () => { srv.saiu = true; }); srv.stdout.on('data', d => saida += d); srv.stderr.on('data', d => saida += d); await until(async () => (await req('x.local', 'GET', '/api/health')).s === 200); };
const desce = () => new Promise(r => { if (srv.saiu) return r(); srv.once('exit', r); srv.kill('SIGTERM'); });
const mock = async (p, b = {}) => (await fetch(`http://127.0.0.1:${MP}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
const CASA = 'estrela-de-davi.' + DOMAIN;
const entrar = async (host, u, s) => (await req(host, 'POST', '/api/login', { username: u, password: s })).d.token;
const nova = async (empresa, email, senha = 'senha-qualquer-1') => { const r = await req(DOMAIN, 'POST', '/api/empresas', { empresa, email, senha }); const host = `${r.d.slug}.${DOMAIN}`, tok = await entrar(host, email, senha); return { host, tok, slug: r.d.slug, s: r.s, api: (m, p, b, h) => req(host, m, '/api' + p, b, tok, h) }; };

try {
  await sobe();
  let tokCasa = await entrar(CASA, 'admin', 'senha-da-imobiliaria'); const casa = (m, p, b) => req(CASA, m, '/api' + p, b, tokCasa);
  const inst = (await casa('POST', '/instances', { label: 'WhatsApp da imobiliaria' })).d;
  await mock(`/mock/scan/${inst.name}`); await until(async () => (await casa('GET', '/instances')).d[0].status === 'open');

  console.log('Empresa nova não herda chave nenhuma do servidor nem da imobiliária');
  const z = await nova('Empresa Nova', 'dono@nova.test');
  ok(z.s === 200 && !!z.tok, 'cadastro e login funcionam');
  const bancoZ = () => { const pasta = path.join(DATA, 'empresas'); const d = fs.readdirSync(pasta).map(n => path.join(pasta, n, 'zapflow.db')).filter(f => fs.existsSync(f)); return d; };
  const conteudo = bancoZ().map(f => { const b = new DatabaseSync(f); const r = b.prepare('SELECT key, value FROM settings').all(); b.close(); return JSON.stringify(r); }).join('');
  ok(![CHAVE, TOKEN_CRM, 'CHAVE-DO-IG', 'CHAVE-DO-MSN', 'crm-pub'].some(x => conteudo.includes(x)), 'nenhuma chave no banco dela');
  const cfgZ = (await z.api('GET', '/settings')).d, iaZ = (await z.api('GET', '/ia')).d;
  ok(!JSON.stringify(cfgZ).includes('127.0.0.1') || !cfgZ.evolution_url, 'configurações não mostram endereço interno da Evolution');
  ok(cfgZ.dona_do_servidor === false && (await casa('GET', '/settings')).d.dona_do_servidor === true, 'a tela sabe quem administra o servidor');
  ok(iaZ.crm_token_set === false && !iaZ.crm_url && iaZ.ia_empresa === 'Empresa Nova', `IA nasce sem o CRM da imobiliária e com o nome da própria empresa (${iaZ.ia_empresa})`);

  console.log('Não importa nem derruba o WhatsApp de outra empresa');
  const sy = await z.api('POST', '/instances/sync');
  ok(sy.d.imported === 0 && (await z.api('GET', '/instances')).d.length === 0, `sincronizar não traz conexão dos outros (trouxe ${sy.d.imported})`);
  await mock(`/mock/inbound/${inst.name}`, { from: '5511900000077', text: 'Oi, ainda tem a casa?' });
  ok(await until(async () => (await casa('GET', '/conversations')).d.length === 1, 4000), 'mensagem do cliente continua caindo na imobiliária');
  const meu = (await z.api('POST', '/instances', { label: 'Meu chip' })).d; await mock(`/mock/scan/${meu.name}`);
  ok(await until(async () => (await z.api('GET', '/instances')).d[0]?.status === 'open', 6000), 'e ela conecta o próprio WhatsApp normalmente, sem ver a chave');

  console.log('Não usa o servidor para alcançar a rede interna');
  batidas.length = 0;
  const t1 = await z.api('POST', '/settings/test', { evolution_url: `http://127.0.0.1:${IP}` });
  await z.api('PUT', '/settings', { evolution_url: `http://127.0.0.1:${IP}`, evolution_key: 'x', ig_url: `http://127.0.0.1:${IP}`, public_url: 'http://mal.test' });
  await z.api('PUT', '/ia', { ollama_url: `http://127.0.0.1:${IP}`, whisper_url: `http://127.0.0.1:${IP}` });
  const c1 = await z.api('PUT', '/ia', { crm_url: `http://127.0.0.1:${IP}`, crm_key: 'a', crm_token: 'b' }), c2 = await z.api('PUT', '/ia', { ia_api_url: 'http://localhost:8080/v1' }), c3 = await z.api('PUT', '/ia', { crm_url: 'http://169.254.169.254/latest' });
  await z.api('POST', '/ia/crm/test'); await z.api('POST', '/ia/nuvem/test');
  ok(t1.s === 403 && [c1, c2, c3].every(r => r.s === 400), `endereços internos recusados (${[t1, c1, c2, c3].map(r => r.s).join(', ')})`);
  ok(batidas.length === 0, `nada chegou ao serviço interno (${batidas.length} batida(s))`);
  await casa('POST', '/instances/sync'); ok((await casa('GET', '/settings')).d.evolution_url === `http://127.0.0.1:${MP}`, 'a configuração da dona do servidor não mudou');

  console.log('Login de uma empresa não vale na outra');
  await z.api('POST', '/users', { username: 'admin', password: 'senha-do-atacante', role: 'admin' });
  const tokAdmZ = await entrar(z.host, 'admin', 'senha-do-atacante');
  ok((await req(CASA, 'GET', '/api/users', undefined, tokAdmZ)).s === 401, 'token do "admin" de uma empresa nova é recusado na imobiliária');
  const w = await nova('Terceira', 'dono@terceira.test'); await w.api('POST', '/users', { username: 'admin', password: 'senha-da-terceira', role: 'admin' });
  ok((await req(w.host, 'GET', '/api/users', undefined, tokAdmZ)).s === 401, 'nem entre duas empresas criadas na mesma subida do servidor');

  console.log('Foto de perfil e arquivos separados');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await req(CASA, 'POST', '/api/me/avatar', PNG, tokCasa, { 'Content-Type': 'image/png' });
  await req(z.host, 'POST', '/api/me/avatar', Buffer.concat([PNG, Buffer.from('OUTRA')]), tokAdmZ, { 'Content-Type': 'image/png' });
  ok((await req(CASA, 'GET', '/avatars/admin.png')).buf.length === PNG.length, 'o "admin" de outra empresa não troca a foto do "admin" da imobiliária');
  const up = (await req(CASA, 'POST', '/api/upload', Buffer.from('tabela de preços'), tokCasa, { 'X-Filename': 'tabela.txt', 'Content-Type': 'text/plain' })).d;
  ok((await req(CASA, 'GET', `${up.url}?token=${tokCasa}`)).s === 200 && (await req(z.host, 'GET', `${up.url}?token=${z.tok}`)).s === 404, 'arquivo enviado pela imobiliária não abre para outra empresa');

  console.log('Backup "restaurado" com armadilha não lê, não apaga e não toma nada de ninguém');
  const alvo = path.join(DATA, 'zapflow.db'), arqZ = path.join(DATA, 'armadilha.db');
  { const f = bancoZ().find(x => { const b = new DatabaseSync(x); const e = b.prepare("SELECT 1 FROM users WHERE username='dono@nova.test'").get(); b.close(); return !!e; }); fs.copyFileSync(f, arqZ); for (const x of ['-wal', '-shm']) if (fs.existsSync(f + x)) fs.copyFileSync(f + x, arqZ + x);
    const b = new DatabaseSync(arqZ); b.exec('PRAGMA journal_mode=DELETE;');
    b.prepare("INSERT INTO media(id,instance_id,phone,path,mimetype,origem,ts) VALUES(900,1,'x',?,'image/jpeg','whatsapp',1)").run(alvo);
    b.prepare("INSERT INTO media(id,instance_id,phone,path,mimetype,origem,ts) VALUES(901,1,'x',?,'image/jpeg','simulador',1)").run(alvo);
    b.prepare("INSERT INTO instances(name,label,status,created_at) VALUES(?,?,'open',1)").run(inst.name, 'roubada');
    b.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('evolution_url',?)").run(`http://127.0.0.1:${IP}`); b.close(); }
  const rest = await req(z.host, 'POST', '/api/sistema/restaurar', fs.readFileSync(arqZ), z.tok, { 'Content-Type': 'application/octet-stream' });
  const tz = await entrar(z.host, 'dono@nova.test', 'senha-qualquer-1'); const az = (m, p, b) => req(z.host, m, '/api' + p, b, tz);
  ok(rest.s === 200 && !!tz, 'a restauração em si funciona');
  const lido = await az('GET', '/media/900');
  ok(lido.s === 404 && !lido.buf.toString('latin1').includes('SQLite format'), `não lê o banco da imobiliária pela rota de foto (HTTP ${lido.s})`);
  await az('POST', '/ia/simular/limpar'); await sleep(200);
  ok(fs.existsSync(alvo), 'nem apaga arquivo de fora da pasta dela');
  ok(!(await az('GET', '/instances')).d.some(i => i.name === inst.name), 'nem ganha a conexão da imobiliária');
  batidas.length = 0; await az('GET', '/instances/1/qr'); await sleep(300); ok(batidas.length === 0, 'nem redireciona a Evolution para outro endereço');

  console.log('Trocar o endereço da empresa não perde os dados');
  const lista = (await w.api('POST', '/lists', { name: 'Clientes' })).d; await w.api('POST', `/lists/${lista.id}/import`, { text: 'nome;telefone\nAna;11988880001' });
  const tr = await w.api('PUT', '/settings/dominio', { slug: 'terceira-nova' });
  await desce(); await sobe(); tokCasa = await entrar(CASA, 'admin', 'senha-da-imobiliaria');
  const hw = 'terceira-nova.' + DOMAIN, tw = await entrar(hw, 'dono@terceira.test', 'senha-qualquer-1');
  ok(tr.s === 200 && !!tw && (await req(hw, 'GET', '/api/lists', undefined, tw)).d[0]?.total === 1, 'depois de reiniciar, login e contatos continuam lá');
  const v = await nova('Terceira', 'outro@dono.test');   // pega o endereço antigo
  ok(v.slug === 'terceira' && (await v.api('GET', '/lists')).d.length === 0, 'quem pega o endereço antigo começa do zero, sem ver os dados da outra');

  console.log('Um pedido malformado não derruba o sistema');
  const r400 = await cru('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'); await cru('GET /%E0%A4%A HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'); await sleep(300);
  ok(/400/.test(r400.split('\r\n')[0]) && !srv.saiu && (await req(CASA, 'GET', '/api/health')).s === 200, `responde 400 e continua no ar (${r400.split('\r\n')[0]})`);

  console.log('Cadastro em massa é barrado');
  let barrou = 0; for (let k = 0; k < 8; k++) if ((await req(DOMAIN, 'POST', '/api/empresas', { empresa: 'Robo ' + k, email: `r${k}@x.test`, senha: 'senha-qualquer-1' })).s === 429) barrou++;
  ok(barrou >= 3, `${barrou} de 8 cadastros seguidos recusados`);

  console.log('Servidor que já foi explorado antes da correção: a conferência da subida conserta e avisa');
  await desce();
  const mb = new DatabaseSync(path.join(DATA, 'master.db')); const cz = mb.prepare("SELECT id, pasta FROM companies WHERE email='dono@nova.test'").get();
  mb.prepare('UPDATE instance_index SET company_id=? WHERE instance_name=?').run(cz.id, inst.name);
  const fant = mb.prepare("INSERT INTO companies(slug,name,status,created_at) VALUES('estrela-de-davi-2','Estrela de Davi','ativa',1)").run().lastInsertRowid; mb.close();
  const bz = new DatabaseSync(path.join(DATA, 'empresas', cz.pasta, 'zapflow.db'));
  bz.prepare("INSERT INTO instances(name,label,status,created_at) VALUES(?,?,'open',?)").run(inst.name, 'roubada', Date.now());
  const casaDb = new DatabaseSync(alvo), jwt = casaDb.prepare("SELECT value FROM settings WHERE key='jwt_secret'").get().value; casaDb.close();
  bz.prepare("UPDATE settings SET value=? WHERE key='jwt_secret'").run(jwt);
  for (const [k, val] of [['evolution_key', CHAVE], ['crm_token', TOKEN_CRM]]) bz.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(k, val);
  bz.prepare("DELETE FROM settings WHERE key='arquivos_separados'").run();
  const pb = path.join(DATA, 'backups', 'empresas', cz.pasta); fs.mkdirSync(pb, { recursive: true }); bz.exec(`VACUUM INTO '${path.join(pb, 'zapflow-2026-12-31_1119.db')}'`); bz.close();
  saida = ''; await sobe(); tokCasa = await entrar(CASA, 'admin', 'senha-da-imobiliaria');
  const t2 = await entrar(z.host, 'dono@nova.test', 'senha-qualquer-1');
  ok(!(await req(z.host, 'GET', '/api/instances', undefined, t2)).d.some(i => i.name === inst.name) && (await casa('GET', '/instances')).d.some(i => i.name === inst.name), 'conexão importada indevidamente volta a ser só da dona');
  ok(/também estava cadastrada/.test(saida), 'e o log avisa que isso tinha acontecido');
  await mock(`/mock/inbound/${inst.name}`, { from: '5511900000088', text: 'Bom dia' });
  ok(await until(async () => (await casa('GET', '/conversations')).d.length === 2, 4000), 'mensagens voltam a cair na imobiliária');
  const b2 = new DatabaseSync(path.join(DATA, 'empresas', cz.pasta, 'zapflow.db')); const s2 = Object.fromEntries(b2.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value])); b2.close();
  ok(!s2.evolution_key && !s2.crm_token && s2.jwt_secret !== jwt, 'chaves herdadas apagadas e segredo de login trocado');
  ok(!fs.readFileSync(path.join(pb, 'zapflow-2026-12-31_1119.db')).includes(CHAVE) && !fs.readFileSync(path.join(pb, 'zapflow-2026-12-31_1119.db')).includes(TOKEN_CRM), 'backups antigos dela também ficam sem as chaves');
  const mb2 = new DatabaseSync(path.join(DATA, 'master.db')); ok(mb2.prepare('SELECT status FROM companies WHERE id=?').get(fant).status === 'desativada', 'empresa fantasma vazia é desligada'); mb2.close();
  ok((await casa('GET', '/settings')).d.evolution_key_set === true && (await casa('GET', '/ia')).d.crm_token_set === true, 'a imobiliária continua com a chave da Evolution e o CRM dela');
} catch (e) { console.error(e); fails++; }
finally { try { srv?.kill(); } catch {} try { mockP.kill(); } catch {} interno.close(); fs.rmSync(DATA, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo ✓'); process.exit(fails ? 1 : 0);
