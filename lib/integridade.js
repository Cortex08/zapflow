// Conferência feita a cada subida do servidor: conserta o que as falhas corrigidas em 01/jan/2027
// podem ter deixado para trás e AVISA no log se encontrar sinal de que alguém as usou.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, q1, run, getS, setS, pastaMidia, pastaUploads, pastaAvatares, limparBackupHerdado } from './db.js';
import { log } from './bus.js';
import { withCompany, currentCompanyId, listCompanies, registerInstanceOwner, instanceIndexOf, desativarEmpresa, DEFAULT_COMPANY_ID, ROOT_DATA_DIR } from './tenancy.js';
import { backupDirAtual, listarBackups } from './backup.js';
import { encryptPass, decryptPass } from './ig.js';

const outras = () => listCompanies().filter(c => c.id !== DEFAULT_COMPANY_ID && c.status === 'ativa');
const naEmpresa = (id, fn) => withCompany(id, fn);

/** Empresas onde esta conexão está cadastrada (o certo é sempre uma só), da mais antiga para a mais nova. */
export function empresasComConexao(nome) {
  return listCompanies().map(c => ({ id: c.id, slug: c.slug, desde: naEmpresa(c.id, () => q1('SELECT created_at FROM instances WHERE name=?', nome)?.created_at) }))
    .filter(x => x.desde !== undefined).sort((a, b) => (a.desde || 0) - (b.desde || 0));
}

/** Depois de restaurar um backup: o arquivo veio de fora e pode trazer o nome da conexão de outra empresa. */
export function conferirRestauracao() {
  const eu = currentCompanyId();
  for (const i of q('SELECT id, name, label FROM instances')) {
    const dono = instanceIndexOf(i.name), outra = (dono != null && dono !== eu) || empresasComConexao(i.name).some(x => x.id !== eu);
    if (outra) { run('DELETE FROM instances WHERE id=?', i.id); log('warn', 'segurança', `A conexão "${i.label || i.name}" do backup pertence a outra empresa e não foi restaurada.`); }
  }
}

/** A mesma conexão em duas empresas só acontece se uma importou a da outra: fica com quem criou. */
function conexoesRepetidas() {
  let n = 0;
  const nomes = new Set(listCompanies().flatMap(c => naEmpresa(c.id, () => q("SELECT name FROM instances WHERE COALESCE(channel,'whatsapp')<>'simulado'").map(i => i.name))));
  for (const nome of nomes) {
    const donas = empresasComConexao(nome); if (!donas.length) continue;
    if (donas.length > 1) {
      for (const x of donas.slice(1)) { naEmpresa(x.id, () => run('DELETE FROM instances WHERE name=?', nome)); n++; }
      naEmpresa(DEFAULT_COMPANY_ID, () => log('error', 'segurança', `A conexão "${nome}" também estava cadastrada em outra(s) empresa(s): ${donas.slice(1).map(x => x.slug).join(', ')}. Foi retirada de lá e ficou só com a dona (${donas[0].slug}).`));
    }
    if (instanceIndexOf(nome) !== donas[0].id) registerInstanceOwner(nome, donas[0].id, naEmpresa(donas[0].id, () => q1('SELECT channel FROM instances WHERE name=?', nome)?.channel) || 'whatsapp');
  }
  return n;
}

/** Empresas criadas na mesma subida do servidor nasciam com segredos iguais: cada uma ganha os seus. */
function segredosRepetidos() {
  const vistos = { jwt_secret: new Set(), webhook_secret: new Set(), secret_key: new Set() }; let n = 0;
  for (const c of [{ id: DEFAULT_COMPANY_ID }, ...outras()]) naEmpresa(c.id, () => {
    for (const k of Object.keys(vistos)) {
      const v = getS(k);
      if (v && !vistos[k].has(v)) { vistos[k].add(v); continue; }
      if (k === 'secret_key') {   // senhas guardadas (Instagram/Messenger) precisam ser cifradas de novo com a chave nova
        const contas = q('SELECT id, ig_pass, msn_pass, msn_cookie FROM instances').map(i => ({ id: i.id, ...Object.fromEntries(['ig_pass', 'msn_pass', 'msn_cookie'].filter(x => i[x]).map(x => [x, decryptPass(i[x])])) }));
        setS(k, crypto.randomBytes(32).toString('hex'));
        for (const { id, ...s } of contas) for (const [col, claro] of Object.entries(s)) run(`UPDATE instances SET ${col}=? WHERE id=?`, claro ? encryptPass(claro) : null, id);
      } else setS(k, crypto.randomBytes(k === 'jwt_secret' ? 32 : 18).toString('hex'));
      vistos[k].add(getS(k)); n++;
    }
  });
  return n;
}

/** As empresas "Estrela de Davi" vazias que o bug de 30/dez criava a cada deploy (sem dono, sem dado). */
function fantasmas() {
  let n = 0;
  for (const c of outras()) {
    if (c.name !== 'Estrela de Davi' || c.email) continue;
    const vazia = naEmpresa(c.id, () => ['instances', 'inbox', 'contacts', 'campaigns'].every(t => !q1(`SELECT 1 FROM ${t} LIMIT 1`)));
    if (vazia) { desativarEmpresa(c.id); n++; }
  }
  return n;
}

/** Arquivos das outras empresas saem da pasta comum para a pasta delas (uma vez por empresa). */
function separarArquivos(c) {
  if (getS('arquivos_separados') === '1') return;
  const daCasa = naEmpresa(DEFAULT_COMPANY_ID, () => ({
    midia: new Set(q('SELECT path FROM media').map(m => path.basename(m.path || ''))), users: new Set(q('SELECT username FROM users').map(u => u.username)),
    uploads: new Set([...q("SELECT media_url u FROM inbox WHERE media_url LIKE '/uploads/%'"), ...q("SELECT media_url u FROM campaigns WHERE media_url LIKE '/uploads/%'")].map(x => path.basename(x.u))) }));
  const mover = (pasta, nome, destino, proibidos) => { const f = path.join(ROOT_DATA_DIR, pasta, path.basename(nome || '')); if (!nome || proibidos.has(path.basename(nome))) return; try { if (fs.statSync(f).isFile()) fs.renameSync(f, path.join(destino, path.basename(nome))); } catch {} };
  for (const m of q('SELECT path FROM media')) mover('media', m.path, pastaMidia(), daCasa.midia);
  for (const x of [...q("SELECT media_url u FROM inbox WHERE media_url LIKE '/uploads/%'"), ...q("SELECT media_url u FROM campaigns WHERE media_url LIKE '/uploads/%'")]) mover('uploads', x.u, pastaUploads(), daCasa.uploads);
  for (const u of q("SELECT username, avatar_url FROM users WHERE avatar_url<>''")) if (!daCasa.users.has(u.username)) mover('avatars', u.avatar_url, pastaAvatares(), new Set());
  for (const b of listarBackups()) { try { limparBackupHerdado(path.join(backupDirAtual(), b.nome), c); } catch (e) { log('warn', 'segurança', `Não consegui limpar o backup ${b.nome}: ${e.message}`); } }
  setS('arquivos_separados', '1');
}

export function conferirEmpresas() {
  const etapa = (nome, fn) => { try { return fn(); } catch (e) { console.error(`[zapflow] Conferência (${nome}):`, e.message); return 0; } };
  const f = etapa('fantasmas', fantasmas), r = etapa('conexões repetidas', conexoesRepetidas), s = etapa('segredos', segredosRepetidos);
  for (const c of outras()) etapa(`arquivos de ${c.slug}`, () => naEmpresa(c.id, () => separarArquivos(c)));
  const ativas = outras();
  console.log(`[zapflow] Empresas: ${ativas.length + 1} ativa(s)${ativas.length ? ` (além da principal: ${ativas.map(c => `${c.slug}, criada em ${new Date(c.created_at).toLocaleDateString('pt-BR')}`).join('; ')})` : ''}. Conferência: ${f} vazia(s) desligada(s), ${r} conexão(ões) repetida(s), ${s} segredo(s) trocado(s).`);
  return { f, r, s };
}
