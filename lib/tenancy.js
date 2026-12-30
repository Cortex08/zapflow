// Registro mestre de empresas (multi-tenant) + contexto da empresa atual na requisição.
//
// Cada empresa tem seu PRÓPRIO banco SQLite (zapflow.db) isolado fisicamente das outras —
// nada de "WHERE empresa_id = ?" espalhado pelas ~8 mil linhas de lib/*.js (um WHERE
// esquecido ali vazaria dado de uma empresa pra outra). Em vez disso, o AsyncLocalStorage
// guarda "qual é a empresa desta requisição" e lib/db.js escolhe sozinho o arquivo .db certo
// — todo o código que já existe (ia.js, atendimento.js, etc.) continua chamando q()/q1()/run()
// exatamente como sempre chamou, sem saber que agora existe mais de uma empresa.
//
// A empresa "default" é o cliente que já existia antes do SaaS (Estrela de Davi): continua
// usando o mesmo arquivo de sempre (DATA_DIR/zapflow.db, na raiz), sem nenhuma migração —
// zero risco de perder ou mover dado de produção. Empresas novas (cadastradas pelo site) ganham
// uma pasta própria em DATA_DIR/empresas/<slug>/.
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT_DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(ROOT_DATA_DIR, { recursive: true });
// "default" é só o nome técnico interno da empresa que já existia antes do SaaS — nunca foi
// pensado pra virar subdomínio de ninguém (ver migração abaixo, que troca isso por um endereço
// de verdade assim que o servidor sobe com essa mudança).
export const DEFAULT_SLUG = 'default';
const PALAVRAS_RESERVADAS = ['www', 'api', 'admin', DEFAULT_SLUG];

export const slugify = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')   // tira acento
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'empresa';

const masterDb = new DatabaseSync(path.join(ROOT_DATA_DIR, 'master.db'));
masterDb.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
masterDb.exec(`
CREATE TABLE IF NOT EXISTS companies(
  id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, email TEXT, pass TEXT,
  status TEXT DEFAULT 'ativa', created_at INTEGER);
CREATE TABLE IF NOT EXISTS instance_index(instance_name TEXT PRIMARY KEY, company_id INTEGER, channel TEXT DEFAULT 'whatsapp');
`);

const mq1 = (sql, ...p) => { const r = masterDb.prepare(sql).get(...p); return r ? { ...r } : null; };
const mq = (sql, ...p) => masterDb.prepare(sql).all(...p).map(r => ({ ...r }));
const mrun = (sql, ...p) => { const r = masterDb.prepare(sql).run(...p); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; };

// garante a empresa "default" (dado que já existia antes do multi-empresa)
{
  const r = masterDb.prepare('SELECT id FROM companies WHERE slug=?').get(DEFAULT_SLUG);
  if (!r) masterDb.prepare('INSERT INTO companies(slug,name,status,created_at) VALUES(?,?,?,?)')
    .run(DEFAULT_SLUG, 'Estrela de Davi', 'ativa', Date.now());
}
export const DEFAULT_COMPANY_ID = masterDb.prepare('SELECT id FROM companies WHERE slug=?').get(DEFAULT_SLUG).id;

export const getCompanyById = id => mq1('SELECT * FROM companies WHERE id=?', id);
export const getCompanyBySlug = slug => mq1('SELECT * FROM companies WHERE slug=?', String(slug || '').toLowerCase());
export const listCompanies = () => mq('SELECT * FROM companies ORDER BY created_at');

// Migração única (dez/2026): a empresa "default" não tinha endereço (subdomínio) próprio —
// só abria pelo domínio principal (meuzapflow.tech), que também é a vitrine pública do SaaS.
// Isso expunha a tela de login dela (com os usuários de verdade) pra qualquer visitante que
// clicasse em "Entrar" na vitrine. Dá um endereço de verdade pra ela, baseado no nome — só na
// primeira vez (se o slug já foi trocado por configurações, não mexe de novo).
{
  const def = getCompanyById(DEFAULT_COMPANY_ID);
  if (def.slug === DEFAULT_SLUG) {
    let novo = slugify(def.name), n = 2;
    while (PALAVRAS_RESERVADAS.includes(novo) || (getCompanyBySlug(novo) && getCompanyBySlug(novo).id !== DEFAULT_COMPANY_ID)) novo = `${slugify(def.name)}-${n++}`;
    mrun('UPDATE companies SET slug=? WHERE id=?', novo, DEFAULT_COMPANY_ID);
  }
}

// pasta de dados da empresa: a "default" usa a raiz de sempre (sem subpasta, sem migração) —
// por ID, nunca pelo slug (o slug dela pode mudar, como na migração acima; a pasta não pode).
export const companyDir = company => company.id === DEFAULT_COMPANY_ID ? ROOT_DATA_DIR : path.join(ROOT_DATA_DIR, 'empresas', company.slug);

// gera um slug único (sufixo numérico se já existir) — vira o subdomínio da empresa.
function uniqueSlug(base) {
  let slug = slugify(base), n = 2;
  while (getCompanyBySlug(slug) || PALAVRAS_RESERVADAS.includes(slug)) slug = `${slugify(base)}-${n++}`;
  return slug;
}

// Troca o subdomínio (slug) de uma empresa já cadastrada — usado em Configurações, pra
// qualquer empresa (inclusive a "default") poder escolher o próprio endereço.
export function renameCompanySlug(id, desejado) {
  const slug = slugify(desejado);
  if (PALAVRAS_RESERVADAS.includes(slug)) throw new Error('Esse endereço não pode ser usado, escolha outro');
  const dono = getCompanyBySlug(slug);
  if (dono && dono.id !== id) throw new Error('Esse endereço já está em uso por outra empresa');
  mrun('UPDATE companies SET slug=? WHERE id=?', slug, id);
  return getCompanyById(id);
}

export const instanceIndexOf = name => mq1('SELECT company_id FROM instance_index WHERE instance_name=?', name)?.company_id ?? null;
export const registerInstanceOwner = (name, companyId, channel = 'whatsapp') =>
  mrun('INSERT INTO instance_index(instance_name,company_id,channel) VALUES(?,?,?) ON CONFLICT(instance_name) DO UPDATE SET company_id=excluded.company_id, channel=excluded.channel', name, companyId, channel);
export const unregisterInstanceOwner = name => mrun('DELETE FROM instance_index WHERE instance_name=?', name);

/**
 * Cadastra uma empresa nova: gera o slug/subdomínio a partir do nome, cria a pasta de
 * dados dela e devolve a linha criada. A criação do banco SQLite + primeiro usuário
 * (dono da empresa) é feita por quem chamar isso (lib/db.js initCompanyDatabase), porque
 * tenancy.js não conhece o schema do zapflow.db — só o registro mestre de empresas.
 */
export function createCompany({ name, email }) {
  const slug = uniqueSlug(name);
  const { id } = mrun('INSERT INTO companies(slug,name,email,status,created_at) VALUES(?,?,?,?,?)', slug, String(name || '').trim(), String(email || '').trim().toLowerCase(), 'ativa', Date.now());
  fs.mkdirSync(companyDir({ slug }), { recursive: true });
  return getCompanyById(id);
}

/* ---------- contexto da empresa atual (por requisição) ---------- */
const als = new AsyncLocalStorage();
export const withCompany = (companyId, fn) => als.run({ companyId }, fn);
export const currentCompanyId = () => als.getStore()?.companyId ?? DEFAULT_COMPANY_ID;

/**
 * Pra toda rotina de fundo (worker, instagram, messenger, saúde, backup, etc.): roda `fn(company)`
 * uma vez pra cada empresa ativa, cada uma dentro do seu próprio contexto (withCompany), uma de
 * cada vez (nunca em paralelo — evita estourar limite de taxa dos serviços externos e mantém
 * qualquer "trava" (flag `busy`) de uma rotina válida pro ciclo inteiro, não só pra 1 empresa).
 * Erro numa empresa é logado e isolado: não impede as próximas de rodar nesse mesmo ciclo.
 */
export function forEachCompany(fn, onError) {
  for (const c of listCompanies()) {
    if (c.status !== 'ativa') continue;
    try { withCompany(c.id, () => fn(c)); }
    catch (e) { if (onError) onError(c, e); else console.error(`[zapflow] rotina de fundo falhou pra empresa ${c.slug}:`, e.message); }
  }
}
/** Igual forEachCompany, mas espera cada `fn(company)` (pode ser async) antes de ir pra próxima. */
export async function forEachCompanyAsync(fn, onError) {
  for (const c of listCompanies()) {
    if (c.status !== 'ativa') continue;
    try { await withCompany(c.id, () => fn(c)); }
    catch (e) { if (onError) onError(c, e); else console.error(`[zapflow] rotina de fundo falhou pra empresa ${c.slug}:`, e.message); }
  }
}
