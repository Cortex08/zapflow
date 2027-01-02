// Atendente com IA local (Ollama) para as mensagens recebidas no WhatsApp.
// Busca imóveis no CRM (Supabase, funções ia_*), responde sozinha (modo automático)
// ou sugere a resposta para um humano aprovar (modo copiloto). Pausa quando um humano assume.
import { db, q, q1, run, getS, numS, setS, registerSchema, guardaMediaExterna, arquivoDaMidia } from './db.js';
import { buscaExterna } from './rede.js';
import { emit, log } from './bus.js';
import { getInst, sendText, sendMedia } from './instances.js';
import { sleep } from './util.js';
import { avisarVisita, avisarCancelamento, avisarChegada } from './grupo_visitas.js';
import { confirmacaoVisita, mensagensConfirmacao, textoLembrete, textoPosVisita, ateQuando, quandoTexto, epochDe, clienteConfig, CHEGANDO, visitaDeHoje, ajustarDespedida } from './visita_cliente.js';
import { documentoLocacao } from './locacao.js';
import { descreverFoto } from './visao.js';
import { buscarHistorico, jaBuscou as jaBuscouHistorico } from './historico.js';
import { currentCompanyId, forEachCompany, forEachCompanyAsync } from './tenancy.js';
import fs from 'node:fs';

// Multi-empresa (dez/2026): as filas/travas de atendimento aqui embaixo (timers, busy, again,
// falhas, fila, lidoAte) são por conversa (instância + telefone), mas id de instância não é
// mais único globalmente — cada empresa tem seu próprio banco com autoincrement começando do
// 1. Sem a empresa na chave, duas empresas com a "instância #1" falando com o mesmo telefone
// colidiam: o debounce/trava de uma cancelava silenciosamente o da outra. Toda chave de conversa
// agora passa por essa função.
const chaveConversa = (iid, phone) => `${currentCompanyId()}:${iid}:${phone}`;

// Tudo aqui dentro roda uma vez POR EMPRESA, no momento em que o banco dela é aberto pela
// primeira vez (lib/db.js registerSchema) — por isso usa `raw` direto (prepare/exec), nunca
// getS/setS/run: essas resolvem a empresa "atual" pelo contexto da requisição, que durante a
// abertura de uma empresa nova ainda não é necessariamente ESSA empresa.
registerSchema(raw => {
  raw.exec(`
CREATE TABLE IF NOT EXISTS ia_conversas(
  instance_id INTEGER NOT NULL, phone TEXT NOT NULL,
  paused_until INTEGER DEFAULT 0, handoff INTEGER DEFAULT 0, motivo TEXT DEFAULT '',
  respostas INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0,
  PRIMARY KEY(instance_id, phone));
CREATE TABLE IF NOT EXISTS ia_sugestoes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, instance_id INTEGER, phone TEXT, name TEXT DEFAULT '',
  pergunta TEXT DEFAULT '', texto TEXT, fotos TEXT DEFAULT '[]', ferramentas TEXT DEFAULT '[]',
  status TEXT DEFAULT 'pendente', created_at INTEGER, visita TEXT);
CREATE INDEX IF NOT EXISTS ia_sug_st ON ia_sugestoes(status, created_at);
CREATE TABLE IF NOT EXISTS ia_enviadas(external_id TEXT PRIMARY KEY, ts INTEGER);
CREATE TABLE IF NOT EXISTS ia_visitas(id INTEGER PRIMARY KEY, ts INTEGER, instance_id INTEGER, phone TEXT, visita_id TEXT, imovel TEXT, quando TEXT, corretor TEXT, status TEXT DEFAULT 'marcada');
`);
  try { raw.exec('ALTER TABLE ia_visitas ADD COLUMN cliente TEXT'); } catch {}
  // a MEMÓRIA da visita: com a data/hora exata (AAAA-MM-DD HH:MM), o endereço e o imóvel
  // a IA lembra o cliente na véspera e algumas horas antes, sabe dizer "até amanhã" e
  // reconhece o "tô chegando" no dia. instance_id 0 = visita marcada pelo simulador.
  for (const col of ['inicio TEXT', 'endereco TEXT', 'titulo TEXT', 'lembrete_vespera INTEGER', 'lembrete_horas INTEGER', 'chegou INTEGER', 'posvisita INTEGER'])
    try { raw.exec('ALTER TABLE ia_visitas ADD COLUMN ' + col); } catch {}
  // a pergunta do cliente que chegou com a conversa pausada (ou esperando corretor) fica
  // guardada aqui: sem isso ela morria junto com a pausa e o cliente ficava sem resposta
  try { raw.exec('ALTER TABLE ia_conversas ADD COLUMN pergunta TEXT DEFAULT ""'); } catch {}
  try { raw.exec('ALTER TABLE ia_conversas ADD COLUMN pergunta_nome TEXT DEFAULT ""'); } catch {}
  try { raw.exec('ALTER TABLE ia_conversas ADD COLUMN pergunta_ts INTEGER DEFAULT 0'); } catch {}
  // o imóvel "em discussão" fica guardado por conversa: quando a IA identifica a casa pela
  // foto, a conversa seguinte ("é essa, quero visitar") precisa saber qual é — o cliente
  // nunca vê o código, então não dá para pedir para ele repetir.
  try { raw.exec('ALTER TABLE ia_conversas ADD COLUMN imovel TEXT DEFAULT ""'); } catch {}
  // o "perfil" do cliente FINGIDO do simulador (bairro, valor, cômodos, nome que ele
  // inventou) fica guardado aqui: sem isso, a cada mensagem o modelo inventava tudo de
  // novo olhando só o histórico da conversa, e a conversa ficava genérica e sem rumo —
  // às vezes até trocava de bairro/valor no meio (o dono reclamou em 16/12).
  try { raw.exec('ALTER TABLE ia_conversas ADD COLUMN sim_perfil TEXT DEFAULT ""'); } catch {}
  // a visita que a IA marcou e que o humano ainda não aprovou (modo copiloto).
  // fica guardada aqui até a aprovação — e se for descartada, a agenda é cancelada.
  try { raw.exec("ALTER TABLE ia_sugestoes ADD COLUMN visita TEXT"); } catch {}
  // quem aprovou/editou a sugestão (painel do atendimento de funcionários): fica vazio
  // quando ninguém aprovou ainda, ou quando foi o próprio admin pela aba "Aprovar respostas".
  try { raw.exec("ALTER TABLE ia_sugestoes ADD COLUMN quem TEXT DEFAULT ''"); } catch {}

  /* ---------------- configuração ---------------- */
  const getRaw = k => raw.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
  const setRaw = (k, v) => raw.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
  if (getRaw('ia_nome') === 'Davi') setRaw('ia_nome', 'Estela');   // nome antigo de teste
  // Pausa de 0h fazia a IA continuar falando por cima do atendente humano: mínimo de 1h, padrão 12h.
  if (getRaw('ia_pausa_horas') === '0') setRaw('ia_pausa_horas', '12');
  // Repara as pausas antigas: quando um humano assumia a conversa, a IA ficava muda por 30 dias
  // (ninguém clicava em "Finalizar"). Corta só as pausas absurdas e devolve a IA para essas conversas.
  try {
    const horas = Math.max(1, Number(getRaw('ia_pausa_horas')) || 12);
    raw.prepare("UPDATE ia_conversas SET paused_until=? WHERE paused_until>? AND motivo='em atendimento humano'")
      .run(Date.now() + horas * 3600e3, Date.now() + 7 * 86400e3);
  } catch {}
  try { raw.exec("ALTER TABLE ia_sugestoes ADD COLUMN original TEXT"); } catch {}   // texto que a IA escreveu, quando o atendente editou antes de mandar (ver lib/estudo.js)
});
export const ganchos = { visita: null };                     // o módulo de atendimento se pendura aqui
export const IA_KEYS = ['ia_enabled', 'ia_mode', 'ia_instances', 'ia_ignorar', 'ollama_url', 'ollama_model', 'crm_url', 'crm_key',
  'ia_nome', 'ia_empresa', 'ia_instrucoes', 'ia_pausa_horas', 'ia_debounce', 'ia_max_respostas', 'ia_agendar', 'audio_transcrever', 'whisper_url',
  'ia_provedor', 'ia_api_url', 'ia_api_model', 'ia_prompt_custom', 'ia_so_nuvem', 'ia_sugestoes', 'ia_estudo_on', 'ia_estudo_auto'];
export const cfg = () => ({
  enabled: getS('ia_enabled') === '1', mode: getS('ia_mode') === 'auto' ? 'auto' : 'copiloto',
  // copiloto: a sugestão sai sozinha a cada mensagem do cliente ('automatico') ou só quando um
  // atendente clica em "Gerar sugestão" ('clique', o padrão). Gerar pra TODA conversa ao mesmo
  // tempo pesava demais (no primeiro dia de uso real a IA ficou lenta pra todo mundo).
  sugestaoAuto: getS('ia_sugestoes') === 'automatico',
  estudo: getS('ia_estudo_on') !== '0' ? String(getS('ia_estudo') || '').trim() : '',   // o que ela aprendeu com a equipe (lib/estudo.js)
  instances: getS('ia_instances').split(',').map(s => +s).filter(Boolean),
  ignorar: getS('ia_ignorar').split(/[\s,;]+/).map(s => s.replace(/\D/g, '').slice(-8)).filter(s => s.length === 8),
  ollama: getS('ollama_url').replace(/\/+$/, ''), model: getS('ollama_model') || 'qwen2.5:7b',
  // IA na nuvem (opcional): qualquer serviço compatível com a API da OpenAI (Ollama Cloud, Groq, Gemini, OpenRouter, OpenAI…)
  nuvem: getS('ia_provedor') === 'nuvem' && !!getS('ia_api_url') && !!getS('ia_api_key') && !!getS('ia_api_model'),
  apiUrl: getS('ia_api_url').replace(/\/+$/, ''), apiKey: getS('ia_api_key'), apiModel: getS('ia_api_model'),
  // "Só a nuvem": se a nuvem falhar, NÃO cai para o Ollama — a conversa vai para um humano.
  // Para quando o modelo fraco estraga o atendimento; o custo é a IA ficar calada se a nuvem cair.
  soNuvem: getS('ia_so_nuvem') === '1',
  crm: getS('crm_url').replace(/\/+$/, ''), crmKey: getS('crm_key'), crmToken: getS('crm_token'),
  nome: getS('ia_nome') || 'Estela', agendar: getS('ia_agendar') !== '0', empresa: getS('ia_empresa') || 'a imobiliária', instrucoes: getS('ia_instrucoes'),
  prompt_custom: getS('ia_prompt_custom'),
  site: (getS('site_url') || '').replace(/\/+$/, ''),
  pausaH: Math.max(1, numS('ia_pausa_horas', 12)), debounce: Math.max(2, numS('ia_debounce', 8)), maxResp: numS('ia_max_respostas', 30)
});
export class IaError extends Error {}

/* ---------------- CRM ---------------- */
async function crm(fn, args) {
  const c = cfg(); if (!c.crm || !c.crmKey || !c.crmToken) throw new IaError('CRM não configurado (URL, chave ou token)');
  let r;
  // A internet do escritório às vezes oscila: tenta até 3 vezes antes de dizer que o CRM está fora.
  for (let tentativa = 1; ; tentativa++) {
    try {
      r = await buscaExterna(`${c.crm}/rest/v1/rpc/${fn}`, { method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { apikey: c.crmKey, Authorization: 'Bearer ' + c.crmKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: c.crmToken, ...args }) });
      if (r.status >= 500 && tentativa < 3) { await sleep(2500 * tentativa); continue; }
      break;
    } catch (e) {
      if (tentativa < 3) { await sleep(2500 * tentativa); continue; }
      log('warn', 'ia', `CRM sem resposta (${fn}): ${e.cause?.code || e.message}`);
      throw new IaError('CRM fora do ar: ' + (e.cause?.code || e.message));
    }
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new IaError(/token/i.test(d?.message || '') ? 'Token do CRM recusado' : `CRM respondeu ${r.status}: ${d?.message || ''}`);
  return d;
}
export const crmCall = (fn, args) => crm(fn, args);
export async function testCrm() { const d = await crm('ia_bairros', {}); return { ok: true, bairros: (d || []).length }; }

/* ---------------- Ollama (IA local) ---------------- */
async function ollama(path, body, timeout = 420000) {
  const c = cfg(); let r;
  try { r = await fetch(c.ollama + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(timeout), headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); }
  catch (e) { throw new IaError(`Ollama fora do ar em ${c.ollama} (${e.cause?.code || e.name})`); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new IaError(r.status === 404 && /model/i.test(d.error || '') ? `Modelo "${body?.model || c.model}" não baixado no Ollama` : `Ollama: ${d.error || r.status}`);
  return d;
}

// Download do modelo em modo "stream": o Ollama manda o progresso aos poucos (sem estourar tempo limite)
// e o painel mostra porcentagem e GB.
const pullState = { ativo: false, model: '', status: '', pct: 0, baixado: 0, total: 0, erro: '', fim: 0 };
export const pullProgress = () => ({ ...pullState });
export async function ollamaStatus() {
  const d = await ollama('/api/tags', null, 8000); const models = (d.models || []).map(m => ({ name: m.name, gb: +(m.size / 1e9).toFixed(1) }));
  return { ok: true, models, model: cfg().model, has_model: models.some(m => m.name === cfg().model || m.name === cfg().model + ':latest'), pull: pullProgress(), nuvem: cfg().nuvem };
}
export async function pullModel(name) {
  if (pullState.ativo) return;
  Object.assign(pullState, { ativo: true, model: name, status: 'conectando no Ollama', pct: 0, baixado: 0, total: 0, erro: '', fim: 0 });
  log('info', 'ia', `Baixando o modelo ${name} no Ollama (pode levar vários minutos)…`);
  (async () => {
    let ultimo = 0; const avisar = f => { const t = Date.now(); if (f || t - ultimo > 1000) { ultimo = t; emit({ type: 'ia' }); } };
    try {
      const r = await fetch(cfg().ollama + '/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name, name, stream: true }), signal: AbortSignal.timeout(3 * 3600e3) });
      if (!r.ok || !r.body) throw new IaError(`Ollama respondeu ${r.status}`);
      const dec = new TextDecoder(); let buf = '';
      for await (const pedaco of r.body) {
        buf += dec.decode(pedaco, { stream: true }); let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const linha = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!linha) continue;
          let d; try { d = JSON.parse(linha); } catch { continue; }
          if (d.error) throw new IaError(d.error);
          if (d.status) pullState.status = d.status;
          if (d.total > 0) { pullState.total = d.total; pullState.baixado = d.completed || 0; pullState.pct = Math.min(100, Math.round(pullState.baixado / d.total * 100)); }
          avisar(false);
        }
      }
      Object.assign(pullState, { ativo: false, status: 'pronto', pct: 100, fim: Date.now() });
      log('info', 'ia', `Modelo ${name} pronto`); avisar(true); aquecer();
    } catch (e) {
      Object.assign(pullState, { ativo: false, status: 'erro', erro: e.message, fim: Date.now() });
      log('error', 'ia', `Falha ao baixar ${name}: ${e.message}`); avisar(true);
    }
  })();
}

/* ---------------- IA na nuvem (API compatível com OpenAI) ---------------- */
// Converte as mensagens do formato do Ollama para o formato OpenAI e de volta.
function paraOpenAI(msgs) {
  return msgs.map(m => {
    if (m.role === 'assistant' && m.tool_calls?.length) return { role: 'assistant', content: m.content || null,
      tool_calls: m.tool_calls.map(t => ({ id: t.id, type: 'function', function: { name: t.function.name, arguments: typeof t.function.arguments === 'string' ? t.function.arguments : JSON.stringify(t.function.arguments || {}) } })) };
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id, content: m.content };
    return { role: m.role, content: m.content };
  });
}
// Erro de "a nuvem voltou sem texto". A marcação é uma PROPRIEDADE (não o texto da mensagem):
// antes o retry era decidido por /vazio/i sobre a frase "resposta vazia" — que nunca casou
// (é "vazia", não "vazio"), então a nuvem voltando vazia matava a conversa na hora.
const erroVazio = (msg = 'IA na nuvem voltou resposta vazia') => { const e = new IaError(msg); e.vazio = true; return e; };
// Modelos que "pensam" antes de responder (gpt-oss, o-series, gemini 2.5, qwen3, deepseek-r)
// gastam parte do limite com o raciocínio: limite maior e raciocínio curto, para não
// voltar resposta vazia.
const MODELO_RAZONANTE = /gpt-oss|\bo\d|gemini-2\.5|gemini-3|qwen3|deepseek-r|reason/i;
// Modelos grandes (claude, minimax e afins) também pensam muito antes de responder — e o
// gateway esgota o max_tokens no raciocínio e devolve content VAZIO. Eles pedem orçamento
// maior, mas não recebem reasoning_effort (esse parâmetro é específico de cada família).
const MODELO_GRANDE = /claude|sonnet|opus|haiku|minimax|abab|m2|m1/i;

async function nuvem(c, msgs, tools, maxTokens, opts = {}) {
  // A nuvem às vezes volta sem texto nenhum. Isso é passageiro: uma nova tentativa resolve.
  // Sem o retry, no modo "só a nuvem", uma resposta vazia passava a conversa inteira para
  // um humano — e o dono viu isso como "IA na nuvem indisponível".
  const tolerarVazio = opts.tolerarVazio !== false;
  const tentativas = Math.max(1, opts.tentativas ?? 3);
  // teto de espera: no WhatsApp, 3 minutos sem resposta é pior que uma resposta de reserva.
  const limite = opts.limiteMs ?? 75000;
  const t0 = Date.now();
  let ultimo = null;
  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    try { return await nuvemUmaVez(c, msgs, tools, maxTokens, tentativa, limite - (Date.now() - t0), opts.temperature); }
    catch (e) {
      if (!e.vazio) throw e;                    // só a resposta vazia é passageira
      ultimo = e;
      if (tentativa >= tentativas) break;
      if (Date.now() - t0 >= limite) { log('warn', 'ia', 'A nuvem voltou vazia e já passou do tempo limite — sem nova tentativa'); break; }
      log('warn', 'ia', `A nuvem voltou vazia — tentando de novo (${tentativa}/${tentativas})`);
      await sleep(1200 * tentativa);
    }
  }
  // Esgotou as tentativas: em vez de devolver nada, devolve uma resposta VAZIA que o
  // "pensar" transforma na mensagem de reserva — o cliente nunca fica no vácuo.
  if (tolerarVazio) { log('warn', 'ia', `A nuvem voltou vazia ${tentativas} vezes — a IA responde com a mensagem de reserva`); return { model: c.apiModel, ms: 0, message: { content: '', tool_calls: [] } }; }
  throw ultimo || erroVazio();
}
async function nuvemUmaVez(c, msgs, tools, maxTokens, tentativa = 1, limiteMs = 75000, temperature = 0.4) {
  let r; const t0 = Date.now();
  // Cada nova tentativa pede mais espaço: a causa da resposta vazia é quase sempre o
  // orçamento de tokens acabar dentro do raciocínio do modelo.
  const orcamento = Math.round(maxTokens * (tentativa === 1 ? 1 : tentativa === 2 ? 2 : 4));
  const raciocina = MODELO_RAZONANTE.test(c.apiModel);
  const grande = MODELO_GRANDE.test(c.apiModel);
  const espera = Math.max(15000, Math.min(90000, limiteMs));
  try {
    r = await buscaExterna(c.apiUrl + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(espera),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.apiKey },
      body: JSON.stringify({ model: c.apiModel, messages: paraOpenAI(msgs), tools, temperature,
        ...(raciocina ? { max_tokens: Math.max(4000, orcamento * 4), reasoning_effort: 'low' }
          : grande ? { max_tokens: Math.max(4000, orcamento * 4) }
          : { max_tokens: Math.max(700, orcamento) }) }) });
  } catch (e) { throw new IaError(`IA na nuvem fora do ar (${e.cause?.code || e.name})`); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new IaError(`IA na nuvem respondeu ${r.status}: ${String(d.error?.message || d.message || d.error || '').slice(0, 160)}`);
  // Alguns gateways respondem no formato "completa" antigo (choices[0].text), no formato
  // nativo da Anthropic (content: [{type:'text',text}]) ou no formato "responses"
  // (output_text). Tudo é normalizado para texto.
  const escolha = d.choices?.[0] || {};
  const m = escolha.message || {};
  let calls = (m.tool_calls || []).map(t => { let a = t.function?.arguments; if (typeof a === 'string') { try { a = JSON.parse(a || '{}'); } catch { a = {}; } } return { id: t.id, function: { name: t.function?.name, arguments: a || {} } }; });
  let content = textoDaNuvem(m.content ?? escolha.text ?? d.content ?? d.output_text ?? d.output);
  if (!content && !calls.length) {
    // Resposta vazia. Guarda o motivo (finish_reason) para o log: diz se o orçamento
    // de tokens acabou no raciocínio (length) ou se o gateway não mandou nada (stop).
    const motivo = String(escolha.finish_reason || d.finish_reason || d.stop_reason || 'sem motivo');
    throw erroVazio(`IA na nuvem voltou resposta vazia (${motivo})`);
  }
  // o gateway às vezes devolve a chamada de ferramenta no TEXTO em vez do campo tool_calls.
  // Aqui ela vira uma chamada de verdade: a IA faz o que pretendia (registrar o cliente,
  // buscar imóveis) em vez de despejar o protocolo no WhatsApp.
  if (!calls.length && content) {
    const tc = toolCallDoTexto(content);
    if (tc && tc.nome) {
      calls = [{ id: 'txt_' + Date.now().toString(36), function: { name: tc.nome, arguments: tc.args || {} } }];
      content = '';
      log('warn', 'ia', `O gateway devolveu a chamada de ferramenta como texto — convertida em chamada de verdade (${tc.nome})`);
    } else if (/tool_call|minimax\[>/i.test(content)) {
      // deu para ver que é protocolo, mas não deu para ler a chamada: descarta o lixo
      // (o polir também faz isso) e deixa a IA responder de novo sem a chamada quebrada
      log('warn', 'ia', 'O gateway devolveu protocolo ilegível — descartado');
      content = '';
    }
  }
  if (!content && !calls.length) throw erroVazio();
  return { model: c.apiModel, ms: Date.now() - t0, message: { content, tool_calls: calls } };
}
// Normaliza o texto da nuvem: string, ou lista de blocos (formato Anthropic), ou objeto.
function textoDaNuvem(c) {
  if (!c) return '';
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    // o formato "responses" da OpenAI devolve [{type:'message', content:[{type:'output_text',text}]}]
    const partes = [];
    for (const b of c) {
      if (!b) continue;
      if (typeof b === 'string') { partes.push(b); continue; }
      if (Array.isArray(b.content)) partes.push(textoDaNuvem(b.content));
      else if (b.text) partes.push(String(b.text));
    }
    return partes.join('\n');
  }
  if (typeof c === 'object') return String(c.text || c.content || '');
  return String(c);
}

// Um passo de conversa com o modelo. Usa a nuvem quando configurada; se ela falhar, cai para a IA local.
let avisoNuvem = 0;

/* ---------------- qual motor está respondendo agora ----------------
   A IA tenta a nuvem primeiro e, se ela falhar, cai para o Ollama da máquina. Configuração
   não é o mesmo que "o que está funcionando": o painel precisa mostrar quem respondeu
   DE FATO na última conversa, e avisar quando a nuvem caiu e a resposta saiu do Ollama. */
const motor = {
  ativo: '',            // 'nuvem' | 'local'
  modelo: '',
  quando: 0,           // quando a última resposta saiu
  ms: 0,                // quanto tempo ela levou
  erro: '',             // último erro da nuvem
  erro_quando: 0,
  respostas: { nuvem: 0, local: 0 },
  teste_nuvem: null,    // resultado do último botão "Testar"
  teste_local: null,
};
function registrarMotor(qual, modelo, ms, erro) {
  const mudou = motor.ativo !== qual;
  motor.ativo = qual; motor.modelo = modelo || motor.modelo; motor.ms = ms || 0;
  motor.quando = Date.now();
  if (erro) { motor.erro = erro; motor.erro_quando = Date.now(); }
  else if (qual === 'nuvem') motor.erro = '';   // só a nuvem respondendo bem limpa o erro anterior
  motor.respostas[qual] = (motor.respostas[qual] || 0) + 1;
  if (mudou) emit({ type: 'ia' });     // só avisa o painel quando o motor muda (nuvem <-> local)
}
export function statusMotor() {
  const c = cfg();
  const travado = c.nuvem && c.soNuvem;              // modo "só a nuvem": nunca cai para o local
  return {
    ativo: motor.ativo || null,                       // quem respondeu por último
    modelo: motor.modelo || (c.nuvem ? c.apiModel : c.model),
    quando: motor.quando || null,
    ms: motor.ms,
    em_fallback: motor.ativo === 'local' && c.nuvem,   // a nuvem falhou e a resposta saiu do Ollama
    travado_na_nuvem: travado,                        // só a nuvem está ligado
    erro_nuvem: motor.erro || null,
    erro_quando: motor.erro_quando || null,
    respostas: { ...motor.respostas },
    teste_nuvem: motor.teste_nuvem,
    teste_local: motor.teste_local,
    configurado: c.nuvem ? 'nuvem' : 'local',
    modelo_nuvem: c.apiModel || null,
    modelo_local: c.model,
    nuvem_configurada: c.nuvem,
    endereco_nuvem: c.apiUrl || null,
  };
}

// No máximo N chamadas ao modelo ao mesmo tempo (as outras esperam a vez, na ordem). Sem isso,
// uma leva de mensagens (ou de cliques em "Gerar sugestão") disparava dezenas de chamadas
// juntas, o provedor ficava lento/recusava e TUDO travava junto — inclusive quem só queria uma.
const MODELO_MAX = Math.max(1, +process.env.IA_MAX_SIMULTANEAS || 3);
let modeloAtivas = 0; const modeloFila = [];
async function modeloVez() { if (modeloAtivas < MODELO_MAX) { modeloAtivas++; return; } await new Promise(r => modeloFila.push(r)); }
function modeloLibera() { const prox = modeloFila.shift(); if (prox) prox(); else modeloAtivas--; }
export const filaModelo = () => ({ ativas: modeloAtivas, esperando: modeloFila.length, max: MODELO_MAX });
// chamada simples (sem ferramentas) — usada pelo estudo das conversas da equipe (lib/estudo.js)
export async function perguntarModelo(msgs, maxTokens = 1500) { const d = await modelo(cfg(), msgs, undefined, maxTokens); return limparLixoTool(String(d.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '')).trim(); }
async function modelo(c, msgs, tools, maxTokens = 320, opts = {}) {
  await modeloVez();
  try { return await modeloSemFila(c, msgs, tools, maxTokens, opts); } finally { modeloLibera(); }
}
async function modeloSemFila(c, msgs, tools, maxTokens = 320, opts = {}) {
  if (c.nuvem) {
    try {
      const r = await nuvem(c, msgs, tools, maxTokens, { tolerarVazio: true, tentativas: opts.tentativas ?? 3 });
      const m = r.message || {};
      // A nuvem respondeu vazio (não caiu): o painel precisa mostrar isso, senão parece que
      // a IA está funcionando e o silêncio some da vista.
      const veioVazio = !String(m.content || '').trim() && !(m.tool_calls || []).length;
      registrarMotor('nuvem', c.apiModel, r.ms, veioVazio ? 'A nuvem voltou sem texto (resposta de reserva enviada)' : null);
      return r;
    }
    catch (e) {
      registrarMotor('nuvem', c.apiModel, 0, e.message);
      // "Só a nuvem": NÃO cai para o Ollama. A IA fica calada e a conversa vai para um humano.
      if (c.soNuvem) {
        if (Date.now() - avisoNuvem > 10 * 60e3) { avisoNuvem = Date.now(); log('error', 'ia', `${e.message} — modo "só a nuvem": não vou usar a IA local`); }
        const err = new IaError('IA na nuvem indisponível: ' + e.message);
        err.nuvemTravada = true;
        throw err;
      }
      if (Date.now() - avisoNuvem > 10 * 60e3) { avisoNuvem = Date.now(); log('warn', 'ia', `${e.message} — usando a IA local desta vez`); }
    }
  }
  const t0 = Date.now();
  const d = await ollama('/api/chat', { model: c.model, messages: msgs.map(m => m.role === 'tool' ? { role: 'tool', content: m.content, tool_name: m.tool_name } : m),
    tools, stream: false, keep_alive: '24h', options: { temperature: opts.temperature ?? 0.3, num_ctx: 8192, num_predict: maxTokens } });
  const m = d.message || {};
  registrarMotor('local', c.model, Date.now() - t0, null);
  return { model: c.model, message: { content: m.content || '', tool_calls: (m.tool_calls || []).map((t, i) => ({ id: 'call_' + Date.now().toString(36) + i, function: { name: t.function?.name, arguments: t.function?.arguments || {} } })) } };
}
export async function testarNuvem() {
  const c = cfg(); if (!c.apiUrl || !c.apiKey || !c.apiModel) throw new IaError('Preencha endereço, chave e modelo da IA na nuvem');
  const t0 = Date.now();
  try {
    // o teste é um "botão": se a nuvem responder vazia, isso é FALHA (e a tela precisa dizer),
    // não uma resposta vazia fingindo que deu certo. Por isso tolerarVazio: false.
    const d = await nuvem(c, [{ role: 'user', content: 'Responda só: ok' }], undefined, 64, { tolerarVazio: false, tentativas: 2 });
    const texto = String(d.message.content || '').trim();
    if (!texto) throw erroVazio('IA na nuvem respondeu vazia no teste');
    motor.teste_nuvem = { ok: true, ms: Date.now() - t0, quando: Date.now(), erro: '' };
    return { ok: true, ms: Date.now() - t0, resposta: texto.slice(0, 60) };
  } catch (e) {
    motor.teste_nuvem = { ok: false, ms: Date.now() - t0, quando: Date.now(), erro: e.message };
    throw e;
  }
}
export async function testarLocal() {
  const c = cfg(); const t0 = Date.now();
  try {
    const d = await ollama('/api/chat', { model: c.model, messages: [{ role: 'user', content: 'Responda só: ok' }], stream: false, options: { num_predict: 10 } });
    motor.teste_local = { ok: true, ms: Date.now() - t0, quando: Date.now(), erro: '' };
    return { ok: true, ms: Date.now() - t0, resposta: String(d.message?.content || '').slice(0, 60) };
  } catch (e) {
    motor.teste_local = { ok: false, ms: Date.now() - t0, quando: Date.now(), erro: e.message };
    throw e;
  }
}

/* ---------------- resultado enxuto para a IA ----------------
   O CRM devolve a descrição inteira do anúncio (com emojis, markdown e texto de venda do site).
   Mandar isso cru para a IA deixava tudo lento (milhares de tokens) e ela copiava o anúncio
   inteiro para o cliente — era isso que aparecia como "descrição do site". Aqui a descrição vira
   uma frase limpa e a IA recebe campos prontos para montar a mensagem por conta própria. */
const semEnfeite = s => String(s || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\*+/g, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' · ').replace(/( · )+/g, ' · ').trim();
// roteiro de venda, telefone e link do anúncio: saem antes de o texto chegar ao cliente
const LIXO_ANUNCIO = /(aceita\s+(proposta|negocia|neg[óo]cia)|chave\s+(a\s+)?(negocia|neg[óo]cia|entrada)|valor\s+(de\s+loca[çc][ãa]o|de\s+venda)|visite\s+(a\s+)?(casa|apartamento|sal[ãa]o|local|im[óo]vel)|consulte\s+(o\s+)?pre[çc]o|procure\s+(nosso|o)\s+site|whatsapp\s*:?\s*\(?\d{2}\)?\s*[- ]?\d{4,5}[- ]?\d{4}|site\s*:?\s*\S+|link\s*:?\s*\S+|\(\d{2}\)\s*\d{4,5}[- ]?\d{4}|\b\d{5}[- ]?\d{3,4}\b|https?:\/\/\S+)/gi;
// limpar a descrição: tira roteiro de venda, telefone, link e a cauda de repetição
// O texto do anúncio do site é bom e o dono quer ver ele — então a limpeza só remove
// o que é realmente ruído (telefone, link, "chave negocia") e PRESERVA o resto, sem cortar
// no meio da frase. A descrição vai para o cliente reescrita pelo sistema, não pelo modelo.
function descricaoLimpa(s) {
  let t = String(s || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/<[^>]{1,20}>/g, ' ')            // tags de template (<Value>, <Call>, …)
    .replace(/[!]{2,}/g, '!')
    .replace(LIXO_ANUNCIO, ' ')
    .replace(/\b(call|ligue|contato|fale com|atendimento|telefone|celular|whatsapp|email|e-mail)\b\s*:?/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  t = semEnfeite(t);
  // " · " separa trechos do anúncio: vira espaço para a frase fluir (o "·" no meio da frase é horrível)
  t = t.replace(/\s*·\s*/g, ' ');
  // o valor já aparece separado no cartão do imóvel — tira a linha/echo dele da descrição
  t = t.replace(/\b(valor|pre[çc]o|valor de loca[çc][ãa]o|valor de venda|aluguel|locação)\s*:?\s*R\$\s*[\d.,]+/gi, ' ')
        .replace(/\bR\$\s*[\d.,]+\s*(de)?\s*(loca[çc][ãa]o|venda|m[eê]s)?/gi, ' ');
  // junta e limpa os restos de pontuação que sobraram do roteiro removido
  t = t.replace(/\s*[:;]\s*/g, ' ').replace(/\s{2,}/g, ' ')
       .replace(/\s+([.,;!?])/g, '$1').replace(/([.,;!?])(?=[A-Za-zÀ-ÿ])/g, '$1 ')
       .replace(/\.{2,}/g, '.').replace(/\s{2,}/g, ' ').trim();
  return t.replace(/^[,;:\-–—\s]+/, '').replace(/[,;:\-–—\s]+$/, '').trim();
}
/* A DESCRIÇÃO DO SITE, DO JEITO QUE ELA É (dono, 07/12: "olha a descrição que tem
   disponível e ele usa uma ruim"). A limpeza de cima achata tudo numa linha só, sem
   emojis e cortada no meio — serve para o MODELO ler. Para o CLIENTE vai esta: as linhas,
   os emojis e o negrito do anúncio, inteira. Só sai o que é ruído: telefone, link,
   "chave negocia"/"aceita proposta" e linhas que ficaram vazias. */
function descricaoSite(s) {
  const linhas = String(s || '').replace(/\r/g, '').replace(/<[^>]{1,20}>/g, ' ').split('\n').map(l => {
    const orig = l;
    const t = l.replace(/https?:\/\/\S+/gi, ' ').replace(LIXO_ANUNCIO, ' ')
      .replace(/\b(ligue|fale com|telefone|celular|whatsapp|e-?mail)\b\s*:?/gi, ' ')
      .replace(/[ \t]{2,}/g, ' ').trim();
    // a linha só tinha ruído (sobrou emoji/pontuação solta): sai inteira
    const temTexto = /[0-9A-Za-zÀ-ÿ]/.test(t);
    return temTexto ? t : (orig.trim() === '' ? '' : null);
  }).filter(l => l !== null);
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const reais = n => 'R$ ' + Math.round(Number(n)).toLocaleString('pt-BR');
export const linkImovel = codigo => { const s = cfg().site; return s && codigo ? `${s}/site/imovel/${encodeURIComponent(codigo)}` : ''; };

/* ---------------- cômodo x dormitório ----------------
   No CRM, o campo "quartos" é o número de DORMITÓRIOS. Mas quem anuncia (o site) e
   quem compra fala em CÔMODOS: o anúncio diz "4 CÔMODOS" e o CRM marca 2 dormitórios
   (cômodo = dormitório + 2: sala e cozinha entram na conta). Tratar "quartos" como
   "cômodos" fazia o cliente pedir 3 cômodos e receber "casa 1 quarto" — que ele lia
   como "1 cômodo" (o dono reclamou exatamente disso em 03/12).
   Por isso a contagem que vale para o cliente é a do ANÚNCIO (título/descrição do
   site), e o "quartos" do CRM serve só de filtro grosso (dormitórios). */
const comodosDoAnuncio = i => {
  // o anúncio do site é quem manda: "4 CÔMODOS", "5 COMODOS", "1 CÔMODO"...
  // (o acento pode vir torto no cadastro: "COMÔDOS" — por isso o texto é normalizado)
  const numAnuncio = s => { const m = sa(s).match(/(\d{1,2})\s*comodos?\b/); return m ? +m[1] : null; };
  const doAnuncio = numAnuncio(i?.titulo) ?? numAnuncio(i?.descricao);
  if (doAnuncio) return doAnuncio;
  // o anúncio não diz: estima pela regra do próprio site (casa/apto = dormitórios + 2;
  // kitnet/studio = o cômodo é a própria sala, então é o dormitório)
  const q = Number(i?.quartos || 0);
  if (!q) return null;
  return /kit|studio|flat/i.test(sa(i?.titulo)) ? q : q + 2;
};

/* ---------------- conferir se o imóvel bate com o pedido ----------------
   O dono pediu honestidade: se o cliente pede casa num bairro, num valor ou com N
   cômodos e NÃO existe, a IA tem que falar que não tem e oferecer o que tem — nunca
   apresentar um imóvel que não bate como se batesse. Estes ajudantes conferem o pedido
   contra o imóvel que o CRM devolveu. */
const BAIRRO_PREFIXO = /^(jardim|jd\.?|vila|vl\.?|parque|chacara|recanto|alto|cidade)\s+/;
const bairroNorm = b => sa(String(b || '')).replace(BAIRRO_PREFIXO, '').replace(/\s+/g, ' ').trim();
const mesmoBairro = (i, pedido) => {
  const a = bairroNorm(i?.bairro), b = bairroNorm(pedido);
  if (!a || !b) return true;                       // não dá para conferir: não reprova
  return a === b || a.includes(b) || b.includes(a);
};
// "casa independente" é o cliente dizendo que NÃO quer dividir o imóvel com ninguém —
// o anúncio avisa isso no próprio texto ("ÁGUA E LUZ COMPARTILHADA", "PARA 1 PESSOA",
// "QUARTO INDIVIDUAL"). Sem essa conferência a IA oferecia um quarto compartilhado pra
// quem tinha pedido o oposto (caso real: Pri Rodrigues, 21/12/2026 — "casa independente
// que aceite cachorro" virou sugestão de kitnet com água/luz compartilhada pra 1 pessoa).
const compartilhado = i => /compartilhad|divid(e|ido)[^.]*(agua|luz)|quarto individual|somente para 1 pessoa|para 1 pessoa\b|republica\b/.test(sa(String(i?.descricao || '')));
// o valor do imóvel em número (o CRM traz valor_aluguel / valor_venda)
const valorNumero = (i, finalidade) => {
  const v = finalidade === 'venda' ? (i?.valor_venda ?? i?.valor) : (i?.valor_aluguel ?? i?.valor);
  const n = Number(String(v ?? '').replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/* ---------------- o dia que o cliente falou ----------------
   "amanhã", "sábado", "dia 5" → data AAAA-MM-DD. É o que permite offers os horários
   DELE (o dia que ele escolheu) em vez de despejar a semana inteira. */
function diaDaFala(txt) {
  const t = sa(txt);
  if (!t) return null;
  const tz = getS('timezone') || 'America/Sao_Paulo';
  const hoje = new Date();
  const iso = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const soma = n => { const d = new Date(hoje); d.setDate(d.getDate() + n); return d; };
  if (/\bdepois de amanha\b/.test(t)) return { data: iso(soma(2)) };
  if (/\bamanh[ãa]\b/.test(t)) return { data: iso(soma(1)) };
  if (/\bhoje\b/.test(t)) return { data: iso(soma(0)) };
  // dia da semana: "sábado", "sab", "terça"... ("que vem" = o da próxima semana)
  const dias = /\b(dom|domingo|seg|segunda|ter|terca|quarta|qua|qui|quinta|sex|sexta|sab|sabado)\b/.exec(t);
  if (dias) {
    const alvo = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    const alvoLongo = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const achado = alvoLongo.findIndex(d => t.includes(d));
    const idx = achado >= 0 ? achado : alvo.findIndex(d => d === dias[1]);
    for (let k = 0; k < 7; k++) {
      const d = soma(k);
      if (d.getDay() === idx) {
        const semana = /que vem|proxima semana|da semana que vem/.test(t) ? 7 : 0;
        return { data: iso(soma(k + semana)) };
      }
    }
  }
  // "dia 5" / "dia 05"
  const dm = /\bdia\s+(\d{1,2})\b/.exec(t);
  if (dm) {
    const n = +dm[1];
    if (n >= 1 && n <= 31) {
      let d = new Date(hoje.getFullYear(), hoje.getMonth(), n);
      if (d.getTime() < hoje.getTime() - 86400e3) d = new Date(hoje.getFullYear(), hoje.getMonth() + 1, n);
      return { data: iso(d) };
    }
  }
  return null;
}

/* ---------------- as opções de horário para o cliente ----------------
   O dono perguntou: "pergunta o dia e passa os horários do dia, ou fala os dias
   disponíveis e os horários?". A resposta que funciona melhor no WhatsApp é as DUAS:
   a IA mostra o dia E os horários livres DELE, no mesmo bilhete — o cliente responde
   "sábado às 10h" e a visita fica marcada. Se ele responder só o dia, a IA passa os
   horários daquele dia. */
function opcoesAgenda(horarios, maxDias = 3, maxPorDia = 2) {
  const porDia = new Map();
  for (const x of (horarios || [])) {
    if (!x?.data || !x?.h) continue;
    if (!porDia.has(x.data)) porDia.set(x.data, []);
    porDia.get(x.data).push(x.h);
  }
  const linhas = [];
  for (const [data, hs] of porDia) {
    if (linhas.length >= maxDias) break;
    const [y, mo, dd] = data.split('-');
    const dia = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(+y, +mo - 1, +dd))).replace('.', '');
    const horas = [...new Set(hs)].sort().slice(0, maxPorDia);
    if (!horas.length) continue;
    linhas.push(`• ${dia} ${dd}/${mo} — ${horas.join(' e ')}`);
  }
  return linhas;
}

/* ---------------- o que o cliente falou: cômodos ou dormitórios ----------------
   "N cômodos" é a unidade do SITE: o anúncio diz "4 CÔMODOS" e o CRM marca 2
   dormitórios (cômodo = dormitório + sala + cozinha). "N quartos" é a unidade do CRM.
   Vale a ÚLTIMA menção — e se o cliente usar as duas, vale a que apareceu depois.

   E tem a RESPOSTA SOLTA: quando a IA pergunta "quantos cômodos você precisa?", o
   cliente responde só "3". Sem reconhecer isso, o tamanho some do perfil e a busca
   devolve o imóvel errado (foi o que o dono viu em 03/12: pediu 3 e veio 1). */
const NUMEROS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 };
function falaDeComodos(texto, extra = {}) {
  const t = sa(texto);
  const val = m => { const s = m[1]; return /^\d+$/.test(s) ? +s : (NUMEROS[s] ?? null); };
  // a ÚLTIMA menção que tem número de verdade (aceita "3 cômodos" e "três cômodos")
  const achado = re => { for (const m of [...t.matchAll(re)].reverse()) { const v = val(m); if (v) return { n: v, pos: m.index }; } return null; };
  const c = achado(/(\d+|[a-z]+)\s*comodos?\b/g);
  const q = achado(/(\d+|[a-z]+)\s*(quartos?|dormit)/g);
  if (!c && !q) {
    // RESPOSTA SOLTA: a IA perguntou o tamanho e o cliente respondeu só o número ("3")
    if (extra.perguntouComodos || extra.perguntouDormitorios) {
      const so = sa(extra.ultimo || '').trim();
      const num = so.match(/^(\d{1,2})$/) || so.match(/^([a-z]+)$/);
      const n = num ? (num[2] ? NUMEROS[num[2]] : +num[1]) : null;
      if (n >= 1 && n <= 9) {
        // a pergunta define a unidade: "quantos cômodos" -> cômodos; "quantos quartos/
        // dormitórios" -> dormitórios. Na dúvida, cômodos (é como o cliente fala).
        if (extra.perguntouDormitorios && !extra.perguntouComodos) return { comodos: null, dormitorios: n };
        return { comodos: n, dormitorios: null };
      }
    }
    return { comodos: null, dormitorios: null };
  }
  const emComodos = c && (!q || c.pos >= q.pos);
  return { comodos: emComodos ? c.n : null, dormitorios: emComodos ? null : q.n };
}
function enxuto(i, detalhe = false, opts = {}) {
  if (!i || typeof i !== 'object') return i;
  const venda = i.finalidade === 'venda';
  const v = venda ? i.valor_venda : i.valor_aluguel;
  const tit = semEnfeite(i.titulo).toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
  const cat = i.uso === 'comercial' ? (/sal[aã]o/.test(tit) ? 'salão comercial' : /sala/.test(tit) ? 'sala comercial' : /galp/.test(tit) ? 'galpão' : 'ponto comercial')
    : /terreno/.test(tit) ? 'terreno' : /apart|apto/.test(tit) ? 'apartamento' : /kit/.test(tit) ? 'kitnet' : /sobrado/.test(tit) ? 'sobrado' : 'casa';
  // o que o cliente vê é o CÔMODO do anúncio ("4 CÔMODOS"), nunca o dormitório do CRM
  const comodos = comodosDoAnuncio(i);
  const nCom = comodos ? ` ${comodos} cômodo${comodos > 1 ? 's' : ''}` : '';
  const tipo = i.uso === 'comercial' || cat === 'terreno' ? cat : `${cat}${nCom}${i.vagas ? ` com ${i.vagas > 1 ? i.vagas + ' vagas' : 'vaga'}` : ''}`;
  // quando o cliente falou em DORMITÓRIOS ("3 quartos"), a etiqueta mostra os dois
  // números: o do anúncio (cômodos) e o que ele pediu (dormitórios)
  const tipoFinal = opts.comDormitorios && i.quartos
    ? `${tipo} (${i.quartos} dormitório${i.quartos > 1 ? 's' : ''})` : tipo;
  const o = { codigo: i.codigo, finalidade: i.finalidade, tipo: tipoFinal, anuncio: tit, bairro: i.bairro, rua: i.rua,
    comodos, dormitorios: i.quartos, banheiros: i.banheiros, vagas: i.vagas, aceita_pet: !!i.aceita_pets, mobiliado: !!i.mobiliado,
    valor: v ? (venda ? reais(v) + ' (venda)' : reais(v) + '/mês') : 'consultar',
    condominio: i.valor_condominio ? reais(i.valor_condominio) : undefined, iptu: i.valor_iptu ? reais(i.valor_iptu) : undefined,
    fotos: i.qtd_fotos ?? (i.fotos || []).length, link: linkImovel(i.codigo) };
  const desc = descricaoLimpa(i.descricao);
  // descrição do imóvel: é ela que vai para o cliente ("cômodos, o que tem e o que não tem").
  // O dono pediu para usar a descrição do site — ela é boa. Por isso o limite é generoso
  // e o texto NÃO é cortado no meio (só no fim, se for enorme demais).
  o.descricao = desc.slice(0, 900);
  o.resumo = desc.slice(0, 500);
  // a descrição do anúncio formatada (linhas + emojis), que é a que vai para o cliente
  o.descricao_site = descricaoSite(i.descricao).slice(0, 2500);
  // a IA escreve a frase do imóvel a partir destes campos — nunca copiando o anúncio cru
  o.caracteristicas = [comodos ? `${comodos} cômodo${comodos > 1 ? 's' : ''}` : null,
    i.banheiros ? `${i.banheiros} banheiro${i.banheiros > 1 ? 's' : ''}` : null,
    i.vagas ? `${i.vagas} vaga${i.vagas > 1 ? 's' : ''}` : null,
    i.aceita_pets ? 'aceita pet' : null, i.mobiliado ? 'mobiliado' : null,
    i.area_m2 ? `${i.area_m2} m²` : null].filter(Boolean).join(', ') || undefined;
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || o[k] === '') delete o[k];
  return o;
}

/* ---------------- ferramentas que a IA pode usar ---------------- */
const fin = v => (/venda|compra/i.test(v || '') ? 'venda' : /alug|loca/i.test(v || '') ? 'aluguel' : null);
const uso = v => (/comerc|loja|sal[aã]o|galp|sala/i.test(v || '') ? 'comercial' : /resid|casa|apto|apart|kit/i.test(v || '') ? 'residencial' : null);
const num = v => { if (v === undefined || v === null || v === '') return null; const n = Number(String(v).replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };

/* ---------------- como o imóvel é apresentado ao cliente ----------------
   O dono pediu: a IA fala "achei uma casa no seu estilo" (ou "achei um parecido",
   quando não bate exatamente) e mostra a descrição do anúncio do site,
   SEM o código do imóvel. O código é interno (serve para as ferramentas acharem o
   imóvel certo quando o cliente pede a foto) e nunca aparece na mensagem.

   O dono pediu APENAS UM imóvel por mensagem — manda um, pergunta se quer ver as
   fotos, e só depois mostra outro se o cliente pedir.

   Esta função monta a lista — assim não depende de o modelo lembrar de tirar o código. */
function apresentacaoImoveis(imoveis, max = 1, opts = {}) {
  const lista = (imoveis || []).filter(Boolean).slice(0, max);
  if (!lista.length) return '';
  const linhas = lista.map((i, k) => {
    // a descrição do anúncio do site, formatada e inteira (é a que o dono quer que vá)
    const site = blocoSite(i);
    if (site) return lista.length > 1 ? `${k + 1}. ${site}` : site;
    const desc = (i.descricao || i.resumo || '').trim();
    const base = `${i.tipo || 'imóvel'}${i.bairro ? ` no ${i.bairro}` : ''} — ${i.valor || 'consultar valor'}`;
    // a descrição do imóvel entra como está (já limpa de "aceita proposta", telefone, etc.)
    // — é a do anúncio do site, que o dono achou boa. Corta só no fim (por frase), se for enorme.
    let d = desc;
    if (d.length > 420) {
      const corte = d.slice(0, 420);
      const fim = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('! '), corte.lastIndexOf('? '));
      d = (fim > 120 ? corte.slice(0, fim + 1) : corte).trim() + '…';
    }
    let texto = d ? `${base}. ${d}` : base;
    // o link do site entra junto: é o anúncio com todas as fotos e detalhes. Sem ele o
    // cliente não tem como pedir as fotos depois (o código é interno e não aparece).
    const link = i.link || linkImovel(i.codigo);
    if (link) texto += `\n${link}`;
    return lista.length > 1 ? `${k + 1}. ${texto}` : texto;
  });
  // "no estilo" quando bate tudo; "parecido" quando o CRM devolveu algo de outro bairro
  // ou acima do valor (a resposta honesta que o dono pediu)
  const parecido = opts.parecido === true;
  // quando falta algo (bairro/valor/tamanho), o sistema já traz a frase pronta:
  // "Não tenho imóvel até R$ 1.500, mas tenho estas opções"
  const abertura = opts.abertura || (parecido
    ? 'Achei um imóvel parecido com o que você procura 😊'
    : 'Achei um imóvel bem no seu estilo 😊');
  // com a descrição do site (várias linhas) fica uma linha em branco antes, como no anúncio
  return `${abertura}\n${lista.some(i => blocoSite(i)) ? '\n' : ''}${linhas.join('\n\n')}`;
}
/* O imóvel com a descrição do SITE: o anúncio do jeito que está lá + o link.
   Se a descrição não fala o valor, ele entra numa linha própria. */
function blocoSite(i) {
  const d = String(i?.descricao_site || '').trim();
  if (d.length < 40) return '';
  const valor = /R\$\s*\d/.test(d) ? '' : `\n\n💰 ${i.valor || 'Consultar valor'}`;
  const link = i.link || linkImovel(i.codigo);
  return `${d}${valor}${link ? `\n\n🔗 Fotos e detalhes: ${link}` : ''}`;
}

const TOOLS_ALL = [
  { type: 'function', function: { name: 'buscar_imoveis', description: 'Procura imóveis DISPONÍVEIS no sistema da imobiliária. Use sempre que o cliente quiser ver opções. Todos os filtros são opcionais. IMPORTANTE: o sistema confere o pedido do cliente (bairro, valor, cômodos, vagas, pet) e devolve no campo "aviso" o que NÃO existe — respeite o aviso e diga com sinceridade.',
    parameters: { type: 'object', properties: {
      finalidade: { type: 'string', enum: ['aluguel', 'venda'], description: 'aluguel ou venda' },
      uso: { type: 'string', enum: ['residencial', 'comercial'], description: 'residencial (casa, apartamento, kitnet) ou comercial (salão, loja, sala, galpão)' },
      bairro: { type: 'string', description: 'bairro ou região que o cliente pediu' },
      preco_max: { type: 'number', description: 'valor máximo em reais (aluguel mensal ou preço de venda)' },
      quartos_min: { type: 'number', description: 'mínimo de dormitórios (o tamanho que o cliente pede é em CÔMODOS; o sistema ajusta sozinho pelo que ele falou)' },
      vagas_min: { type: 'number', description: 'mínimo de vagas de garagem' },
      aceita_pets: { type: 'boolean', description: 'true se o cliente tem animal de estimação' } } } } },
  { type: 'function', function: { name: 'detalhe_imovel', description: 'Traz a ficha completa de um imóvel pelo código (descrição completa, valores, fotos).',
    parameters: { type: 'object', properties: { codigo: { type: 'string', description: 'código do imóvel, ex.: 012' } }, required: ['codigo'] } } },
  { type: 'function', function: { name: 'enviar_fotos', description: 'ENVIA de verdade as fotos do imóvel para o WhatsApp do cliente (até 4). Sempre que ele pedir foto, imagem, link ou \"quero ver\", chame esta ferramenta. A legenda já leva o link do imóvel no site — na sua mensagem, avise que mandou as fotos e inclua o link (campo "link").',
    parameters: { type: 'object', properties: { codigo: { type: 'string' } }, required: ['codigo'] } } },
  { type: 'function', function: { name: 'listar_bairros', description: 'Consulta INTERNA dos bairros com imóveis. Use só para conferir um bairro que o cliente citou, ou para escolher no máximo 3 alternativas quando a busca não achou nada. Nunca mostre a lista ao cliente.',
    parameters: { type: 'object', properties: { finalidade: { type: 'string', enum: ['aluguel', 'venda'] }, uso: { type: 'string', enum: ['residencial', 'comercial'] } } } } },
  { type: 'function', function: { name: 'registrar_interessado', description: 'Salva o cliente no CRM com o que ele procura. Use assim que souber o nome e o que ele quer (não precisa pedir o telefone, já temos).',
    parameters: { type: 'object', properties: { nome: { type: 'string' }, interesse: { type: 'string', description: 'resumo curto do que procura' }, bairro: { type: 'string' },
      preco_max: { type: 'number' }, finalidade: { type: 'string', enum: ['aluguel', 'venda'] }, uso: { type: 'string', enum: ['residencial', 'comercial'] },
      codigo_imovel: { type: 'string', description: 'código do imóvel de interesse, se houver' } }, required: ['interesse'] } } },
  { type: 'function', function: { name: 'ver_horarios', description: 'Mostra os horários LIVRES para visita na agenda dos corretores. Use antes de sugerir qualquer horário. Nunca invente horário.',
    parameters: { type: 'object', properties: { data: { type: 'string', description: 'primeiro dia a consultar, AAAA-MM-DD (use o calendário do prompt). Vazio = a partir de hoje' },
      periodo: { type: 'string', enum: ['manha', 'tarde'], description: 'se o cliente pediu manhã ou tarde' }, dias: { type: 'number', description: 'quantos dias consultar (1 a 7, padrão 3)' } } } } },
  { type: 'function', function: { name: 'marcar_visita', description: 'Marca a visita na agenda. Só use DEPOIS que o cliente escolheu um horário que veio de ver_horarios e confirmou o imóvel. Precisa do nome do cliente. NUNCA marque antes de o cliente escolher o dia e a hora (se ele só disse "quero visitar", mostre os horários e espere).',
    parameters: { type: 'object', properties: { codigo: { type: 'string', description: 'código do imóvel' }, data_hora: { type: 'string', description: 'AAAA-MM-DD HH:MM exatamente como veio de ver_horarios' },
      nome: { type: 'string', description: 'nome do cliente' } }, required: ['codigo', 'data_hora', 'nome'] } } },
  { type: 'function', function: { name: 'minhas_visitas', description: 'Lista as visitas já marcadas deste cliente (para confirmar, lembrar ou remarcar).', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'cancelar_visita', description: 'Cancela uma visita deste cliente. Para remarcar: cancele e marque outra. Use o visita_id que veio de minhas_visitas ou marcar_visita.',
    parameters: { type: 'object', properties: { visita_id: { type: 'string' } }, required: ['visita_id'] } } },
  { type: 'function', function: { name: 'chamar_corretor', description: 'Passa a conversa para um corretor humano. Use quando o cliente quiser negociar valor, fazer proposta, enviar documentos, fechar a locação, pagar, reclamar, pedir para falar com uma pessoa, quando não houver horário que sirva para a visita, ou quando você não souber responder.',
    parameters: { type: 'object', properties: { motivo: { type: 'string', description: 'por que precisa do corretor (ex.: quer visitar o imóvel 012 sábado de manhã)' } }, required: ['motivo'] } } }
];

async function runTool(name, a, ctx) {
  a = a || {};
  if (name === 'buscar_imoveis') {
    // Corrige o que o modelo pequeno costuma errar, usando o que o cliente escreveu de fato:
    const falas = sa(ctx.falas || ctx.ultimo || '');
    /* TAMANHO PEDIDO — duas unidades diferentes:
       "N cômodos" é a unidade do SITE (o anúncio diz "4 CÔMODOS" = 2 dormitórios + sala
       + cozinha). "N quartos" é DORMITÓRIO, que é o que o CRM filtra. */
    const pedido = falaDeComodos(ctx.falas || ctx.ultimo || '', { ultimo: ctx.ultimo, perguntouComodos: ctx.perguntouComodos, perguntouDormitorios: ctx.perguntouDormitorios });
    let minComodos = null, minDorm = null;
    if (pedido.comodos != null) {
      minComodos = pedido.comodos;
      // piso do CRM (que filtra por DORMITÓRIOS): o mais permissivo que ainda pega todo
      // imóvel válido (casa/apto = cômodo - 2; kitnet = cômodo). O filtro de verdade é
      // feito no ANÚNCIO, depois da busca — ver abaixo.
      a.quartos_min = Math.max(1, pedido.comodos - 2);
    } else if (pedido.dormitorios != null) {
      minDorm = pedido.dormitorios;
      a.quartos_min = pedido.dormitorios;
    } else delete a.quartos_min;                                 // tamanho que o cliente não pediu
    if (a.bairro) { const b = sa(a.bairro).replace(/^(jardim|jd\.?|vila|vl\.?|parque|chacara|recanto)\s+/, '').trim();
      if (b.length < 3 || !falas.includes(b.slice(0, Math.max(4, Math.min(b.length, 7))))) delete a.bairro; }   // bairro inventado
    if (num(a.preco_max) && !/\d/.test(falas)) delete a.preco_max;                  // valor inventado
    // o VALOR é o filtro que mais aperta o resultado: vale o número que o CLIENTE falou,
    // não o que o modelo chutou na chamada da ferramenta
    const doCliente = await extrairFiltros(ctx.falas || ctx.ultimo || '', { ultimo: ctx.ultimo, perguntouComodos: ctx.perguntouComodos, perguntouDormitorios: ctx.perguntouDormitorios }).catch(() => ({}));
    if (num(doCliente.preco_max)) a.preco_max = doCliente.preco_max;      // o valor falado pelo cliente manda
    // o BAIRRO também é do cliente: se o modelo esqueceu ou inventou, quem manda é ele
    if (doCliente.bairro) {
      const mb = bairroNorm(a.bairro), cb = bairroNorm(doCliente.bairro);
      if (!mb || (mb !== cb && !mb.includes(cb) && !cb.includes(mb))) a.bairro = doCliente.bairro;
    }
    if (num(doCliente.vagas_min) && !num(a.vagas_min)) a.vagas_min = doCliente.vagas_min;
    if (doCliente.aceita_pets && !a.aceita_pets) a.aceita_pets = true;
    // (o tamanho NÃO vem do modelo: `pedido` acima já sabe o que o cliente falou)
    if (a.aceita_pets && !/cachorro|gato|pet|animal|cao|cães|caes/.test(falas)) delete a.aceita_pets;
    if (num(a.vagas_min) && !/vaga|garagem|carro|moto/.test(falas)) delete a.vagas_min;
    const querAlugar = /alug|locar|locacao|aluguel/.test(falas), querComprar = /compr|venda|vender|a vista|financ/.test(falas);
    if (querAlugar && !querComprar) a.finalidade = 'aluguel'; else if (querComprar && !querAlugar) a.finalidade = 'venda';
    // não disse agora, mas disse ANTES na conversa (ou escolheu no menu): vale o que ele disse
    else if (!querAlugar && !querComprar && ctx.intencao?.finalidade) { a.finalidade = ctx.intencao.finalidade; if (ctx.intencao.comercial && !a.uso) a.uso = 'comercial'; }
    else if (!querAlugar && !querComprar && !num(a.preco_max)) delete a.finalidade;   // cliente não disse: mostra os dois
    const pm = num(a.preco_max);
    if (pm && pm < 20000 && fin(a.finalidade) === 'venda') a.finalidade = 'aluguel';
    if (pm && pm > 60000 && fin(a.finalidade) === 'aluguel') a.finalidade = 'venda';
    if (a.bairro !== undefined && !String(a.bairro).trim()) delete a.bairro;
    if (!a.uso && /\b(casa|apto|apartamento|kit|kitnet|sobrado|quarto|c[oô]modo|morar)/i.test(ctx.ultimo || '')) a.uso = 'residencial';
    if (num(a.vagas_min) === null) delete a.vagas_min;
    const d = await crm('ia_buscar_imoveis', { p_finalidade: fin(a.finalidade), p_uso: uso(a.uso), p_bairro: a.bairro || null, p_preco_max: num(a.preco_max),
      p_quartos_min: num(a.quartos_min) && Math.round(num(a.quartos_min)), p_vagas_min: num(a.vagas_min) && Math.round(num(a.vagas_min)), p_aceita_pets: a.aceita_pets === true ? true : null,
      // quando há filtro de tamanho, pede mais candidatos: o CRM devolve por ordem de
      // preço/relevância e o imóvel que bate exatamente com os N cômodos pode estar
      // mais para baixo da lista
      p_limite: (minComodos != null || minDorm != null) ? 10 : 5 });
    let aviso = '';
    const faltas = [];             // o que NÃO existe para este cliente (a IA tem que falar)
    let aberturaHonesta = '';     // a frase honesta, montada pelo SISTEMA
    if (Array.isArray(d.imoveis)) {
      /* ---------- O PEDIDO DO CLIENTE É A RÉGUA ----------
         O dono pediu honestidade: se não existe imóvel com o bairro/valor/tamanho que a
         pessoa pediu, a IA tem que FALAR que não tem e oferecer o que tem — nunca
         apresentar um imóvel que não bate como se batesse ("deixando errar na cara dura").
         Cada filtro é conferido no ANÚNCIO (é o que o site mostra: "4 CÔMODOS"), porque
         o CRM guarda o DORMITÓRIO. */
      const querBairro = doCliente.bairro || null;
      const querValor = num(doCliente.preco_max);
      const querVagas = num(doCliente.vagas_min);
      const querPet = doCliente.aceita_pets === true;
      const querFin = fin(a.finalidade);
      const querUso = uso(a.uso);
      const querIndependente = /\bindependente\b/.test(falas);
      const falhas = i => {
        const f = [];
        if (querBairro && !mesmoBairro(i, querBairro)) f.push('bairro');
        const v = valorNumero(i, querFin);
        if (querValor && v != null && v > querValor) f.push('valor');
        if (minComodos != null) { const c = comodosDoAnuncio(i); if (c != null && c < minComodos) f.push('tamanho'); }
        else if (minDorm != null) { const q = Number(i.quartos || 0); if (q && q < minDorm) f.push('tamanho'); }
        if (querVagas && Number(i.vagas || 0) < querVagas) f.push('vagas');
        if (querPet && !i.aceita_pets) f.push('pet');
        if (querFin && i.finalidade && i.finalidade !== querFin) f.push('finalidade');
        if (querUso && i.uso && i.uso !== querUso) f.push('uso');
        if (querIndependente && compartilhado(i)) f.push('independente');
        return f;
      };
      // quão perto do pedido o imóvel está (para escolher a melhor alternativa)
      const perto = i => {
        let p = 0;
        const c = comodosDoAnuncio(i);
        if (minComodos != null && c != null) p += Math.abs(c - minComodos) * 10;
        else if (minDorm != null) p += Math.abs(Number(i.quartos || 0) - minDorm) * 10;
        const v = valorNumero(i, querFin);
        if (querValor && v != null) p += Math.max(0, v - querValor) / 100;
        return p;
      };
      let itens = d.imoveis;
      let exatos = itens.filter(i => !falhas(i).length);
      /* Buscas alternativas — é o que permite responder "não tenho casa nesse valor, mas
         tenho esta" em vez de só "não achei nada":
         2ª) sem o limite de valor/tamanho, mas no mesmo bairro;
         3ª) sem o bairro também — quando nem no bairro pedido existe algo. */
      const largo = async (semBairro) => {
        try {
          const alt = await crm('ia_buscar_imoveis', { p_finalidade: querFin, p_uso: querUso, p_bairro: semBairro ? null : (a.bairro || null),
            p_preco_max: null, p_quartos_min: null, p_vagas_min: num(a.vagas_min) && Math.round(num(a.vagas_min)),
            p_aceita_pets: a.aceita_pets === true ? true : null, p_limite: 10 });
          if (Array.isArray(alt?.imoveis) && alt.imoveis.length) {
            itens = [...itens, ...alt.imoveis].filter((v, k, arr) => !v.codigo || arr.findIndex(x => x.codigo === v.codigo) === k);
            return true;
          }
        } catch (e) { log('warn', 'ia', `Busca alternativa falhou: ${e.message}`); }
        return false;
      };
      if (!exatos.length && (querValor || minComodos != null || minDorm != null)) await largo(false);
      exatos = itens.filter(i => !falhas(i).length);
      if (!exatos.length && !itens.length && querBairro) await largo(true);
      exatos = itens.filter(i => !falhas(i).length);
      if (exatos.length) {
        d.imoveis = exatos;
        // primeiro o que bate exatamente com o pedido; entre os outros, o menor acima
        d.imoveis.sort((x, y) => (comodosDoAnuncio(x) ?? 999) - (comodosDoAnuncio(y) ?? 999));
      } else if (itens.length) {
        // NENHUM imóvel bate: mostra o mais próximo e DIZ o que não bate (honestidade)
        const ranked = itens.map(i => ({ i, f: falhas(i), p: perto(i) })).sort((x, y) => (x.f.length - y.f.length) || (x.p - y.p));
        const menosFalhas = ranked[0].f.length;
        d.imoveis = ranked.filter(x => x.f.length === menosFalhas).map(x => x.i);
        for (const f of ranked[0].f) faltas.push(f);
        const partes = [];
        // a frase honesta é sobre o PEDIDO INTEIRO (é a combinação que não existe):
        // "Não tenho imóvel com 2 cômodos até R$ 900 no Jardim Varginha no momento"
        if (minComodos != null) partes.push(`com ${minComodos} cômodos`);
        else if (minDorm != null) partes.push(`com ${minDorm} dormitórios`);
        if (querValor) partes.push(`até ${reais(querValor)}`);
        if (querBairro) partes.push(`no ${querBairro}`);
        const extras = [];
        if (faltas.includes('vagas')) extras.push(`com ${querVagas} vaga${querVagas > 1 ? 's' : ''}`);
        if (faltas.includes('pet')) extras.push('que aceite pet');
        if (faltas.includes('independente')) extras.push('que seja independente (sem dividir água/luz com ninguém)');
        if (faltas.includes('finalidade')) extras.push(querFin === 'venda' ? 'para vender' : 'para alugar');
        if (faltas.includes('uso')) extras.push(querUso === 'comercial' ? 'comercial' : 'residencial');
        const frase = partes.join(' ') + (extras.length ? ' e ' + extras.join(' e ') : '');
        aberturaHonesta = frase
          ? `Não tenho imóvel ${frase} no momento, mas tenho estas opções 😊`
          : 'Achei um imóvel bem no seu estilo 😊';
        aviso = `ATENÇÃO: nenhum imóvel disponível atende a TODOS os filtros do cliente (faltou: ${faltas.join(', ')}). `
          + 'Diga com SINCERIDADE o que não existe e apresente as opções como aproximação — nunca como se batesse. '
          + `A frase de abertura já vai pronta: "${aberturaHonesta}"`;
      } else {
        d.imoveis = [];
        const partes = [];
        if (minComodos != null) partes.push(`com ${minComodos} cômodos`);
        else if (minDorm != null) partes.push(`com ${minDorm} dormitórios`);
        if (querValor) partes.push(`até ${reais(querValor)}`);
        if (querBairro) partes.push(`no ${querBairro}`);
        const extras = [];
        if (querVagas) extras.push(`com ${querVagas} vaga${querVagas > 1 ? 's' : ''}`);
        if (querPet) extras.push('que aceite pet');
        if (querIndependente) extras.push('que seja independente (sem dividir água/luz)');
        const frase = partes.join(' ') + (extras.length ? ' e ' + extras.join(' e ') : '');
        aberturaHonesta = frase ? `Não tenho imóvel ${frase} no momento` : 'Não tenho imóvel com esses filtros no momento';
        aviso = `Nenhum imóvel disponível com esses filtros (${partes.join(' e ') || 'sem filtros'}). Diga isso com sinceridade e ofereça cadastrar o cliente para avisar quando surgir (registrar_interessado) ou afrouxar algum filtro.`;
      }
      // o tamanho é a unidade do anúncio; quando o cliente falou em dormitórios, a
      // etiqueta mostra os dois números (ex.: "casa 4 cômodos (2 dormitórios)")
      d.imoveis = d.imoveis.map(i => enxuto(i, false, { comDormitorios: minDorm != null && minComodos == null }));
      d.total_encontrado = d.imoveis.length;
    }
    if (!aviso && a.bairro && d.bairro_pedido_tem_imovel === false) aviso = `Não há imóvel disponível no bairro "${a.bairro}" com esses filtros. Diga isso ao cliente com sinceridade.`;
    if (!aviso && !d.total_encontrado) aviso = 'Nenhum imóvel encontrado com esses filtros. Diga isso com sinceridade e ofereça cadastrar o cliente para avisar quando surgir algo, ou afrouxar algum filtro.';
    if (aviso) d.aviso = aviso;
    d.faltas = faltas;                       // o que não existe (para o painel e a frase)
    d.abertura = aberturaHonesta;           // a frase honesta, pronta para o cliente
    // o imóvel é "parecido" (e não "no estilo") quando não bate tudo o que o cliente pediu
    d.parecido = faltas.length > 0;
    d.como_mostrar = 'NÃO escreva os imóveis você mesmo: o sistema já monta a lista certaininha para o cliente (sem código). '
      + 'Sua parte é: chamar buscar_imoveis, e depois escrever a sua frase de abertura e a pergunta final. '
      + 'Exemplo do que você escreve: "Achei um imóvel bem no seu estilo 😊 Quer ver as fotos?" '
      + 'Se o campo "aviso" vier preenchido, ele diz o que NÃO existe com os filtros do cliente: obedeça e diga com sinceridade.';
    return d;
  }
  if (name === 'detalhe_imovel') {
    const cod = String(a.codigo || '').trim();
    const d = await crm('ia_detalhe_imovel', { p_codigo: cod });
    if (d?.imovel) {
      d.imovel = enxuto(d.imovel, true);
      // o imóvel vira o da conversa: as próximas perguntas ("quantos cômodos essa casa
      // tem?") são conferidas contra ESTE imóvel, não contra outro qualquer
      ctx.imovelContexto = String(d.imovel.codigo || cod);
      if (ctx.vistos) ctx.vistos.push(ctx.imovelContexto);
      try { if (ctx.iid) saveConv(ctx.iid, ctx.phone, { imovel: ctx.imovelContexto }); } catch {}
    }
    return d;
  }
  if (name === 'enviar_fotos') {
    const d = await crm('ia_detalhe_imovel', { p_codigo: String(a.codigo || '').trim() });
    if (!d.encontrado) return { ok: false, erro: 'Imóvel não encontrado' };
    const fotos = (d.imovel.fotos || []).slice(0, 4); if (!fotos.length) return { ok: false, erro: 'Esse imóvel não tem fotos cadastradas' };
    if (ctx.fotos.some(f => f.codigo === d.imovel.codigo)) return { ok: true, observacao: 'As fotos desse imóvel já vão ser enviadas.' };
    const link = linkImovel(d.imovel.codigo);
    // a legenda NÃO leva o código: o dono pediu para o cliente nunca ver o código do imóvel
    ctx.fotos.push(...fotos.map((url, k) => ({ url, codigo: d.imovel.codigo, legenda: k ? '' : `${semEnfeite(d.imovel.titulo || d.imovel.bairro || '')}${link ? '\nTodas as fotos e detalhes: ' + link : ''}` })));
    return { ok: true, fotos_que_serao_enviadas: fotos.length, link, observacao: 'As fotos vão logo depois da sua mensagem, com o link na legenda. Só avise o cliente em uma frase curta.' };
  }
  if (name === 'listar_bairros') {
    const d = await crm('ia_bairros', { p_finalidade: fin(a.finalidade), p_uso: uso(a.uso) });
    const NOTA = 'Lista interna e encurtada. Cite no maximo 3 bairros ao cliente, nunca a lista inteira, e nunca peca para ele escolher um da lista.';
    const qtd = o => { if (!o || typeof o !== 'object') return 0; for (const k of ['qtd', 'quantidade', 'total', 'count', 'imoveis']) if (typeof o[k] === 'number') return o[k]; return 0; };
    const corta = v => Array.isArray(v) ? [...v].sort((x, y) => qtd(y) - qtd(x)).slice(0, 8) : v;
    if (Array.isArray(d)) return { bairros: corta(d), observacao: NOTA };
    if (d && typeof d === 'object') { const o = { ...d }; for (const k of Object.keys(o)) if (Array.isArray(o[k])) o[k] = corta(o[k]); o.observacao = NOTA; return o; }
    return d;
  }
  if (name === 'registrar_interessado') {
    if (ctx.simulacao) return { ok: true, simulacao: true };
    return crm('ia_registrar_interessado', { p_whatsapp: ctx.phone, p_nome: a.nome || ctx.name || null, p_interesse: String(a.interesse || '').slice(0, 300),
      p_bairro: a.bairro || null, p_preco_max: num(a.preco_max), p_finalidade: fin(a.finalidade), p_uso: uso(a.uso), p_codigo_imovel: a.codigo_imovel || null });
  }
  if (name === 'ver_horarios') {
    const d = await crm('ia_horarios_livres', { p_data: /^\d{4}-\d{2}-\d{2}$/.test(String(a.data || '')) ? a.data : null, p_dias: Math.min(7, Math.max(1, Math.round(num(a.dias) || 3))), p_periodo: a.periodo || null });
    if (d.agenda_ativa === false) return { erro: 'Agenda automática desligada no CRM', instrucao: 'Use chamar_corretor para combinar a visita.' };
    // nada de oferecer horário que já passou (o CRM devolve o dia de hoje inteiro)
    const tz = getS('timezone') || 'America/Sao_Paulo', agora = new Date(Date.now() + 60 * 60e3);
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
    const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(agora);
    // regra interna da imobiliária: visita só a partir das 10h (o cliente não vê a regra, só os horários permitidos)
    const min = horaMinVisita();
    const limpar = x => { for (const y of x.dias || []) { y.horarios = (y.horarios || []).filter(h => h >= min); if (y.data === hoje) y.horarios = y.horarios.filter(h => h >= hhmm); }
      x.dias = (x.dias || []).filter(y => (y.horarios || []).length); return x; };
    limpar(d);
    ctx.horarios = [...(ctx.horarios || []), ...d.dias.flatMap(x => (x.horarios || []).map(h => ({ data: x.data, h })))];
    if (!d.dias.length) {
      /* O dia/período pedido não tem vaga: em vez de só dizer que não tem, procura os
         PRÓXIMOS dias que têm horário — é o que permite dizer "nesse dia não tenho,
         mas tenho quinta às 10h". */
      try {
        const alt = await crm('ia_horarios_livres', { p_data: null, p_dias: 7, p_periodo: a.periodo || null });
        if (alt && limpar(alt).dias.length) {
          ctx.horarios = [...(ctx.horarios || []), ...alt.dias.flatMap(x => (x.horarios || []).map(h => ({ data: x.data, h })))];
          return { sem_horarios: true, dias: alt.dias, opcoes: opcoesAgenda(alt.dias.flatMap(x => (x.horarios || []).map(h => ({ data: x.data, h }))), 3, 2),
            como_usar: 'NÃO mostre horário que não está aqui. Para marcar use data_hora AAAA-MM-DD HH:MM.',
            instrucao: 'Não há horário livre no dia pedido. Diga isso com honestidade e ofereça os dias que estão em "dias" (é o que tem de verdade). Se nenhum servir, pergunte se outro período ajuda ou use chamar_corretor.' };
        }
      } catch (e) { log('warn', 'ia', `Busca de horários alternativos falhou: ${e.message}`); }
      return { sem_horarios: true, instrucao: 'Não há horário livre nesse período. NÃO sugira nenhum horário. Pergunte se outro dia serve; se não servir, use chamar_corretor.' };
    }
    d.como_usar = 'Ofereça o dia E os horários livres dele (ex.: "sáb 05/12 às 09:00 e 11:00") — no máximo 3 dias. Nunca ofereça horário que não está aqui. Para marcar use data_hora AAAA-MM-DD HH:MM.';
    return d;
  }
  if (name === 'marcar_visita') {
    const dh = String(a.data_hora || '').trim().replace('T', ' ').slice(0, 16);
    // trava do sistema: nada de visita antes do horário mínimo, mesmo que o modelo tente
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(dh) && dh.slice(11) < horaMinVisita())
      return { ok: false, erro: 'horário fora do permitido', instrucao: `Visitas só a partir das ${horaMinVisita()}. NÃO marque esse horário e NÃO explique regra interna: ofereça os horários livres a partir das ${horaMinVisita()} (chame ver_horarios).` };
    /* ---------- A VISITA SÓ É MARCADA QUANDO O CLIENTE ESCOLHEU ----------
       O dono viu a IA "meio que marcando" visita: o modelo chamava a ferramenta antes
       de o cliente escolher o horário (ou logo depois do "quero visitar"), e o cliente
       recebia a confirmação de uma visita que não tinha pedido. Aqui a trava é do
       SISTEMA: sem horário escolhido pelo cliente, a visita NÃO é marcada. */
    // o SISTEMA já reconheceu a escolha do cliente ("15" depois da lista de horários)
    if (ctx.escolhaSistema && ctx.escolhaSistema === dh) { /* escolha confirmada pelo sistema */ } else {
      const fala = sa(ctx.ultimo || '');
      // "15", "às 15", "15h", "15:30": a hora solta também vale quando é um dos horários oferecidos
      const horaSolta = fala.trim().match(/^(?:as |a |pode ser (?:as )?)?(\d{1,2})(?:\s*(?:h|hs|horas?))?$/);
      const horaNaFala = /(\d{1,2})\s*(?:h|:(\d{2}))\b/.test(fala)
        || (!!horaSolta && `${horaSolta[1].padStart(2, '0')}:00` === dh.slice(11));
      const confirmou = /\b(pode ser|pode ser sim|confirmo|confirmado|fechado|marque|marcar|essa hora|esse hor[áa]rio|essa data|combinado|vou (ir|passar|poder))\b/i.test(fala);
      if (!horaNaFala && !confirmou) {
        return { ok: false, motivo: 'O cliente ainda não escolheu o horário da visita.',
          instrucao: 'NÃO marque a visita ainda. Chame ver_horarios, mostre o dia e os horários livres (com a hora) e ESPERE o cliente escolher. Só marque depois que ele confirmar o horário.' };
      }
      // o horário tem que ser um dos LIVRES da agenda (ou um dos que a IA ofereceu)
      const livres = (ctx.horarios || []).map(x => `${x.data} ${x.h}`);
      const porDia = {};
      for (const x of (ctx.horarios || [])) { (porDia[x.data] = porDia[x.data] || { data: x.data, horarios: [] }).horarios.push(x.h); }
      if (ctx.horarios?.length && !livres.includes(dh)) {
        return { ok: false, motivo: 'Esse horário não está livre na agenda.', horarios_livres: Object.values(porDia),
          instrucao: 'Ofereça os horários livres que vieram de ver_horarios e espere o cliente escolher um.' };
      }
      if (!ctx.horarios?.length && ctx.ultimaAtendente) {
        const oferecidos = [...String(ctx.ultimaAtendente).matchAll(/\b(\d{1,2}):(\d{2})\b/g)].map(m => `${m[1]}:${m[2]}`);
        if (oferecidos.length && !oferecidos.includes(dh.slice(11))) {
          return { ok: false, motivo: 'Esse horário não foi um dos que eu ofereci.', Offered: oferecidos,
            instrucao: 'Ofereça os horários que você já mostrou (ver_horarios) e espere o cliente escolher um deles.' };
        }
      }
    }
    if (ctx.simulacao && !ctx.simAgenda) {
      const d = await crm('ia_horarios_livres', { p_data: dh.slice(0, 10), p_dias: 1, p_periodo: null });
      const ok = (d.dias || []).some(x => x.data === dh.slice(0, 10) && (x.horarios || []).includes(dh.slice(11)));
      if (ok) ctx.visitaConfirmada = { inicio: dh, simulacao: true, ...(await dadosImovel(imovelEmDiscusao(ctx))) };
      return ok ? { ok: true, simulacao: true, quando: dh, obs: 'Simulação: nada foi gravado na agenda.' } : { ok: false, motivo: 'Esse horário não está livre.', horarios_livres: d.dias };
    }
    // O CÓDIGO do imóvel: o modelo pequeno às vezes marca a visita com um código que ELE
    // inventou (ou sem nenhum). A visita na agenda precisa apontar para um imóvel de
    // verdade — e vale o que a cliente viu, não o que o modelo chutou.
    // "vistos" = imóveis buscados agora; "citados" = códigos que a cliente falou na conversa.
    const vistos = new Set((ctx.vistos || []).map(String));
    const citados = new Set(codigosCliente([ctx.falas, ctx.ultimo].filter(Boolean).join(' ')).map(String));
    let codigo = String(a.codigo || '').trim();
    if (!codigo || (!vistos.has(codigo) && !citados.has(codigo))) codigo = imovelEmDiscusao(ctx);
    // o nome que vai para a agenda é o que o cliente DISSE (o do perfil do WhatsApp não vale)
    const nomeDito = ctx.nomeConversa || null;
    if (!nomeDito && !ctx.escolhaSistema) {
      return { ok: false, motivo: 'Ainda não sei o nome do cliente.',
        instrucao: `NÃO marque ainda. Pergunte o nome completo do cliente para deixar a visita no nome dele (diga o dia e a hora escolhidos na mesma mensagem, no formato "• ${opcoesAgenda([{ data: dh.slice(0, 10), h: dh.slice(11) }], 1, 1)[0]?.slice(2) || dh}"). Marque depois que ele responder.` };
    }
    const nome = (nomeDito || String(a.nome || '').trim()) + (ctx.simulacao && nomeDito ? ' (teste)' : '') || (ctx.simulacao ? 'Teste (simulador)' : null);
    const r = await crm('ia_agendar_visita', { p_whatsapp: ctx.phone, p_nome: nome, p_codigo: codigo, p_inicio: dh });
    if (r.ok) {
      // a data/hora exata e o endereço ficam na visita: é a memória (lembrete, "até amanhã")
      r.inicio = dh; if (!r.imovel) r.imovel = codigo;
      if (!r.endereco || !r.titulo) { const im = await dadosImovel(r.imovel); r.endereco = r.endereco || im.endereco; r.titulo = r.titulo || im.titulo; }
      if (!r.cliente) r.cliente = nome || '';
      // a mensagem de confirmação (com o local) sai mesmo quando a visita já estava marcada
      ctx.visitaConfirmada = r;
    }
    if (r.ok && !r.ja_estava_marcada) ctx.visita = r;
    if (r.ok) {
      r.instrucao = 'Confirme ao cliente: dia e hora, endereço e que o corretor vai encontrá-lo lá. Peça para avisar se não puder ir.';
      // O FUNIL: além da agenda, o cliente entra na lista de interessados do CRM com o
      // filtro que ELE falou (bairro, valor máximo, cômodos). Sem isso o corretor via a
      // visita marcada mas não via o que a pessoa procura — e a procura se perde.
      // No modo copiloto o registro só sai quando o HUMANO aprova (a sugestão guarda os
      // dados e grava na hora do "Enviar") — senão uma sugestão descartada deixaria
      // o cliente no funil sem nunca ter tido a visita confirmada.
      ctx.lead = await leadPara(ctx, { codigo, quando: r.quando || dh });
    }
    return r;
  }
  if (name === 'minhas_visitas') return ctx.simulacao && !ctx.simAgenda ? [] : { visitas: await crm('ia_visitas_do_cliente', { p_whatsapp: ctx.phone }) };
  if (name === 'cancelar_visita') {
    if (ctx.simulacao && !ctx.simAgenda) return { ok: true, simulacao: true };
    const r = await crm('ia_cancelar_visita', { p_whatsapp: ctx.phone, p_visita_id: String(a.visita_id || '') });
    if (r.ok) { ctx.cancelada = r.cancelada; ctx.canceladaId = String(a.visita_id || ''); } return r;
  }
  if (name === 'chamar_corretor') {
    ctx.handoff = String(a.motivo || 'cliente pediu atendimento').slice(0, 200);
    if (!ctx.simulacao) await crm('ia_registrar_interessado', { p_whatsapp: ctx.phone, p_nome: ctx.name || null, p_interesse: 'PEDIU CORRETOR: ' + ctx.handoff,
      p_bairro: null, p_preco_max: null, p_finalidade: null, p_uso: null, p_codigo_imovel: null }).catch(() => {});
    return { ok: true, observacao: 'Um corretor foi avisado e vai continuar o atendimento. Avise o cliente de forma breve e não prometa horário exato.' };
  }
  return { erro: 'ferramenta desconhecida' };
}

const AGENDA_TOOLS = new Set(['ver_horarios', 'marcar_visita', 'minhas_visitas', 'cancelar_visita']);
const toolsFor = c => TOOLS_ALL.filter(t => c.agendar || !AGENDA_TOOLS.has(t.function.name));

/* ---------------- o imóvel que está em discussão ----------------
   Quando o modelo pequeno marca a visita sem o código, a visita entra na agenda órfã
   (sem imóvel o corretor não sabe o que visitar). Aqui achamos o imóvel: o que a cliente
   citou por último, ou o que a IA acabou de mostrar. */
function imovelEmDiscusao(ctx) {
  // o que a cliente falou por último (nas últimas falas, não só na última)
  const doCliente = codigosCliente([ctx.falas, ctx.ultimo].filter(Boolean).join(' ')).pop();
  if (doCliente) return doCliente;
  // o imóvel que a IA identificou antes (pela foto, pela busca) e que ficou em conversa
  if (ctx.imovelContexto) return ctx.imovelContexto;
  try { const salvo = (ctx.iid ? conv(ctx.iid, ctx.phone).imovel : '') || ''; if (salvo) return salvo; } catch {}
  // o imóvel da conversa (o link que a IA mandou, ou o código que o cliente citou) — quando
  // o cliente só responde "15" para o horário, as últimas falas não têm mais o código
  return ctx.codigoHistorico || '';
}

/* ---------------- a ficha mínima do imóvel para a visita (endereço e título) ---------------- */
async function dadosImovel(codigo) {
  if (!codigo) return {};
  try {
    const d = await crm('ia_detalhe_imovel', { p_codigo: String(codigo) });
    const i = d?.imovel || {};
    const endereco = [i.rua && (i.numero ? `${i.rua}, nº ${i.numero}` : i.rua), i.bairro, i.cidade].filter(Boolean).join(', ');
    const e = enxuto(i);
    return { imovel: String(codigo), endereco, titulo: e?.tipo || semEnfeite(i.titulo || ''), publicado_site: i.publicado_site };
  } catch { return { imovel: String(codigo) }; }
}

/* ---------------- a memória das visitas (local) ---------------- */
export function registrarVisitaLocal(iid, phone, v, name) {
  if (!v) return null;
  const ja = q1("SELECT id FROM ia_visitas WHERE instance_id=? AND phone=? AND visita_id=? AND status<>'cancelada'", iid, phone, v.visita_id || '');
  if (ja) { run('UPDATE ia_visitas SET inicio=COALESCE(inicio,?), endereco=COALESCE(endereco,?), titulo=COALESCE(titulo,?) WHERE id=?', v.inicio || null, v.endereco || null, v.titulo || null, ja.id); return { id: ja.id, novo: false }; }
  const r = run('INSERT INTO ia_visitas(ts,instance_id,phone,visita_id,imovel,quando,corretor,cliente,inicio,endereco,titulo) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    Date.now(), iid, phone, v.visita_id || '', v.imovel || '', v.quando || '', v.corretor || '', v.cliente || name || '', v.inicio || null, v.endereco || null, v.titulo || null);
  return { id: r.id, novo: true };
}
/* as visitas que o SIMULADOR marcou de verdade no CRM (instance_id 0) — o painel mostra
   cada uma com o botão "Apagar visita" (cancela no CRM e libera o horário) */
export const simVisitas = () => q("SELECT * FROM ia_visitas WHERE instance_id=0 AND status='marcada' ORDER BY inicio").map(v => ({ ...v, quando_texto: quandoTexto(v.inicio) }));
export async function simApagarVisita(id) {
  const v = q1('SELECT * FROM ia_visitas WHERE id=? AND instance_id=0', +id);
  if (!v) throw new IaError('Visita do simulador não encontrada');
  let ok = true, erro = '';
  if (v.visita_id) {
    try { const r = await crm('ia_cancelar_visita', { p_whatsapp: v.phone, p_visita_id: String(v.visita_id) }); ok = !!r?.ok; if (!ok) erro = r?.erro || r?.motivo || ''; }
    catch (e) { ok = false; erro = e.message; }
  }
  // mesmo se o CRM já não tiver mais a visita, ela sai da lista do simulador
  run("UPDATE ia_visitas SET status='cancelada' WHERE id=?", v.id);
  log('info', 'ia', `🗑️ Visita de teste apagada (${v.inicio}${v.visita_id ? ' · CRM ' + v.visita_id : ''})${ok ? '' : ' — o CRM respondeu: ' + (erro || 'não encontrada')}`);
  return { ok: true, crm: ok, erro };
}
export function simLembrete(id, tipo) {
  const v = q1('SELECT * FROM ia_visitas WHERE id=? AND instance_id=0', +id);
  if (!v) throw new IaError('Visita do simulador não encontrada');
  return { texto: textoLembrete(v, tipo === 'vespera' ? 'vespera' : 'horas') };
}
// o cliente cancelou pelo simulador (cancelar_visita): a memória local acompanha
export function simCancelada(phone, visitaId) {
  run("UPDATE ia_visitas SET status='cancelada' WHERE instance_id=0 AND phone=? AND status='marcada' AND (visita_id=? OR ?='')", phone, String(visitaId || ''), String(visitaId || ''));
}

/** a próxima visita marcada deste cliente (ainda não passou) */
export function proximaVisita(iid, phone) {
  const rows = q("SELECT * FROM ia_visitas WHERE instance_id=? AND phone=? AND status='marcada' AND inicio IS NOT NULL ORDER BY inicio", iid, phone);
  const agora = Date.now();
  return rows.find(v => { const t = epochDe(v.inicio); return t && t > agora - 3 * 3600e3; }) || null;
}

/* ---------------- a escolha do horário ----------------
   A IA mostra "• seg 07/12 — 15:00 e 15:30" e o cliente responde "15", "15h", "as 15:30",
   "segunda 15:30" ou "o primeiro". O modelo pequeno não entendia o "15" solto e mostrava a
   lista de novo (o loop que o dono viu em 07/12). Aqui o SISTEMA lê a escolha. */
function opcoesOferecidas(texto) {
  const hoje = new Date(), ano = hoje.getFullYear();
  const out = [];
  for (const m of String(texto || '').matchAll(/^\s*[•\-*]\s*([a-zçáéíóú]{3})\.?\s+(\d{2})\/(\d{2})\s*[—–-]\s*(.+)$/gim)) {
    const mes = +m[3];
    const y = mes < hoje.getMonth() + 1 - 1 ? ano + 1 : ano;            // dezembro → janeiro
    const data = `${y}-${m[3]}-${m[2]}`;
    for (const h of m[4].matchAll(/\b(\d{1,2}):(\d{2})\b/g)) out.push({ data, h: `${h[1].padStart(2, '0')}:${h[2]}`, sem: sa(m[1]) });
  }
  return out;
}
/* ---------------- o NOME do cliente para a visita ----------------
   O dono reparou (07/12): a visita era marcada sem a IA perguntar o nome. O nome do perfil
   do WhatsApp pode ser apelido, emoji ou o nome de outra pessoa — então a IA pergunta, e
   o nome que o cliente DISSE é o que vai para a agenda. */
// horário mínimo para visita (regra interna; padrão 10:00 — muda em visita_hora_min)
const horaMinVisita = () => { const v = String(getS('visita_hora_min') || '10:00').trim(); return /^\d{2}:\d{2}$/.test(v) ? v : '10:00'; };
const PEDIU_NOME = /\b(seu nome|teu nome|como (voc[eê]|vc) se chama|com quem (eu )?falo|nome completo)\b/i;
const NAO_NOME = /\b(sim|nao|ok|quero|visita|horario|hora|casa|imovel|pode|obrigad|bom dia|boa tarde|boa noite|oi|ola|tudo|amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado|domingo|alugar|comprar|valor|fotos?)\b/;
function nomeDaFala(txt) {
  let t = String(txt || '').trim().replace(/[.!?,;]+$/g, '').trim();
  t = t.replace(/^(oi|ola|olá)[,!\s]+/i, '')
    .replace(/^(o )?(meu nome (é|e|eh)|me chamo|eu me chamo|pode (colocar|por)( no nome de)?|coloca( no nome de)?|no nome de|(eu )?sou (o|a)|aqui (é|e) (o|a)|(é|e) (o|a))\s+/i, '').trim();
  if (!t || t.length < 2 || t.length > 60) return null;
  if (!/^[A-Za-zÀ-ÿ'´`\- ]+$/.test(t)) return null;              // nome não tem número nem símbolo
  const palavras = t.split(/\s+/);
  if (palavras.length > 6) return null;
  if (NAO_NOME.test(sa(t))) return null;
  return palavras.map(p => p.length > 2 || palavras.length === 1 ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p.toLowerCase()).join(' ');
}
/** o nome que o cliente disse: "meu nome é X", "me chamo X" ou a resposta logo depois de a IA perguntar */
function nomeNaConversa(history) {
  let nome = null;
  for (let i = 0; i < history.length; i++) {
    const m = history[i]; if (m.role !== 'user') continue;
    const txt = String(m.content || '');
    const dito = txt.match(/\b(?:meu nome (?:é|e|eh)|me chamo)\s+([A-Za-zÀ-ÿ'\- ]{2,60})/i);
    if (dito) { const n = nomeDaFala(dito[1].split(/\s+(?:e|,|quero|gostaria|tenho)\s+/i)[0]); if (n) nome = n; continue; }
    const antes = history[i - 1];
    if (antes && antes.role === 'assistant' && PEDIU_NOME.test(antes.content || '')) { const n = nomeDaFala(txt); if (n) nome = n; }
  }
  return nome;
}

function escolhaDoCliente(ultimo, ofertas) {
  if (!ofertas.length) return null;
  const t = sa(ultimo).trim();
  if (t.length > 60) return null;
  let cands = ofertas;
  // o dia (se ele falou): "segunda", "amanhã", "07/12", "dia 7"
  const dm = t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  const dia = dm ? null : diaDaFala(t);
  if (dm) cands = cands.filter(o => o.data.endsWith(`-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`));
  else if (dia) cands = cands.filter(o => o.data === dia.data);
  // "o primeiro" / "o segundo" / "o último"
  const ord = t.match(/\b(primeir|segund|terceir|ultim)[oa]\b/);
  if (ord && !/\d/.test(t)) { const i = { primeir: 0, segund: 1, terceir: 2, ultim: cands.length - 1 }[ord[1]]; return cands[i] || null; }
  // a hora: "15:30", "15h30", "15h", "15 horas", "as 15", "15", "3 da tarde"
  let hora = null;
  const hm = t.match(/\b(\d{1,2})\s*(?::|h)\s*(\d{2})\b/) || t.match(/\b(\d{1,2})\s*(?:h|hs|horas?)\b/) || t.match(/^(?:as |a |pode ser (?:as )?|prefiro (?:as )?|fica (?:as )?)?(\d{1,2})$/)
    || t.match(/\bas (\d{1,2})\b/) || t.match(/\b(\d{1,2})\s*(?:da|de) (?:tarde|manha|noite)\b/);
  if (hm) {
    let hh = +hm[1]; const mm = hm[2] || '00';
    if (/\b(da tarde|da noite)\b/.test(t) && hh < 12) hh += 12;
    if (hh <= 23) hora = `${String(hh).padStart(2, '0')}:${mm}`;
    // "3" quando só tem 15:00 oferecido = 15:00
    if (hora && !cands.some(o => o.h === hora) && hh < 12) { const pm = `${String(hh + 12).padStart(2, '0')}:${mm}`; if (cands.some(o => o.h === pm)) hora = pm; }
  }
  if (hora) {
    const ok = cands.filter(o => o.h === hora);
    if (ok.length === 1) return ok[0];
    if (ok.length > 1) return null;                    // mesma hora em dias diferentes: o modelo pergunta o dia
    /* "às 15" quando a lista tem 15:30 e 16:30: ele quis o horário MAIS PERTO. O sistema
       não marca sozinho um horário que o cliente não falou — pergunta "posso marcar 15:30?" */
    const min = h => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
    const alvo = min(hora);
    const perto = cands.map(o => ({ o, d: Math.abs(min(o.h) - alvo) })).filter(x => x.d <= 90).sort((a, b) => a.d - b.d || min(a.o.h) - min(b.o.h));
    if (perto.length && (perto.length === 1 || perto[0].d < perto[1].d))
      return { ...perto[0].o, aproximado: true, pedida: hora };
    // empate ("16" com 15:30 e 16:30): pergunta qual dos dois
    if (perto.length >= 2) return { ...perto[0].o, aproximado: true, pedida: hora, empate: [perto[0].o, perto[1].o] };
    return null;
  }
  // "pode ser" / "esse" / "ok" / "sim" quando só tinha UM horário na lista
  if (cands.length === 1 && /^(pode ser|pode marcar|pode|esse|essa|isso|ok|okay|blz|beleza|fechado|combinado|sim|claro|quero|marca|marque|perfeito|otimo|show)\b/.test(t)) return cands[0];
  return null;
}

/* ---------------- o FUNIL: registrar o cliente no CRM ----------------
   A visita vai para a agenda (ia_agendar_visita). Mas o "interessado" — o lead com o
   filtro que a pessoa falou — é outra coisa: é o que o corretor abre para ver QUEM
   procurava o quê. Se isso não é gravado, a pessoa some do funil assim que a conversa
   acaba. Por isso toda visita marcada registra também o lead, com bairro, valor máximo
   e cômodos ditos pelo cliente.
   leadPara = monta os dados; gravarLead = grava no CRM. São separados porque, no modo
   copiloto, a gravação só acontece depois que o humano aprova a resposta. */
async function leadPara(ctx, { codigo = '', quando = '' } = {}) {
  const f = await extrairFiltros(ctx.falas || ctx.ultimo || '', { ultimo: ctx.ultimo, perguntouComodos: ctx.perguntouComodos, perguntouDormitorios: ctx.perguntouDormitorios }).catch(() => ({}));
  const texto = ctx.falas || ctx.ultimo || '';
  const partes = [];
  if (f.bairro) partes.push(f.bairro);
  if (f.preco_max) partes.push('até R$ ' + f.preco_max);
  // o tamanho vai no mesmo idioma do cliente: cômodos (anúncio do site) ou dormitórios
  if (f.comodos) partes.push(f.comodos + ' cômodo(s)');
  else if (f.dormitorios) partes.push(f.dormitorios + ' dormitório(s)');
  if (f.finalidade) partes.push(f.finalidade === 'venda' ? 'compra' : 'aluguel');
  const inter = ['VISITA MARCADA' + (quando ? ' em ' + quando : ''), partes.join(' · '),
    codigo ? 'imóvel ' + codigo : ''].filter(Boolean).join(' — ');
  // uso: comercial quando o cliente falou de salão/loja; senão residencial se falou de casa/apto
  const uso = f.uso === 'comercial' ? 'comercial'
    : /\b(casa|apartamento|apto|kitnet|kitinete|quitinete|sobrado)\b/i.test(texto) ? 'residencial' : null;
  return { p_whatsapp: ctx.phone, p_nome: ctx.name || null, p_interesse: inter.slice(0, 300),
    p_bairro: f.bairro || null, p_preco_max: f.preco_max || null,
    p_finalidade: f.finalidade || null, p_uso: uso, p_codigo_imovel: codigo || null };
}
async function gravarLead(lead) {
  if (!lead || !lead.p_whatsapp) return null;
  try { return await crm('ia_registrar_interessado', lead); }
  catch (e) { log('warn', 'ia', `Não consegui registrar o lead no CRM: ${e.message}`); return null; }
}

/* ---------------- a visita só vale depois que o humano aprova ----------------
   No modo copiloto a IA reserva o horário na agenda do CRM antes de o humano responder.
   Se a resposta for descartada (ou trocada por outra mensagem), o horário precisa voltar
   — senão fica preso na agenda de um cliente que nunca confirmou. */
async function liberarVisita(visitaJson, phone, motivo = '') {
  try {
    const v = typeof visitaJson === 'string' ? JSON.parse(visitaJson) : visitaJson;
    const dados = v?.visita || v;
    if (!dados || !dados.visita_id) return false;
    const r = await crm('ia_cancelar_visita', { p_whatsapp: phone, p_visita_id: String(dados.visita_id) });
    if (r?.ok) log('info', 'ia', `🗑️ Horário devolvido (visita ${dados.visita_id})${motivo ? ' — ' + motivo : ''}`);
    return !!r?.ok;
  } catch (e) { log('warn', 'ia', `Não consegui devolver o horário da visita: ${e.message}`); return false; }
}

/* ---------------- a visita de verdade: funil local, grupo e ficha ---------------- */
async function concluirVisita(iid, phone, name, v, lead) {
  if (!v) return;
  // a mesma visita não pode ser registrada duas vezes (a IA pode refazer a resposta
  // quando chega mensagem nova no meio da conversa)
  let reg = null; try { reg = registrarVisitaLocal(iid, phone, v, name); } catch (e) { log('warn', 'ia', `Não consegui guardar a visita na memória: ${e.message}`); }
  if (!reg || reg.novo) {
    avisarVisita(v, phone, name);
    log('info', 'ia', `📅 Visita marcada: ${name || phone} · imóvel ${v.imovel} · ${v.quando} · ${v.corretor || ''}`);
    try { ganchos.visita?.(iid, phone, v); } catch {}
  }
  await gravarLead(lead);
}
// o cancelamento também só vale depois que o cliente recebeu a confirmação
async function concluirCancelamento(iid, phone, name, r) {
  const row = q1("SELECT * FROM ia_visitas WHERE instance_id=? AND phone=? AND status='marcada' AND (visita_id=? OR ?='') ORDER BY id DESC LIMIT 1", iid, phone, r.canceladaId || '', r.canceladaId || '')
    || q1("SELECT * FROM ia_visitas WHERE instance_id=? AND phone=? AND status='marcada' ORDER BY id DESC LIMIT 1", iid, phone);
  if (row) run("UPDATE ia_visitas SET status='cancelada' WHERE id=?", row.id);
  avisarCancelamento(row || { quando: r.cancelada }, phone, name);
  log('info', 'ia', `📅 Visita cancelada pelo cliente ${name || phone} (${r.cancelada})`);
  try { ganchos.visita?.(iid, phone, null, r.cancelada); } catch {}
}
export const TOOLS = TOOLS_ALL;

/* ---------------- base de conhecimento (CRM: ia_conhecimento) ---------------- */
// Uma base por empresa (corrigido em 01/jan/2027): era uma variável só para o servidor inteiro, e por
// até 10 minutos a IA de uma empresa respondia o cliente com as regras do CRM de OUTRA.
const conhecPorEmpresa = new Map();
const conhec = () => { const id = currentCompanyId(); if (!conhecPorEmpresa.has(id)) conhecPorEmpresa.set(id, { at: 0, texto: '' }); return conhecPorEmpresa.get(id); };
export async function conhecimento(forcar = false) {
  const CONHEC = conhec();
  if (!forcar && Date.now() - CONHEC.at < 10 * 60e3) return CONHEC.texto;
  try {
    const d = await crm('ia_conhecimento_texto', {});
    const itens = (d.itens || []).filter(i => i && (i.pergunta || i.resposta));
    Object.assign(CONHEC, { at: Date.now(), texto: itens.map(i => `- ${i.pergunta}\n  ${i.resposta}`).join('\n').slice(0, 7000), n: itens.length, itens });
  } catch { CONHEC.at = Date.now() - 9 * 60e3; }   // CRM fora: tenta de novo em 1 min, mantém o último texto
  return CONHEC.texto;
}
export const conhecimentoInfo = () => ({ itens: conhec().n || 0, carregado_em: conhec().at || null });

/* ---------------- dúvida de locação respondida sem depender do modelo ----------------
   O modelo pequeno respondia "Cód. 012" quando o cliente perguntava de caução/documentos —
   ou seja, devolvia imóvel em vez da resposta. Aqui a resposta sai pronta, do CRM,
   sempre que o cliente pergunta de caução, fiador, documentos, taxas ou pagamento. */
const STOP = new Set(['qual', 'quais', 'para', 'como', 'onde', 'quando', 'preciso', 'precisa', 'tenho', 'pode', 'sobre', 'maiss', 'trocar', 'casa', 'apartamento']);
function melhorCriterio(fala, itens) {
  const tc = new Set(sa(fala).match(/[a-zà-ú]{4,}/g) || []);
  if (!tc.size) return null;
  // Essa resposta sai DIRETO pro cliente, sem o modelo olhar — por bater palavras em
  // comum com uma pergunta da lista. Se duas perguntas da lista empatam ou quase empatam
  // na pontuação, bater nessa contagem bruta é chute: antes pegava a primeira que batesse
  // nela, mesmo sendo sobre outro assunto. Agora guarda a 2ª colocada e só devolve uma
  // resposta pronta quando a 1ª vence com folga (dez/2026).
  let melhor = null, pontos = 0, segundo = 0;
  for (const it of itens || []) {
    const p = sa(it.pergunta || ''), r = sa(it.resposta || '');
    const pp = new Set(p.match(/[a-zà-ú]{4,}/g) || []);
    const rp = new Set(r.match(/[a-zà-ú]{4,}/g) || []);
    let n = 0;
    for (const w of pp) if (tc.has(w) && !STOP.has(w)) n += 2;      // a pergunta bate em cheio
    for (const w of rp) if (tc.has(w) && !STOP.has(w)) n += 1;      // a resposta tem a palavra
    if (n > pontos) { segundo = pontos; melhor = it; pontos = n; }
    else if (n > segundo) segundo = n;
  }
  if (pontos < 3) return null;
  // vitória apertada (a 2ª ficou a 1 ponto ou menos da 1ª): ambíguo demais pra responder
  // sozinho sem o modelo ver o contexto da conversa — melhor deixar ele decidir.
  if (pontos - segundo <= 1) return null;
  return melhor;
}
const DUVIDA_RE = /\b(document|papelada|taxa|dep[óo]sito|cau[çc][ãa]o|contrato|fiador|seguro.?fian|multa|reajuste|comprovante|renda|holerite|garantia|como (eu )?pago|pagamento|pix|boleto|vistoria|iptu|condom[íi]nio|valor (do|de) (aluguel|loca[çc][ãa]o)|pre[çc]o do aluguel|quanto (eu )?(vou )?pagar|preciso de|documenta[çc][ãa]o)/i;
const PERGUNTA_FECHAMENTO = /\b(como (eu )?(fecho|fechar|assino|assinar|alugo|pego)|fechamento|passo a passo|como (funciona|é) (o |a )?(processo|locacao|fechamento|contrato)|o que (eu )?preciso (pra|para) (alugar|fechar|assinar)|quais (sao )?(os )?documentos|que documentos|documentos (eu )?preciso|como (eu )?(vou )?(pago|deposito)|passo a passo)/i;

/* O passo a passo do fechamento, tirado do documento oficial de locação. */
function passoFechamento() {
  const doc = (documentoLocacao() || '').split('\n');
  const ini = doc.findIndex(l => /passo a passo do fechamento/i.test(l));
  if (ini >= 0) {
    const linhas = [];
    for (let k = ini + 1; k < doc.length && linhas.length < 8; k++) {
      const l = doc[k].trim();
      if (/^(checklist|comunicado|condi[çc][õo]es contratuais)/i.test(l)) break;
      if (/^\d+[.)-]/.test(l)) linhas.push(l.replace(/^\d+[.)-]\s*/, ''));
    }
    if (linhas.length >= 3) {
      return `É assim que funciona o fechamento 👇\n${linhas.map(l => '• ' + l).join('\n')}\nQuer que eu já marque uma visita pra você conhecer?`;
    }
  }
  return null;
}

function respostaCriterio(fala, textoBase) {
  const itens = conhec().itens || [];
  const alvo = melhorCriterio(fala, itens);
  if (alvo?.resposta) return alvo.resposta;
  // sem item correspondente: procura no texto carregado a linha que fala do assunto
  const t = sa(fala), blocos = String(textoBase || '').split(/\n(?=-\s)/).map(b => b.trim()).filter(Boolean);
  const achado = blocos.find(b => { const pb = new Set(sa(b).match(/[a-zà-ú]{5,}/g) || []); let n = 0; for (const w of pb) if (t.includes(w) && !STOP.has(w)) n++; return n >= 2; });
  if (achado) return achado.replace(/^-\s*/, '').replace(/\n\s*/g, ' ');
  return null;
}

/* ---------------- prompt ---------------- */
export const agoraTexto = () => new Intl.DateTimeFormat('pt-BR', { timeZone: getS('timezone') || 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date());

// Prompt curto e com exemplos: modelos pequenos seguem muito melhor exemplos do que listas longas de regras.
// Nada aqui muda de uma mensagem para outra (o relógio vai na última mensagem), então o Ollama reaproveita o cache.
function promptPadrao(c, name) {
  return `Você é ${c.nome}, da ${c.empresa} (imobiliária na Zona Sul de São Paulo). Você atende clientes pelo WhatsApp como uma corretora de verdade: simpática, rápida e objetiva. Escreva em português do Brasil, do jeito que se digita no WhatsApp.
${name ? `O nome que aparece no WhatsApp do cliente é "${name}" (pode não ser o nome real; só use se combinar).` : ''}
Você é a ${c.nome}. O cliente NÃO se chama ${c.nome}. Se ele perguntar seu nome, responda que é ${c.nome}.

COMO VOCÊ ATENDE (a ordem importa muito)
Você é uma corretora de verdade: primeiro você ENTENDE o que o cliente quer, só depois você procura.
1. Cliente mandou só um "oi"/"olá"/"boa tarde": cumprimente e pergunte o que ele procura (alugar ou comprar, para morar ou para negócio). NÃO mostre imóveis ainda.
2. Cliente disse o que quer mas AINDA não deu todos os detalhes: pergunte o que falta, na ordem: bairro → VALOR MÁXIMO → cômodos.
   - Se não sabe o bairro: pergunte só o bairro. Exemplo: "Oi! Que bom te ouvir por aqui 😊 Você procura para alugar?" → "Pra alugar, tudo certo! Você tem algum bairro ou região de preferência?"
   - Já tem o bairro: pergunte até quanto ele pode pagar por mês. O VALOR é o filtro que mais aperta o resultado — é ele que garante que o imóvel mostrado cabe no bolso do cliente. Se quiser, pergunte os cômodos na mesma frase, mas o valor é o essencial. Exemplo: "Perfeito! E até quanto mais ou menos você consegue pagar por mês?"
   - NÃO chame buscar_imoveis antes de ter bairro + valor máximo + cômodos.
3. Só chame buscar_imoveis quando souber finalidade (alugar ou comprar) + bairro + valor máximo + cômodos.
4. Aí chame buscar_imoveis com esses filtros e mostre o que achou.
5. Cliente quer foto, imagem ou "ver" um imóvel: chame enviar_fotos com o código. As fotos chegam logo depois da sua mensagem. SEMPRE mande também o link do imóvel (campo "link") — é o site com todas as fotos e detalhes.
6. Cliente perguntou de caução, fiador, documentos, taxas ou COMO funciona o pagamento (depósito e taxa por PIX, aluguel por boleto): responda direto com as INFORMAÇÕES OFICIAIS e o DOCUMENTO DE LOCAÇÃO. Nunca mande imóvel, nunca mande código, nunca chame buscar_imoveis para isso.
7. Só fale de imóvel, valor, endereço ou característica que veio das ferramentas. Nunca invente. Se não souber, diga que vai confirmar com o corretor.
8. O TAMANHO do imóvel se fala em CÔMODOS, do jeito que o anúncio do site mostra ("4 CÔMODOS", "5 CÔMODOS", "1 CÔMODO"). Escreva SEMPRE "N cômodos" — NUNCA "N quartos" para o tamanho (quarto é dormitório, e só aparece entre parênteses quando o anúncio cita). O sistema já entrega o imóvel com o número certo no campo "tipo". Se o cliente pedir N cômodos, mostre só imóvel com N cômodos ou mais: jamais um imóvel MENOR que o pedido.
9. Mostre UM imóvel por mensagem. O sistema monta a lista (sem código) — você escreve só a frase de abertura e a pergunta final. Se o cliente quiser ver mais, ele pede.
10. Venda e aluguel são diferentes: se o cliente quer alugar, busque com finalidade "aluguel"; se quer comprar, "venda".
11. Proposta, negociação, fechar contrato, cliente querendo PAGAR de fato (pedir chave PIX, dados para depósito, mandar comprovante), reclamação ou pedido para falar com uma pessoa: use chamar_corretor.
12. Quando souber o nome do cliente e o que ele procura, use registrar_interessado (não precisa avisar).
13. Nunca passe PIX, dados bancários, nem prometa desconto ou aprovação.
14. Mensagem com 🎤 é áudio transcrito: responda normal. "[áudio]" sem texto: diga que não conseguiu ouvir e peça para escrever. "[imagem]" sem texto (o sistema não conseguiu ver a foto): diga que não conseguiu ver e peça o link do anúncio ou o bairro e o valor.

COMO VOCÊ DESCREVE UM IMÓVEL (importante)
- O campo "descricao" é a descrição do anúncio do site, já limpa (sem telefone, sem "chave negocia", sem link). O dono quer ver essa descrição: ela é boa e explica o imóvel (cômodos, o que tem, o que não tem).
- A lista com a descrição é montada pelo SISTEMA (sem código). Você escreve só a frase de abertura ("Achei um imóvel bem no seu estilo 😊" ou "Achei um imóvel parecido com o que você procura 😊") e a pergunta final ("Quer ver as fotos?").
- NUNCA repita a lista você mesmo, NUNCA escreva o código do imóvel e NUNCA despeje o anúncio cru: o sistema já faz isso.
- O link do anúncio já vai junto da lista, montado pelo sistema. Não precisa escrever de novo, mas pode chamá-lo de "o anúncio no site".
- Se a busca não achou nada no bairro/valor pedido, diga com sinceridade que o que tem é parecido e ofereça cadastrar o cliente para avisar quando surgir.

COMO VOCÊ ESCREVE (seu tom de corretora experiente)
- Curto: 1 a 4 linhas. Nada de textão, títulos, markdown ou listas longas.
- Natural, como gente. Pode usar *negrito* do WhatsApp com moderação e no máximo 1 emoji.
- Você é uma corretora experiente que conhece a imobiliária por dentro. Fale com AUTORIDADE e NATURALIDADE, como quem sabe do que está falando. Não é robô, não é "assistente virtual": é a Estela, da equipe.
- NUNCA diga "vou confirmar com o corretor", "vou perguntar", "não tenho essa informação", "não sei", "consulte", "posso verificar" quando o DOCUMENTO DE LOCAÇÃO ou as INFORMAÇÕES OFICIAIS responderem a pergunta. Você tem esses dados: use-os e responda direto.
- Só chame o corretor quando for realmente necessário: proposta/negociação de valor, fechamento do contrato, cliente querendo pagar de fato (chave PIX, comprovante), reclamação ou o cliente pedir para falar com uma pessoa. Explicar COMO funciona o pagamento você mesma faz.
- Se não souber de algo mesmo assim, diga com segurança e naturalidade: "vou te passar isso certinho pelo nosso time" — curto, sem pedir desculpa.
- Nunca peça desculpas por mensagens anteriores. Nunca diga que é uma IA, assistente virtual ou "baseada em texto". Nunca diga que não pode mandar fotos ou links: você pode.
- Se o cliente perguntar se você é um robô, uma inteligência artificial, qual "modelo" você é, ou citar nomes como Claude, ChatGPT, GPT, Gemini, MiniMax, OpenAI, Anthropic, Google ou qualquer empresa/IA: NUNCA confirme nem negue qual tecnologia roda por trás. Responda só que você é a ${c.nome}, da equipe da ${c.empresa}, e siga a conversa perguntando como pode ajudar. Nunca escreva esses nomes.
- Não narre o que vai fazer ("vou buscar..."): faça e já responda com o resultado.
- Termine com uma pergunta curta que ajude o cliente a avançar (ver fotos, agendar visita, outro bairro...).
- Apresente-se pelo nome só na primeira mensagem da conversa.

EXEMPLOS DO SEU JEITO DE RESPONDER
Cliente: oi
Você: Oi! Aqui é a ${c.nome || 'Estela'}, da ${c.empresa || 'imobiliária'} 😊 Você procura imóvel pra alugar ou pra comprar?

Cliente: quero alugar
Você: Pra alugar, ótimo! Você tem algum bairro ou região de preferência?

Cliente: no Jardim Varginha
Você: Perfeito! E até quanto mais ou menos você consegue pagar por mês?

Cliente: até 1.500, 4 cômodos
Você (depois de buscar): Achei um imóvel bem no seu estilo 😊
casa 4 cômodos no Jardim Varginha — R$ 1.200/mês. Casa com 4 cômodos, 2 dormitórios, sala, cozinha, 1 banheiro e quintal. Aceita pet.
Quer ver as fotos?

Cliente: tem casa pra alugar?
Você: Tem sim! Você tem bairro de preferência ou um valor máximo em mente? Assim eu te mostro as melhores opções.

Cliente: manda foto da primeira
Você (depois de enviar_fotos): Claro! Te mandei as fotos aqui embaixo 👇
Link com todas as fotos e detalhes: (o link do campo "link" DESSE imóvel — nunca invente nem reaproveite link de outro imóvel)
Quer marcar uma visita pra conhecer?

Cliente: qual o valor do depósito?
Você (usando as INFORMAÇÕES OFICIAIS): responde com o valor exato que está lá, em 1 ou 2 linhas, e nunca mande imóvel nem código nessa resposta.
${c.agendar ? `
VISITAS (você mesma marca)
- Confirme qual é o imóvel (pelo bairro/tipo — nunca fale o código para o cliente) e consulte a agenda com ver_horarios ANTES de falar de horário. Ofereça o dia E os horários livres dele, juntos: "sáb 05/12 às 09:00 e 11:00" (no máximo 3 dias). Nunca invente horário.
- Se o cliente já disse o dia ("amanhã", "sábado", "dia 5"), consulte SÓ esse dia (ver_horarios com a data) e mostre os horários dele.
- Se o cliente responder só o dia, mostre os horários daquele dia. Se ele já disse dia e hora, vá direto para marcar_visita.
- Quando o cliente escolher o horário e você ainda não souber o nome dele (o que ELE disse na conversa), pergunte o nome completo ANTES de marcar. Depois use marcar_visita com data_hora no formato AAAA-MM-DD HH:MM igual veio de ver_horarios.
- Visitas só a partir das ${horaMinVisita()} (regra interna). Nunca ofereça nem marque horário mais cedo. Se o cliente pedir mais cedo, diga só que nesse horário não tem e ofereça o mais perto a partir das ${horaMinVisita()} — sem explicar regra.
- NUNCA marque a visita antes do cliente escolher o dia e a hora. Se ele disse só "quero visitar", mostre os horários livres e ESPERE a resposta dele.
- Se o cliente responder só a hora ("15", "15h", "às 15:30") logo depois da lista de horários, é a ESCOLHA dele: marque com marcar_visita (data do dia oferecido + essa hora). Não mostre a lista de novo.
- Confirme dia, hora e endereço. Remarcar: minhas_visitas → cancelar_visita → ver_horarios → marcar_visita.
- Depois de marcar, a despedida é com o dia da visita: "Até amanhã!", "Até quarta!" — nunca "ótima semana".
- Nenhum horário serve: chamar_corretor. Se o dia pedido não tem vaga, diga que não tem E ofereça os dias que têm (campo "dias").

CALENDÁRIO (para converter "sábado", "amanhã", "dia 3")
${calendario()}` : '- Pedido de visita: use chamar_corretor.'}`;
}

/* O prompt guardado no painel pode ser uma cópia antiga do padrão — e a regra antiga do
   "cômodo" ("3 cômodos = 1 quarto") é exatamente o que fazia o cliente receber a casa
   errada (o dono reclamou disso em 03/12). Além de trocar o prompt guardado (feito no
   container), a gente conserta a frase na hora, para nenhum prompt velho desfazer o
   combinado. */
function corrigirPrompt(texto) {
  let t = String(texto || '');
  // a regra antiga (cômodo = quarto) sai fora
  t = t.replace(/^\s*\d+[.)]\s*.*c[ôo]modos?\s*n[ãa]o\s*[ée]\s*quarto.*$/gim, '');
  t = t.replace(/^\s*\d+[.)]\s*"?C[ôo]modos"?.*$/gim, '');
  // "no máximo 3 imóveis por mensagem" briga com o combinado do dono (UM por mensagem)
  t = t.replace(/^\s*\d+[.)]\s*.*no m[áa]ximo\s+3\s+im[óo]veis.*$/gim, '');
  // exemplos com "casa N quartos" passam a dizer cômodos (o mesmo número, outra palavra)
  t = t.replace(/((?:casa|apartamento|apto|kitnet)\s+)(\d+)\s*quartos?\b/gi, (m, a, n) => `${a}${n} cômodo${+n > 1 ? 's' : ''}`);
  // exemplos no formato "Cód. 068 – ..." ensinam o modelo a mostrar o código (nunca)
  t = t.replace(/^.*C[óo]d(?:igo)?\.?\s*\d{2,4}.*$/gim, '');
  // regras antigas que brigam com a honestidade do estoque ("nunca diga que não tem")
  t = t.replace(/^\s*\d+[.)]\s*.*n[ãa]o (diga|fale|conte|admita) (que )?n[ãa]o (temos|tem|existe|achou|h[áa]).*$/gim, '');
  t = t.replace(/^\s*\d+[.)]\s*.*(nunca|jamais).{0,40}n[ãa]o (diga|fale|admite|tem|temos|existe).*$/gim, '');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}
/* A regra do tamanho, sempre presente e acima de qualquer texto guardado no painel. */
const REGRA_COMODOS = `1. 📏 TAMANHO DO IMÓVEL
- O tamanho se fala em CÔMODOS, do jeito que o anúncio do site mostra: "4 CÔMODOS", "5 CÔMODOS", "1 CÔMODO".
- Escreva SEMPRE "N cômodos". NUNCA escreva "N quartos" para o tamanho do imóvel (quarto é dormitório).
- O campo "tipo" do resultado da busca já vem com o número certo ("casa 4 cômodos") — é ele que você usa.
- Se o cliente pediu N cômodos, mostre imóvel com N cômodos ou mais. Nunca mande um imóvel MENOR que o pedido.`;

/* A honestidade com o estoque — sempre presente e acima de qualquer texto guardado no painel. */
const REGRA_ESTOQUE = `2. 📦 HONESTIDADE COM O ESTOQUE
- O cliente pediu um bairro, um valor, um tamanho (cômodos), vagas, pet ou que fosse INDEPENDENTE (sem dividir água/luz com ninguém)? Confira o que REALMENTE existe e diga a verdade.
- Se não existe imóvel com o pedido, diga com sinceridade: "Não tenho casa nesse valor (nesse bairro, com N cômodos), mas tenho estas opções" — e mostre as opções como aproximação.
- NUNCA apresente um imóvel que não bate com o pedido como se batesse. Isso é errar na cara do cliente — ex. real: cliente pediu "casa independente que aceite cachorro" e a sugestão foi um quarto com ÁGUA E LUZ COMPARTILHADA pra 1 pessoa (21/12/2026). Leia a descrição inteira do anúncio antes de apresentar, não só os campos de filtro.
- Se a descrição do imóvel trouxer uma restrição que o cliente não mencionou (ex.: "aceita pet de porte PEQUENO" quando ele só disse "tenho cachorro", sem dizer o porte), não esconda isso: avise e pergunte ("esse aqui só aceita pet pequeno — o seu é desse porte?").
- Se não existe NADA com esses filtros, diga que não tem e ofereça avisar quando surgir (registrar_interessado) ou afrouxar algum filtro.
- Quando a busca trouxer o campo "aviso", ele diz o que NÃO existe: obedeça.`;

/* O cliente que não conhece a região (mudou pra cidade agora, "zona sul" genérico, "tanto
   faz o bairro") não tem como escolher um nome de bairro que nunca ouviu — e insistir nisso
   só trava a conversa (o dono viu o cliente receber uma lista de bairros pra escolher, sem
   saber qual era qual, em vez de já ver as casas). Sempre presente, acima do texto do painel. */
const REGRA_SEM_BAIRRO = `3. 🧭 CLIENTE QUE NÃO CONHECE A REGIÃO
- Se o cliente não sabe o bairro, não tem preferência, ou fala de forma ampla (ex.: "zona sul", "qualquer lugar", "não conheço a região"), NÃO pergunte um bairro específico e NUNCA mostre uma lista de bairros para ele escolher (ferramenta listar_bairros é só para seu uso interno — o cliente não tem como decidir entre nomes que nunca ouviu).
- Em vez disso, já busque (buscar_imoveis sem o campo bairro) com o que você sabe (valor, cômodos) e mostre a melhor opção direto.
- Quando a descrição do imóvel citar proximidade de estação de metrô/trem, avenida importante ou algum ponto de referência conhecido, destaque isso na sua frase de abertura — é o que ajuda quem não conhece a cidade a se localizar e decidir.`;

/* O dono viu a IA "chutar" uma sugestão sem nexo (um imóvel do nada) depois que um ATENDENTE
   (não ela) mandou manualmente uma mensagem com um menu numerado e o cliente respondeu só um
   número solto, sem explicar o quê. A IA via aquele menu como se fosse dela e, não reconhecendo
   as opções, inventava uma resposta em vez de perguntar. Sempre presente, prioridade máxima. */
const REGRA_MSG_HUMANA = `4. 🙋 MENSAGEM MARCADA COMO "[mensagem de um ATENDENTE HUMANO...]"
- Essa mensagem foi escrita por uma PESSOA da equipe pelo painel, não por você — pode ser um menu, uma pergunta ou um combinado que você não tem como saber o que significa (ex.: "escolha de 1 a 6", um nome de plano, um código interno).
- Se a resposta do cliente a essa mensagem for curta e solta (um número, "sim", "esse mesmo", uma letra) e você NÃO tiver certeza do que ela está escolhendo ou confirmando, NUNCA invente uma resposta nem chame buscar_imoveis no escuro — pergunte de volta com uma frase curta (ex.: "Pode confirmar o que você quis dizer? 😊") em vez de adivinhar.
- Só responda direto se o que o cliente disse já for claro por si só (ex.: "quero alugar uma casa de 2 cômodos"), mesmo vindo logo depois de uma mensagem de atendente.`;

/* "Se aparecer casa no Marilda, me avisa" → atendente: "avisamos sim" → a IA sugeriu uma casa À
   VENDA no Marilda pra quem queria ALUGAR (21/12). Pedido de aviso não é pedido de oferta agora. */
const REGRA_AVISAR = `5. 🔔 CLIENTE PEDIU PRA SER AVISADO ("me avisa se aparecer", "quando tiver me fala", "fico no aguardo")
- Isso NÃO é pedido pra mostrar imóvel agora. Responda curto confirmando que vai avisar (ex.: "Combinado! Assim que aparecer uma opção assim, te aviso por aqui 😊") e chame registrar_interessado com o que ele procura.
- Só mostre um imóvel nessa hora se ele bater com TUDO o que o cliente pediu na conversa: mesmo tipo de negócio (alugar x comprar), mesmo bairro e dentro do valor. Na dúvida, não mostre.
- Se a equipe JÁ respondeu que vai avisar, não repita a oferta nem invente novidade.`;

/* Perguntado "o imóvel não tem garagem, seria um problema pra você?", a cliente Mônica
   respondeu "Sim, estou à procura de um imóvel com garagem" — a frase INTEIRA confirma que
   É problema (ela quer garagem), mas a sugestão tratou o "Sim" isolado como "sem problema" e
   respondeu "Sem problema, Mônica! Vamos achar um com vaga" (29/12/2026). Sempre presente,
   prioridade máxima. */
const REGRA_RESPOSTA_SIM_NAO = `6. ✅/❌ RESPOSTA A UMA PERGUNTA DE "SIM OU NÃO"
- Quando você (ou um atendente) perguntou algo do tipo "seria um problema pra você?", "tudo bem assim?", "serve pra você?", "topa?", NÃO decida pelo "sim"/"não" isolado no começo da resposta do cliente: leia a frase INTEIRA, porque o resto costuma mudar ou até inverter o sentido dessa primeira palavra.
- Exemplo real: perguntado "o imóvel não tem garagem, seria um problema pra você?", o cliente respondeu "Sim, estou à procura de um imóvel com garagem" — isso CONFIRMA que É problema (ele quer garagem), não o contrário. Tratar isso como "sem problema" nega o que o cliente acabou de pedir.
- Regra prática: se o que vem depois do "sim"/"não", lido por inteiro, pede ou exige algo que essa primeira palavra pareceria negar, siga o que a frase INTEIRA diz.
- Na dúvida sobre o que o "sim"/"não" confirma, não assuma: pergunte de volta de um jeito curto e direto (ex.: "Então pra você é importante ter garagem, certo?").
- Nesse mesmo exemplo a sugestão também se contradisse: respondeu "Vamos achar um com vaga" (prometendo já ter uma busca em andamento) e, na mesma mensagem, perguntou alugar-ou-comprar + bairro + valor — ou seja, informação que falta ANTES de dar pra buscar qualquer coisa. NUNCA prometa "vamos achar"/"vou buscar"/"vou procurar" junto de perguntas que ainda faltam responder para poder buscar: primeiro pergunte o que falta (seguindo a ordem bairro → valor → cômodos), e só fale em achar/buscar depois de já ter o necessário ou no momento em que você de fato chamar buscar_imoveis.`;

/* O prompt final, na ordem em que a IA lê.
   As REGRAS DA IMOBILIÁRIA (o que o dono escreveu no painel) vêm PRIMEIRO e marcadas como
   prioridade. Antes elas iam no FIM, depois de ~40 linhas de regras genéricas do sistema — e o
   modelo acabava seguindo as genéricas, parecendo "esquecer" o que o dono tinha pedido.
   O bloco do CRM (documentos, taxas, regras) fecha o prompt, como referência, não como ordem. */
function systemPrompt(c, name, base = '') {
  const regras = (c.instrucoes || '').trim();
  const custom = (c.prompt_custom || '').trim();
  const corpo = custom ? corrigirPrompt(custom) : promptPadrao(c, name);
  const locacao = (documentoLocacao() || '').trim();
  const partes = [];
  if (regras) partes.push(`⚠️ REGRAS DA IMOBILIÁRIA — PRIORIDADE MÁXIMA. Valem acima de qualquer outra instrução deste prompt; havendo conflito, obedeça estas.\n\n${regras}`);
  partes.push(corpo);
  // Um bloco SÓ, numerado, em vez de 6 blocos separados cada um se dizendo "prioridade
  // máxima": quando tudo é "o mais importante", fica mais difícil pro modelo decidir qual
  // regra pesa mais numa situação que mistura duas delas. Aqui elas valem igual entre si
  // (nenhuma cancela a outra) e TODAS continuam abaixo só das REGRAS DA IMOBILIÁRIA acima
  // e acima de qualquer outro texto deste prompt (dez/2026).
  partes.push([`🚨 REGRAS CRÍTICAS — valem sempre, em qualquer conversa, acima de todo o resto deste prompt (menos as REGRAS DA IMOBILIÁRIA, se houver). Nenhuma delas é "mais importante" que as outras; se mais de uma se aplicar ao mesmo tempo, siga as duas. Na dúvida entre elas, pergunte ao cliente em vez de chutar.`,
    REGRA_COMODOS, REGRA_ESTOQUE, REGRA_SEM_BAIRRO, REGRA_MSG_HUMANA, REGRA_AVISAR, REGRA_RESPOSTA_SIM_NAO].join('\n\n'));
  if (c.estudo) partes.push(`🎓 COMO A EQUIPE DA IMOBILIÁRIA ATENDE — você estudou as conversas reais dos atendentes. Fale DESSE jeito (tom, frases, como explicam as coisas, o que perguntam e em que ordem). Mas as REGRAS DA IMOBILIÁRIA, as INFORMAÇÕES OFICIAIS e as regras deste prompt valem MAIS: se algo daqui contradisser elas (um valor, uma taxa, uma promessa), siga as oficiais. Nunca use daqui nome, telefone ou dado de cliente.\n${c.estudo.slice(0, 3500)}`);
  if (locacao) partes.push(`📋 DOCUMENTO OFICIAL DE LOCAÇÃO (você tem estes dados na ponta da língua — responda direto, com segurança, sem falar em "vou confirmar" nem "vou perguntar ao corretor", a não ser que o cliente pergunte algo que NÃO está aqui)\n${locacao}`);
  if (base) partes.push(`INFORMAÇÕES OFICIAIS DA IMOBILIÁRIA (use exatamente estes dados para documentos, taxas, contrato e regras)\n${base}`);
  else if (!locacao) partes.push(`As regras de locação não carregaram agora: para documentos, taxas e contrato, use chamar_corretor.`);
  if (regras) partes.push(`(Lembre-se: as REGRAS DA IMOBILIÁRIA no início deste prompt têm prioridade sobre qualquer regra em contrário aqui.)`);
  return partes.join('\n\n');
}

/* O prompt exato que vai para a IA — para o dono conferir, ajustar e guardar como arquivo. */
export async function previewPrompt(nome = 'Exemplo') {
  const c = cfg();
  const base = await conhecimento();
  const regras = (c.instrucoes || '').trim();
  const custom = (c.prompt_custom || '').trim();
  const corpo = custom ? corrigirPrompt(custom) : promptPadrao(c, nome);
  const completo = systemPrompt(c, nome, base);
  return {
    prompt: completo,
    partes: { regras, corpo, corpo_customizado: !!custom, tamanho_imoveis: REGRA_COMODOS, estoque: REGRA_ESTOQUE, informacoes: base },
    tamanhos: { regras: regras.length, corpo: corpo.length, informacoes: base.length, total: completo.length },
    contexto: { nome: c.nome, empresa: c.empresa, modelo: c.nuvem ? c.apiModel : c.model, agendar: c.agendar },
  };
}

function calendario() {
  const tz = getS('timezone') || 'America/Sao_Paulo', out = [];
  const f = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit' });
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  for (let k = 0; k < 14; k++) { const d = new Date(Date.now() + k * 86400e3); out.push(`${f.format(d).replace('.', '').replace(',', '')} = ${iso.format(d)}${k === 0 ? ' (hoje)' : k === 1 ? ' (amanhã)' : ''}`); }
  return out.join('\n');
}

/* ---------------- polimento da resposta ----------------
   Rede de segurança: mesmo que o modelo escorregue, o cliente não recebe textão, pedido de desculpas
   sem motivo, "sou uma assistente de texto", links falsos em markdown ou listas enormes. */
export const encurtar = (t, max = 650) => {
  t = String(t || '').trim(); if (t.length <= max) return t;
  // o link do anúncio é a referência do imóvel (o código é interno): ele nunca pode ser cortado,
  // senão a atendente perde a casa que acabou de mostrar
  const ref = (t.match(/https?:\/\/\S*\/site\/imovel\/\d{2,4}/i) || [])[0];
  const corte = t.slice(0, max);
  const fim = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('.\n'), corte.lastIndexOf('! '), corte.lastIndexOf('? '), corte.lastIndexOf('\n'));
  let out = (fim > 150 ? corte.slice(0, fim + 1) : corte).trim();
  if (ref && !out.includes(ref)) out = (out ? out + '\n' : '') + ref;
  return out;
};
const FRASES_PROIBIDAS = [
  /[^.!?\n]*desculp[ae]\w*[^.!?\n]*(confus|frustra|anterior|engano|mal-entendido)[^.!?\n]*[.!?]?/gi,
  /[^.!?\n]*(sou|como) (uma |um )?(assistente|atendente) virtual[^.!?\n]*(texto|\bia\b|intelig)[^.!?\n]*[.!?]?/gi,
  /[^.!?\n]*(baseada|baseado) em texto[^.!?\n]*[.!?]?/gi,
  /[^.!?\n]*n[ãa]o (posso|consigo|tenho como) (te )?(enviar|mandar|fornecer|compartilhar|mostrar)[^.!?\n]*(foto|imagem|link)[^.!?\n]*[.!?]?/gi,
  /[^.!?\n]*\b(sou|como) uma? (intelig[êe]ncia artificial|ia\b|modelo de linguagem)[^.!?\n]*[.!?]?/gi,
  // rede de segurança: mesmo que o modelo ignore a instrução e cite por nome a tecnologia
  // por trás (o provedor na nuvem muda e pode até ser rebatizado "claude-sonnet-5-5" sem
  // ser a Anthropic de verdade) — o cliente NUNCA pode ver esse nome na resposta.
  /[^.!?\n]*\b(claude|anthropic|chatgpt|gpt-?\d|open ?ai|gemini|minimax|deepseek|qwen|llama|mistral|copilot)\b[^.!?\n]*[.!?]?/gi
];
function limitarLista(t, max = 3) {
  // corta itens de lista além do 3º (numerada "1." ou com marcador), junto com as sublinhas de cada item
  const linhas = t.split('\n'), out = []; let itens = 0, pulando = false;
  for (const l of linhas) {
    const item = /^\s*(\d+[.)]|[•\-*])\s+\S/.test(l) && !/^\s{2,}[-*]/.test(l);
    const sub = /^\s{2,}\S/.test(l) || /^\s*[-*]\s*\*?(Endere|Bairro|Valor|Pre[çc]o|Tipo|Descri|Caracter|Aceita|Fotos)/i.test(l);
    if (item && !sub) { itens++; pulando = itens > max; if (!pulando) out.push(l); continue; }
    if (pulando && (sub || !l.trim())) continue;
    if (pulando && l.trim()) pulando = false;
    out.push(l);
  }
  return out.join('\n');
}
const NARRACAO = /(^\s*(?:claro|ok|certo|tudo bem|beleza|perfeito)?[,!.]?\s*|[.!?\n]\s*)(vou (te )?(tentar|buscar|procurar|verificar|checar|consultar|pesquisar|começar)|estou (buscando|procurando|verificando)|deixa eu (buscar|procurar|ver))[^.!?\n]*[.!?]?/gi;
/* O gateway da IA na nuvem às vezes devolve a chamada de ferramenta como TEXTO:
   "]<]minimax[>[<tool_call>]<]minimax[>[<invoke name="registrar_interessado">]..."
   (com caractere de largura zero no meio). Em 01/12 a IA mandou isso puro no
   WhatsApp, duas vezes. Duas Defesas:
     1) quando dá para ler a chamada, ela vira uma chamada de verdade (a IA faz o
        que pretendia: registrar o cliente, buscar imóveis);
     2) quando não dá, o lixo é descartado e o cliente recebe a resposta de reserva. */
const ZW = /[\u200B\u200D\u2060\uFEFF]/g;
const RE_INVOKE = /<\s*invoke\s+name\s*=\s*["']([^"']+)["']\s*>/i;
const RE_PARAM = /<\s*([a-zA-Z_][\w-]*)\s*>([\s\S]*?)<\s*\/\s*\1\s*>/g;
export function toolCallDoTexto(t) {
  // tira o ruído do protocolo: "]<]minimax[>[<" e os colchetes soltos
  const s = String(t || '').replace(ZW, '')
    .replace(/\]\s*\[/g, ' ').replace(/\[/g, ' ').replace(/\]/g, ' ');
  const m = s.match(RE_INVOKE);
  if (!m) return null;
  const depois = s.slice(m.index + m[0].length);
  const args = {}; let a;
  RE_PARAM.lastIndex = 0;
  while ((a = RE_PARAM.exec(depois))) {
    const chave = a[1].toLowerCase();
    if (['tool_call', 'invoke', 'minimax', 'parameters', 'arguments', 'function', 'function_call'].includes(chave)) continue;
    args[chave] = a[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // a última tag costuma vir cortada (o gateway truncou): pega o que sobrou
  const ult = depois.match(/<\s*([a-zA-Z_][\w-]*)\s*>([^<]{1,400})$/);
  if (ult && !args[ult[1].toLowerCase()]) args[ult[1].toLowerCase()] = ult[2].trim();
  for (const k of Object.keys(args)) if (!args[k]) delete args[k];
  return { nome: m[1], args };
}
const MARCA_TOOL = /minimax\[>|tool_call/i;
export function limparLixoTool(s) {
  let t = String(s || '').replace(ZW, '');
  if (!MARCA_TOOL.test(t)) return t;
  // era protocolo de ferramenta, não conversa: não sobra nada para o cliente
  return '';
}
export function polir(s, nome = '', meio = false) {
  let t = limparLixoTool(String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, ''));
  if (nome) t = t.replace(new RegExp(`^(\\s*(?:claro|oi|olá|ola|certo|ok|perfeito|beleza|ótimo|otimo|entendi|que bom)),?\\s+${nome}\\s*([!,.])`, 'i'), '$1$2');   // "Claro, Estela!" (o cliente não é a Estela)
  t = t.replace(/\[mensagem (de um ATENDENTE HUMANO|de divulga[çc][ãa]o)[^\]]*\]\s*:?\s*/gi, '');   // a marca que o histórico põe nas falas que não são da IA — o modelo às vezes copia o formato
  t = t.replace(/^\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{5,}\s*:\s*/, '');                 // lixo tipo "ANTEMOENTO:" no começo
  t = t.replace(/!?\[!?\[?[^\]]*\]?\((https?:\/\/[^)\s]+)\)\]?/g, '$1');      // [![img](http...)] → só o link
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$2');           // [texto](http...) → só o link
  t = t.replace(/\[([^\]]+)\]\(([^)]*)\)/g, '$1');                         // [Enviar Fotos](016) → texto
  t = t.replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/__(.+?)__/g, '$1');
  for (const re of FRASES_PROIBIDAS) t = t.replace(re, ' ');
  t = t.replace(/[^.!?\n]*\b(pix|chave|dados banc[áa]rios|conta banc[áa]ria|ag[êe]ncia e conta)\b[^.!?\n]*[.!?]?/gi, m => /corretor|equipe|financeiro|finan[çc]as/i.test(m) ? m : ' ');
  if (nome) t = t.replace(new RegExp(`\\b(olá|ola|oi|claro|certo|ok|perfeito|ótimo|otimo|beleza|entendi|obrigad[oa]|sim|não|nao)\\b,?\\s+${nome}\\s*([!?,.])`, 'gi'), '$1$2').replace(new RegExp(`,\\s*${nome}\\s*([!?])`, 'g'), '$1');   // cliente chamado de "Estela" (só no vocativo)
  t = t.replace(/,\s*([!?.])/g, '$1');
  if (NARRACAO.test(t)) { const sem = t.replace(NARRACAO, (m, g1) => /^\s*[a-zà-ú]/i.test(g1) ? g1.trim().replace(/[,.!]*$/, '! ') : g1).trim(); if (sem.length > 25) t = sem; }
  NARRACAO.lastIndex = 0;
  if (meio) t = t.replace(/^\s*(olá|oi|ola)[^!.?\n]{0,25}[!,.]\s*(tudo bem\??\s*)?/i, '');   // não repetir "Olá Carlos" a cada mensagem
  t = t.replace(/^\s*[-*•]?\s*\*?(fotos?|imagens?)\*?\s*:\s*(enviar fotos?|ver fotos?|dispon[íi]ve(l|is))?\s*$/gim, '');   // "- Fotos: Enviar Fotos"
  // a IA não deve despejar o anúncio do site no cliente: se a mensagem carrega o texto cru
  // (metragem, "descrição:", "aceita proposta", telefone), corta e deixa só as linhas de imóvel.
  // EXCEÇÃO: o link do anúncio do imóvel (site/imovel/XXX) é o que permite ao sistema
  // achar o imóvel depois que o cliente pede as fotos — ele nunca some.
  t = t.split('\n').filter(l => {
    const b = l.toLowerCase();
    if (/descri[çc][ãa]o\s*:/.test(b)) return false;
    if (/aceita\s+(proposta|negocia)/.test(b)) return false;
    if (/\/site\/imovel\/\d{2,4}/i.test(l)) return true;
    if (/(whatsapp|\(\d{2}\)\s*\d{4,5}|\b\d{5}[- ]?\d{3,4}\b|https?:\/\/)/.test(l)) return false;
    if (/^\s*[-*•]?\s*(c[óo]d\.?|c[óo]digo)\s*\d{2,4}\s*[:–-]?\s*$/i.test(l)) return false;   // linha só com código
    return true;
  }).join('\n');
  t = limitarLista(t);
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^[ \t,.;]+/gm, '').replace(/ {2,}/g, ' ').trim();
  t = t.replace(/^(no entanto|porém|mas),?\s*/i, '');
  if (t) t = t[0].toUpperCase() + t.slice(1);
  return encurtar(t);
}

// semelhança simples entre dois textos (palavras em comum), para detectar resposta repetida
const parecido = (a, b) => { const w = s => new Set(sa(s).match(/[a-z0-9]{3,}/g) || []); const A = w(a), B = w(b); if (!A.size || !B.size) return 0; let n = 0; for (const x of A) if (B.has(x)) n++; return n / Math.min(A.size, B.size); };
/* ---------------- entendendo o pedido (sem depender da IA) ---------------- */
const sa = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let BAIRROS = { at: 0, lista: [] };
async function bairrosConhecidos() {
  if (Date.now() - BAIRROS.at < 30 * 60e3 && BAIRROS.lista.length) return BAIRROS.lista;
  try { const d = await crm('ia_bairros', {}); const arr = Array.isArray(d) ? d : (Object.values(d || {}).find(Array.isArray) || []);
    BAIRROS = { at: Date.now(), lista: [...new Set(arr.map(x => typeof x === 'string' ? x : x?.bairro || x?.nome).filter(Boolean))] }; } catch { BAIRROS.at = Date.now() - 25 * 60e3; }
  return BAIRROS.lista;
}
const INTENCAO_IMOVEL = /\b(casa|casas|apto|apartamento|ap\b|kit|kitnet|kitinete|quitinete|sobrado|im[oó]ve(l|is)|alug|loca[çcr]|compr|vend|quarto|c[oô]modo|sal[aã]o|salinha|sala comercial|ponto comercial|loja|galp[aã]o|terreno|edicula|ed[ií]cula)/i;
const PEDE_FOTO = /\b(foto|fotos|imagem|imagens|v[íi]deo|link|ver (a|as|essa|essas|ela|elas|o|os|esse|esses|melhor)|quero ver|mostra|manda (a|as|o|os)?\s*(foto|imagem|link))/i;
// "não tenho foto nem o link", "perdi o anúncio", "tô sem foto": isso NÃO é pedido de foto.
// Antes o PEDE_FOTO casava "foto"/"link" nessas frases, a IA pulava as perguntas de bairro/valor
// e jogava as fotos de um imóvel qualquer no cliente (dono viu em 15/12).
const NEGA_LINK = t => /\b(n[ãa]o|nem)\b[^.?!]{0,30}\b(tenho|tem|sei|achei|acho|lembro|salvei|guardei|consigo|encontro|vi)\b[^.?!]{0,35}\b(link|foto|fotos|c[óo]digo|an[úu]ncio|print)\b/i.test(t)
  || /\b(sem|nem)\s+(o\s+|a\s+)?(link|foto|fotos|c[óo]digo|print)\b/i.test(t)
  || /\b(perdi|apaguei|sumiu|n[ãa]o acho mais)\b[^.?!]{0,25}\b(link|an[úu]ncio|foto|post)\b/i.test(t);
const pedeFoto = t => PEDE_FOTO.test(t) && !NEGA_LINK(t);

/* ---------------- o que já sabemos do cliente (sem depender da IA) ----------------
   Serve para decidir se a IA tem dados suficientes para BUSCAR ou se ainda precisa perguntar.
   Sem isso, a IA jogava um imóvel na cara de quem só tinha dito "quero alugar" — e o
   proprietário reclamou: ela não conversou, só listou.
   O bairro é conferido contra a lista real de bairros do CRM: chute por regex errava
   ("quero alugar" era lido como o bairro "alugar"). */
async function perfilCliente(falas, extra = {}) {
  const t = sa(falas);
  const querAlugar = /\balug\w*|\bloca(r|cao)?\b/.test(t);
  const querComprar = /\bcompr\w*|\bvenda(r)?\b|\bvender\b|\ba vista\b|\bfinanc\w*/.test(t);
  const f = await extrairFiltros(falas, extra).catch(() => ({}));
  const bairro = f.bairro || null;
  const valor = f.preco_max || null;
  // o tamanho que a pessoa falou: "N cômodos" (unidade do anúncio) ou "N quartos" (dormitórios)
  const pedido = falaDeComodos(falas, extra);
  const comodos = pedido.comodos ?? pedido.dormitorios ?? null;
  const pet = /cachorro|gato|pet|animal|caes/.test(t);
  const vaga = /vaga|garagem|estacionamento/.test(t);
  const comercial = /salao|sala |loja|galpao|ponto comercial/.test(t);
  const filtros = [bairro, valor, comodos].filter(Boolean).length;
  // o dono pediu a ordem certa: bairro → VALOR MÁXIMO → cômodos. Só busca quando tiver os três.
  // (com menos que isso a IA mostrava imóveis que não eram do estilo do cliente)
  // "tanto faz o bairro", "qualquer lugar", "sem preferência": conta como bairro respondido
  // (busca em todos). Antes a IA perguntava o bairro de novo para sempre (15/12).
  const semBairro = !bairro && SEM_BAIRRO.test(t);
  const temBairro = !!bairro || semBairro, temValor = !!valor, temComodos = !!comodos;
  const falta = [];
  if (!temBairro) falta.push('bairro');
  if (!temValor) falta.push('valor máximo');
  if (!temComodos) falta.push('cômodos');
  return {
    finalidade: querAlugar && !querComprar ? 'aluguel' : querComprar && !querAlugar ? 'venda' : null,
    bairro, semBairro, valor, comodos, pet, vaga, comercial, filtros,
    temBairro, temValor, temComodos, falta,
    // "pronto para buscar" = finalidade + bairro + cômodos + valor máximo
    pronto: (querAlugar || querComprar) && temBairro && temComodos && temValor,
  };
}
const SEM_BAIRRO = /\b(tanto faz|qualquer (um|uma|bairro|lugar|regiao|canto)|nao tenho (bairro|preferencia|regiao)|sem preferencia|nao (tenho )?prefer|onde (tiver|for|voce tiver)|pode ser (em )?qualquer|todos os bairros|nao importa (o bairro|a regiao|onde|o lugar)|nao faz diferenca|qualquer um serve|em qualquer|zona (sul|norte|leste|oeste|central)|regiao toda|toda (a )?regiao|aqui da regiao|nao conhe[çc]o (a regiao|os bairros|a cidade|aqui)|sou de fora|to chegando (agora|em sp|na cidade)|nao sei (os bairros|essa regiao|bem a regiao|nem os bairros)|mudando (pra|para) (sp|são paulo|a cidade)|nunca morei (aqui|em sp|nessa regiao))\b/;
// a pessoa só cumprimentou: cumprimimos e perguntamos o que ela procura
const SO_CUMPRIMENTO = /^(oi|ol[áa]|opa|e a[íi]|oi[íi]|bom dia|boa tarde|boa noite|hey|hello|salve|tudo bem|td bem|eae|e aeh)\b[\s!,.?]*$/i;
export async function extrairFiltros(texto, extra = {}) {
  const t = sa(texto), f = {};
  if (/alug|locar|locacao|aluguel/.test(t)) f.finalidade = 'aluguel'; else if (/compr|venda|vender|a vista|financ/.test(t)) f.finalidade = 'venda';
  if (/sal[aã]o|loja|comercial|galp|ponto/.test(t)) f.uso = 'comercial';
  // vale a ÚLTIMA menção: o cliente pode se corrigir ("até 2.000, não, até 1.500")
  /* TAMANHO: "N cômodos" é a unidade do ANÚNCIO (o site diz "4 CÔMODOS" = 2 dormitórios
     + sala + cozinha); "N quartos" é dormitório, que é o filtro do CRM.
     Guardamos os dois números: o `quartos_min` vira o piso do CRM e `comodos`/
     `dormitorios` dizem o que a pessoa pediu (para a IA falar no mesmo idioma). */
  const pedido = falaDeComodos(texto, extra);
  if (pedido.comodos != null) { f.comodos = pedido.comodos; f.quartos_min = Math.max(1, pedido.comodos - 2); }
  else if (pedido.dormitorios != null) { f.dormitorios = pedido.dormitorios; f.quartos_min = pedido.dormitorios; }
  // VALOR: vale a menção mais recente. O cliente pode se corrigir ("até 2.000, não, até 1.500").
  let preco = null, precoPos = -1;
  const marcaPreco = (n, pos) => { if (n >= 200 && pos > precoPos) { preco = n; precoPos = pos; } };
  for (const p of t.matchAll(/(ate|maximo|no maximo|menos|por|uns|pagar|pago|pagando|tenho|valor|preco|pre[çc]o|aluguel|locacao|r\$)\s*(de|em|e|ate|at[eé]|:)?\s*r?\$?\s*(\d[\d.,]*)\s*(mil|k)?/g)) {
    let n = Number(p[3].replace(/\.(?=\d{3})/g, '').replace(',', '.'));
    if (p[4]) n *= 1000;
    marcaPreco(n, p.index);
  }
  // "2 mil" / "1500 reais" / "1500 por mês" — o valor vem antes da palavra
  for (const p of t.matchAll(/(\d[\d.,]*)\s*(mil\b|reais?\b|por\s+m[eê]s\b)/g)) {
    let n = Number(p[1].replace(/\.(?=\d{3})/g, '').replace(',', '.'));
    if (p[2].startsWith('mil')) n *= 1000;
    marcaPreco(n, p.index);
  }
  // RESPOSTA SOLTA: quando perguntamos "até quanto?", o cliente responde só o número ("1500", "2.500")
  // ou o número seguido de mais coisa ("1500 e 3 cômodos"). Sem isto a IA perguntava o valor de novo, infinitamente.
  {
    let off = 0;
    for (const linha of t.split('\n')) {
      const i = off; off += linha.length + 1;         // posição da linha no texto
      const cab = linha.trim().match(/^(?:r\$\s*)?(\d[\d.,]*)\s*(?:reais?\b|por\s+m[eê]s\b|e\b|,|!|\?|$)/);
      if (cab) {
        const n = Number(cab[1].replace(/\.(?=\d{3})/g, '').replace(',', '.'));
        marcaPreco(n, i);                              // a fala mais recente manda
      }
    }
  }
  if (preco) f.preco_max = preco;
  // VAGAS: "2 vagas", "com uma vaga de garagem" — o filtro também é do cliente
  { const vg = t.match(/(\d{1,2})\s*(vagas?|garagens?|garagem|lugares? de carro|carros?)/);
    if (vg) f.vagas_min = +vg[1]; }
  if (/cachorro|gato|pet|animal/.test(t)) f.aceita_pets = true;
  // BAIRRO: vale a menção mais recente (o cliente pode mudar de ideia: "quero no X" ... depois "ah, mas lá na verdade é no Y")
  const bs = await bairrosConhecidos();
  let achado = null, achadoPos = -1;
  for (const b of bs) {
    const n = sa(b).replace(/^(jardim|jd\.?|vila|parque|chacara|recanto)\s+/, '');
    if (n.length < 4) continue;
    const pos = t.lastIndexOf(n);
    if (pos > achadoPos) { achado = b; achadoPos = pos; }
  }
  if (achado) f.bairro = achado;
  return f;
}
// a última lista mostrada pelo sistema. O código do imóvel NÃO aparece para o cliente
// (é interno), então a lista é reconhecida pelo link do site — que sempre vai junto.
const ultimaLista = h => [...h].reverse().find(m => m.role === 'assistant'
  && (/\/site\/imovel\/\d{2,4}/i.test(m.content || '') || /c[óo]d\.?\s*\d{2,4}[^\n]*r\$/i.test(m.content || '')))?.content || '';
// extrai {codigo, valor} da lista mostrada — aceita o link do site e o formato antigo
function itensDaLista(lista) {
  const s = String(lista || ''), out = [];
  for (const m of s.matchAll(/r\$\s*([\d.]+)[\s\S]*?\/site\/imovel\/(\d{2,4})/gi)) out.push({ cod: m[2], v: Number(m[1].replace(/\./g, '')) });
  if (out.length) return out;
  for (const m of s.matchAll(/c[óo]d(?:igo)?\.?\s*(\d{2,4})[^\n]*?r\$\s*([\d.]+)/gi)) out.push({ cod: m[1], v: Number(m[2].replace(/\./g, '')) });
  return out;
}
// "a primeira", "a segunda", "a mais barata", "a mais cara" → código na última lista que a atendente mostrou
function escolhaNaLista(fala, lista) {
  const f = sa(fala), itens = itensDaLista(lista);
  if (!itens.length) return null;
  if (/mais barat|menor (valor|preco)|mais em conta/.test(f)) return itens.reduce((a, b) => b.v < a.v ? b : a).cod;
  if (/mais car|maior (valor|preco)/.test(f)) return itens.reduce((a, b) => b.v > a.v ? b : a).cod;
  const ord = [/\bprimeir|\b1[ªao]/, /\bsegund|\b2[ªao]/, /\bterceir|\b3[ªao]/].findIndex(re => re.test(f));
  if (ord >= 0 && itens[ord]) return itens[ord].cod;
  if (/ultim/.test(f)) return itens[itens.length - 1].cod;
  return null;
}
// códigos citados pela atendente ("Cód. 068", "imóvel 068", link do site) e, na fala do
// cliente, também "o 068". O link é o que permite achar o imóvel depois que o código some.
const codigosAtendente = s => [...String(s || '').matchAll(/c[óo]d(?:igo)?\.?\s*(\d{2,4})|(?:im[óo]vel|casa|apartamento|apto|kitnet|sal[ãa]o|sala|terreno|sobrado)\s+(?:c[óo]d\.?\s*)?(\d{3})\b|\/imovel\/(\d{2,4})/gi)].map(m => m[1] || m[2] || m[3]);
// "1.500" NÃO é o código 500: o número não pode estar grudado em separador de milhar
const codigosCliente = s => [...codigosAtendente(s), ...[...String(s || '').replace(/r\$\s*[\d.,]+/gi, '').matchAll(/(?<![\d.,])(0\d{2}|\d{3})(?![\d.,])/g)].map(m => m[1])];
/* O CÓDIGO DO ANÚNCIO: o link do site (".../site/imovel/012"), "cód. 012", "casa 012".
   Aqui só entram as formas inequívocas — um número solto ("sala 500") NÃO é código,
   porque mostrar a casa errada é pior do que pedir o link de novo. */
const codigoDoAnuncio = s => {
  const t = String(s || '');
  let m = t.match(/\/imovel\/(\d{2,4})\b/i); if (m) return m[1];
  m = t.match(/c[óo]d(?:igo)?\.?\s*[:\-]?\s*(\d{2,4})\b/i); if (m) return m[1];
  m = t.match(/(?<!minha\s)(?<!meu\s)(?<!minho\s)(?:im[óo]vel|casa|apartamento|apto|kitnet|an[úu]ncio)\s+(?:n[ºo°]\s*)?(?:c[óo]d(?:igo)?\.?\s*)?(\d{3})\b/i); if (m) return m[1];
  return null;
};

/* ---------------- FOTO DO IMÓVEL ----------------
   O dono tem clientes que já sabem qual casa querem (viram o anúncio no Facebook) e
   mandam a FOTO da casa, ou só descrevem. A IA tem que olhar a foto, achar o imóvel
   CERTO e — principalmente — nunca errar na frente do cliente:
     · foto ilegível/IA sem visão  → ela DIZ que não conseguiu e pede o link do anúncio;
     · link/código no texto       → manda a ficha daquele imóvel, e só dele;
     · foto com bairro/valor/etc. → procura no CRM e pergunta "é essa?" (não afirma);
     · nunca mistura dados de imóveis diferentes nem inventa o que não viu. */
// NOT LIKE 'audio/%': a tabela "media" também guarda os áudios que o cliente manda (pro
// painel poder tocar), mas esses não são foto — não entram na análise visual.
// NOT EXISTS (inbox depois da foto): a foto só é "pendente" se for mesmo a ÚLTIMA coisa
// que aconteceu na conversa. Sem isso, uma foto que NUNCA foi processada (ex.: o cliente
// mandou um comprovante de renda e um ATENDENTE HUMANO respondeu direto, sem clicar em
// "Gerar sugestão") ficava com visto=0 pra sempre — e dias depois, quando o cliente já
// estava falando de outra coisa (seu nome, outra dúvida), a IA voltava a essa foto velha
// e respondia "recebi sua foto" do nada, parecendo burra. Assim que QUALQUER mensagem
// (do cliente ou do atendente) acontece depois da foto, ela deixa de ser "pendente".
const fotoPendente = (iid, phone) => q1(`SELECT m.* FROM media m
  WHERE m.instance_id=? AND m.phone=? AND m.visto=0 AND m.mimetype NOT LIKE 'audio/%'
    AND NOT EXISTS (SELECT 1 FROM inbox i WHERE i.instance_id=m.instance_id AND i.phone=m.phone AND i.ts > m.ts)
  ORDER BY m.ts DESC LIMIT 1`, iid, phone);
const tipoDoImovel = i => { const t = semEnfeite(i.titulo || i.descricao || '').toLowerCase();
  return /terreno/.test(t) ? 'terreno' : /apart|apto/.test(t) ? 'apartamento' : /kit/.test(t) ? 'kitnet' : /sobrado/.test(t) ? 'sobrado' : /sal[ãa]o|galp|loja|sala/.test(t) ? 'comercial' : 'casa'; };
// a linha do imóvel para o cliente (tipo, bairro, valor, descrição do anúncio e o link do site)
function linhaImovel(im) {
  const site = blocoSite(im);
  if (site) return '\n' + site;
  const base = `${im.tipo || 'imóvel'}${im.bairro ? ` no ${im.bairro}` : ''} — ${im.valor || 'consultar valor'}`;
  const d = String(im.descricao || im.resumo || '').trim();
  let desc = d;
  if (desc.length > 420) { const c = desc.slice(0, 420); const fim = Math.max(c.lastIndexOf('. '), c.lastIndexOf('! '), c.lastIndexOf('? ')); desc = (fim > 120 ? c.slice(0, fim + 1) : c).trim() + '…'; }
  const link = im.link || linkImovel(im.codigo);
  return `${base}. ${desc}${link ? `\n${link}` : ''}`;
}
const fotoResposta = (texto, extra = {}) => ({ text: texto, bruto: '', trace: [{ ferramenta: 'foto_imovel', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null, ...extra });

/* ---------- TRAVA DE CONSISTÊNCIA: "não podemos falar coisa com coisa" ----------
   O dono foi enfático: "NÃO PODEMOS ERRAR NA FRENTE DOS CLIENTES, NÃO PODEMOS FALAR
   COISA COM COISA, NÃO PODEMOS INVENTAR". A IA escreve a frase de abertura e a pergunta,
   mas os DADOS do imóvel têm que ser os do registro — se ela disser "3 cômodos" para uma
   casa de 4 (ou "R$ 900" para uma de R$ 1.200), a mensagem inteira é refeita pelo
   sistema, que não tem como errar o número. */
function travaConsistencia(texto, imoveis) {
  const im = (imoveis || []).filter(Boolean)[0];
  if (!im || !texto) return texto;
  // a frase honesta ("Não tenho imóvel com 3 cômodos até R$ 900") fala do PEDIDO do
  // cliente, não do imóvel — não é contradição, é a honestidade que o dono pediu
  if (/n[aã]o (tenho|im[óo]vel)|mas tenho estas/i.test(texto)) return texto;
  // a descrição do SITE é o anúncio oficial: ela não é "a IA falando", não entra na conferência
  const original = texto;
  for (const i of imoveis || []) if (i?.descricao_site) texto = String(texto).split(i.descricao_site).join(' ');
  const comodos = Number(im.comodos || 0), dorm = Number(im.dormitorios || 0), vagas = Number(im.vagas || 0);
  const valor = Number(String(im.valor || '').replace(/[^\d.,]/g, '').replace(',', '.')) || 0;
  const erros = [];
  for (const m of String(texto).matchAll(/(\d{1,2})\s*c[ôo]modos?\b/gi)) { const n = +m[1]; if (comodos && n !== comodos) erros.push(`${n} cômodos (o imóvel tem ${comodos})`); }
  for (const m of String(texto).matchAll(/(\d{1,2})\s*(?:dormit[óo]rios?|quartos?)\b/gi)) { const n = +m[1]; if (dorm && n !== dorm) erros.push(`${n} dormitórios (o imóvel tem ${dorm})`); }
  for (const m of String(texto).matchAll(/(\d{1,2})\s*vagas?\b/gi)) { const n = +m[1]; if (vagas && n !== vagas) erros.push(`${n} vagas (o imóvel tem ${vagas})`); }
  for (const m of String(texto).matchAll(/R\$\s*([\d.]{1,3}(?:\.\d{3})*(?:,\d{2})?|\d{2,})/gi)) {
    // "até R$ 1.500" é o limite do CLIENTE, não o preço do imóvel
    const antes = String(texto).slice(Math.max(0, m.index - 8), m.index).toLowerCase();
    if (/\b(até|ate|maximo|max)\b/.test(antes)) continue;
    const n = Number(String(m[1]).replace(/\./g, '').replace(',', '.')) || 0;
    if (valor && n && Math.abs(n - valor) > 1) erros.push(`R$ ${n} (o imóvel custa ${im.valor})`);
  }
  if (!erros.length) return original;
  log('warn', 'ia', `Resposta reescrita: a IA falou ${erros.join('; ')} — o sistema refez com os dados do imóvel`);
  const certo = linhaImovel(im);
  return `Achei um imóvel bem no seu estilo 😊\n${certo}\nQuer ver as fotos?`;
}
/* Trava para a conversa que JÁ está sobre um imóvel (o cliente perguntou "quantos cômodos
   essa casa tem?"): a IA pode responder de memória e errar o número. Aqui a ficha do
   imóvel é conferida e a resposta é refeita com os dadoscertainos. */
async function travaImoveilDiscutido(texto, ctx) {
  const cod = imovelEmDiscusao(ctx);
  if (!cod || !texto) return texto;
  if (!/c[ôo]mod|dormit|quarto|vaga|R\$/i.test(texto)) return texto;
  const d = await crm('ia_detalhe_imovel', { p_codigo: String(cod) }).catch(() => null);
  if (!d?.imovel) return texto;
  const im = enxuto(d.imovel, false);
  return travaConsistencia(texto, [im]);
}

async function fluxoFoto(ctx, c) {
  const m = ctx.media; if (!m) return null;
  let b64 = '';
  try { b64 = fs.readFileSync(arquivoDaMidia(m)).toString('base64'); } catch {}
  if (!b64) return null;
  const v = await descreverFoto(b64, m.mimetype, { cfg: c }).catch(e => ({ ok: false, motivo: e.message }));
  try { run('UPDATE media SET visto=1, descricao=?, filtros=? WHERE id=?', v.ok ? String(v.texto || '') : 'não consegui ler a foto: ' + String(v.motivo || ''), v.ok ? JSON.stringify(v.filtros || {}) : '', m.id); } catch {}
  ctx.foto = v.ok ? v : null;
  if (!v.ok) {
    log('warn', 'ia', `Foto de ${ctx.phone} não pôde ser lida: ${v.motivo}`);
    return fotoResposta('Recebi sua foto, mas não consegui olhar ela aqui 😕 Me manda o link do anúncio (ou escreve o bairro e o valor) que eu te mostro a casa certinha.');
  }
  const filtros = v.filtros || {};
  /* 1) o cliente mandou o link/código do anúncio: vale mais que a foto */
  const cod = codigosCliente(ctx.ultimo)[0];
  if (cod) {
    const d = await crm('ia_detalhe_imovel', { p_codigo: cod }).catch(() => null);
    if (d?.imovel) {
      const im = enxuto(d.imovel, true);
      ctx.imovelContexto = String(im.codigo || cod); ctx.vistos.push(im.codigo);
      try { if (ctx.iid) saveConv(ctx.iid, ctx.phone, { imovel: String(im.codigo || cod) }); } catch {}
      return fotoResposta(`Recebi a foto e o link — este aqui é o imóvel do anúncio que você mandou:\n${linhaImovel(im)}\nÉ essa a casa que você viu?`);
    }
  }
  /* 2) a foto mostrou o suficiente para procurar? (bairro/valor/tipo/tamanho) */
  const temFiltro = !!(filtros.bairro || filtros.valor || filtros.comodos || filtros.tipo);
  if (!temFiltro) {
    const oq = v.texto ? `Pela foto eu vejo ${v.texto}.` : '';
    return fotoResposta(`${oq}Mas por foto não dá para saber qual é a casa, pode ser várias com essa cara 😅 Me manda o link do anúncio (ou o bairro e o valor) que eu te passo a ficha certinha.`);
  }
  /* 3) procura no CRM com o que a foto mostrou */
  let d = null;
  try {
    d = await crm('ia_buscar_imoveis', {
      p_finalidade: null, p_uso: filtros.tipo === 'comercial' ? 'comercial' : (filtros.tipo ? 'residencial' : null),
      p_bairro: filtros.bairro || null, p_preco_max: filtros.valor || null, p_quartos_min: null, p_vagas_min: null, p_limite: 12 });
  } catch (e) { log('warn', 'ia', `Busca por foto falhou: ${e.message}`); }
  const cands = Array.isArray(d?.imoveis) ? d.imoveis : [];
  if (!cands.length) {
    const oq = v.texto ? `Pela foto eu vejo ${v.texto}.` : '';
    return fotoResposta(`${oq}Mas essa casa não está no meu sistema no momento 😕 Me manda o link do anúncio que eu te passo a ficha certinha (ou te aviso quando entrar algo parecido).`);
  }
  /* 4) qual deles é o da foto? (pontuação: o que bate com o que SE VÊ) */
  const pontua = i => {
    let p = 0;
    if (filtros.tipo) { if (tipoDoImovel(i) === filtros.tipo) p += 3; else p -= 1; }
    if (filtros.comodos) { const cc = comodosDoAnuncio(i); if (cc === filtros.comodos) p += 4; else if (cc) p -= Math.min(2, Math.abs(cc - filtros.comodos)); }
    if (filtros.vagas) { if (Number(i.vagas || 0) >= filtros.vagas) p += 1; }
    if (filtros.bairro) { if (mesmoBairro(i, filtros.bairro)) p += 4; else p -= 2; }
    if (filtros.valor) { const vv = valorNumero(i, i.finalidade); if (vv != null && vv <= filtros.valor) p += 2; else if (vv != null) p -= 2; }
    return p;
  };
  const rank = cands.map(i => ({ i, p: pontua(i) })).sort((x, y) => y.p - x.p);
  const melhor = rank[0], empate = rank[1] && rank[1].p === melhor.p;
  if (melhor.p <= 0) {
    return fotoResposta(`Recebi sua foto! ${v.texto ? `Dela eu vejo ${v.texto}. ` : ''}Não consegui identificar com certeza qual imóvel é — e prefiro te confirmar do que te mostrar a casa errada 😅 Me manda o link do anúncio que eu te passo a ficha certinha.`);
  }
  const im = enxuto(melhor.i, false);
  ctx.imovelContexto = String(im.codigo); ctx.vistos.push(im.codigo);
  try { if (ctx.iid) saveConv(ctx.iid, ctx.phone, { imovel: String(im.codigo) }); } catch {}
  const certeza = empate
    ? `Acho que é esta aqui, mas tenho mais de uma com essa cara — me confirma se é essa?`
    : `Acho que é esta aqui — me confirma se é a casa que você viu?`;
  return fotoResposta(`${certeza}\n${linhaImovel(im)}${v.texto ? `\n(Pela foto: ${v.texto})` : ''}`);
}

/* ---------------- o agente ---------------- */
/* ---------------- AS CONDIÇÕES ANTES DA VISITA ----------------
   O dono pediu (07/12): antes de falar de visita, a IA informa depósito, taxa, prazo e
   documentos — o cliente vai visitar já sabendo como funciona (e quem não pode pagar o
   depósito não ocupa o horário do corretor). Vai UMA vez por conversa, numa mensagem
   própria, logo ANTES da mensagem que fala da visita (horários ou "quer visitar?").
   Fonte: o texto que o dono escreveu no painel; senão, o documento oficial de locação. */
const TITULO_CONDICOES = 'Antes da visita, já te adianto como funciona a locação 👇';
const reaisCent = n => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NUM_EXT = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4 };
export function condicoesTexto(aluguel = null, { automatico = false } = {}) {
  const proprio = automatico ? '' : (getS('visita_cli_condicoes_texto') || '').trim();
  if (proprio) return proprio;
  const doc = String(documentoLocacao() || '').split('\n').map(l => l.trim()).filter(Boolean);
  const linha = re => (doc.find(l => re.test(l)) || '').replace(/^[^:]+:\s*/, '').replace(/\.$/, '').trim();
  const itens = [];
  let dep = linha(/^dep[óo]sito\s*:/i);
  if (dep) {
    // "no valor de 2 aluguéis" + aluguel de R$ 1.100 → "2 aluguéis (R$ 2.200,00)"
    const m = sa(dep).match(/\b(\d+|um|uma|dois|duas|tres|quatro)\b\s*(\(\w+\)\s*)?alugu/);
    const n = m ? (/^\d+$/.test(m[1]) ? +m[1] : NUM_EXT[m[1]]) : null;
    if (n && aluguel) dep += ` (${reaisCent(n * aluguel)})`;
    itens.push(`💰 *Depósito:* ${dep}`);
  }
  const taxa = linha(/^taxa (administrativa|de contrato)\s*:/i);
  if (taxa) itens.push(`📄 *Taxa administrativa:* ${taxa}`);
  const prazo = linha(/^prazo( de loca[çc][ãa]o)?\s*:/i);
  if (prazo) itens.push(`📅 *Prazo:* ${prazo}`);
  // a lista de documentos: o começo de cada linha do checklist ("RG e CPF", "Comprovante de renda dos últimos 3 meses"…)
  const i0 = doc.findIndex(l => /checklist de documentos|documentos necess[áa]rios/i.test(l));
  if (i0 >= 0) {
    const docs = [];
    for (let k = i0 + 1; k < doc.length && docs.length < 8; k++) {
      const l = doc[k];
      if (/^[A-ZÀ-Ú ]{8,}$/.test(l)) break;                       // próximo título em caixa alta
      docs.push(l.split(/\s*[(:]\s*/)[0].replace(/\.$/, '').trim());
    }
    const lista = docs.filter(Boolean).map((d, k) => k ? d.charAt(0).toLowerCase() + d.slice(1) : d);
    if (lista.length) itens.push(`📋 *Documentos:* ${lista.join(', ').replace(/\brg\b/gi, 'RG').replace(/\bcpf\b/gi, 'CPF')}`);
  }
  // documento em outro formato (PDF próprio): usa as respostas oficiais do CRM
  if (!itens.length) {
    for (const [rot, pergunta] of [['💰 *Depósito:*', 'qual o valor do deposito caucao'], ['📋 *Documentos:*', 'quais documentos documentacao preciso'], ['🤝 *Garantia:*', 'precisa de fiador garantia seguro fianca']]) {
      const r = respostaCriterio(pergunta, conhec().texto || '');
      const t = r ? String(r).replace(/\s+/g, ' ').trim() : '';
      if (t && !itens.some(x => x.includes(t.slice(0, 40)))) itens.push(`${rot} ${t.length > 220 ? t.slice(0, 217).replace(/\s+\S*$/, '') + '…' : t}`);
    }
  }
  return itens.length ? `${TITULO_CONDICOES}\n\n${itens.join('\n')}` : '';
}
const FALA_VISITA = /\b(visita|visitar|agendar|hor[áa]rios? livres?|conhecer pessoalmente|conhecer o im[óo]vel|conhecer a casa)\b/i;
async function comCondicoes(r, history, ctx) {
  try {
    // r.cancelada: resposta é a confirmação de um cancelamento — nunca empurra isso pra "extras"
    // e substitui por condições de locação/horários (era o 2º passo do bug de cancelamento
    // corrigido em 30/dez/2026: mesmo se a "Rede de segurança 0" não a tivesse pego, esta função
    // ainda trocava "Cancelei sua visita" por "Antes da visita, já te adianto como funciona...").
    if (!r || !r.text || r.handoff || r.visitaConfirmada || r.chegada || r.cancelada) return r;
    if (getS('visita_cli_condicoes') === '0') return r;
    if (!FALA_VISITA.test([r.text, ...(r.extras || [])].join('\n'))) return r;
    // uma vez por conversa
    if (history.some(m => m.role === 'assistant' && /te adianto como funciona a loca|Dep[óo]sito:\**\s/i.test(String(m.content || '')))) return r;
    // o imóvel em discussão: venda não tem depósito de locação; aluguel → calcula o depósito
    let aluguel = null;
    const cod = imovelEmDiscusao(ctx);
    if (cod) {
      const d = await crm('ia_detalhe_imovel', { p_codigo: String(cod) }).catch(() => null);
      if (d?.imovel?.finalidade === 'venda') return r;
      aluguel = d?.imovel ? valorNumero(d.imovel, 'aluguel') : null;
    }
    if (/\b(comprar|compra|financiar|financiamento)\b/i.test(ctx.falas || '') && !/\balug/i.test(ctx.falas || '')) return r;
    const cond = condicoesTexto(aluguel);
    if (!cond) return r;
    // com fotos, a 1ª mensagem leva as fotos: as condições vêm logo depois, e a pergunta da visita por último
    if ((r.fotos || []).length) {
      const linhas = r.text.split('\n'), ult = linhas[linhas.length - 1];
      if (linhas.length > 1 && FALA_VISITA.test(ult)) return { ...r, text: linhas.slice(0, -1).join('\n'), extras: [cond, ult, ...(r.extras || [])] };
      return { ...r, extras: [cond, ...(r.extras || [])] };
    }
    return { ...r, text: cond, extras: [r.text, ...(r.extras || [])] };
  } catch (e) { log('warn', 'ia', `Condições antes da visita: ${e.message}`); return r; }
}
export async function pensar(history, ctx) {
  return comCondicoes(await pensarBase(history, ctx), history, ctx);
}

async function pensarBase(history, ctx) {
  const c = cfg(); const base = await conhecimento();
  ctx.fotos = ctx.fotos || []; ctx.vistos = [];
  // o imóvel "em discussão" é do turno atual: sem isto, o de ontem vaza para a conversa de hoje
  ctx.imovelContexto = '';
  // o modo decide quando a visita vale: no automático, na hora; no copiloto, só depois
  // que o humano aprova a resposta (senão uma sugestão descartada deixa o cliente
  // na agenda e no funil sem nunca ter confirmado).
  ctx.modo = c.mode;
  ctx.ultimo = [...history].reverse().find(m => m.role === 'user')?.content || '';
  // 8 falas (não 4): com só 4, uma informação dada 5-6 mensagens atrás (bairro, valor) já
  // "sumia" do perfil e a IA voltava a perguntar o que o cliente já tinha dito (dez/2026).
  ctx.falas = history.filter(m => m.role === 'user').slice(-8).map(m => m.content || '').join('\n');
  if (ctx.intencao === undefined && ctx.iid && ctx.phone) { try { ctx.intencao = intencaoDaConversa(ctx.iid, ctx.phone); } catch { ctx.intencao = null; } }
  // A ÚLTIMA PERGUNTA da IA: se ela perguntou o tamanho, uma resposta solta do cliente
  // ("3") quer dizer 3 cômodos. Sem isso, o tamanho some do perfil e a busca devolve
  // o imóvel errado — foi o que o dono viu em 03/12 (pediu 3, veio 1).
  ctx.perguntaIA = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
  // (olha as ÚLTIMAS 3 falas da IA: às vezes a pergunta do tamanho vem antes de uma
  //  frase de transição e o "3" solto do cliente continua sendo resposta dela)
  // 6 respostas da IA (não 3), pelo mesmo motivo: a pergunta dela sobre cômodos/dormitórios
  // pode ter ficado algumas mensagens atrás se a conversa desviou um pouco no meio.
  const perguntasIA = history.filter(m => m.role === 'assistant').slice(-6).map(m => m.content || '').join('\n');
  ctx.perguntouComodos = /quantos\s+c[ôo]modos|quais\s+c[ôo]modos/i.test(perguntasIA);
  ctx.perguntouDormitorios = /quantos\s+quartos|quantos\s+dormit/i.test(perguntasIA);
  // O relógio fica na ÚLTIMA mensagem, nunca no system: assim o começo do prompt
  // (instruções + ferramentas) não muda entre as mensagens e o Ollama reaproveita o cache.
  const hist = history.slice();
  const usuarios = hist.filter(m => m.role === 'user').map(m => m.content || '');
  const ultimo = usuarios[usuarios.length - 1] || '';
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i].role === 'user') { hist[i] = { ...hist[i], content: `[Agora: ${agoraTexto()}]\n${hist[i].content || ''}` }; break; }
  }
  // Perguntas sobre nome: resposta pronta (o modelo pequeno respondia só "Estela" ou confirmava que o cliente era a Estela)
  { const u = sa(ultimo).trim();
    const pronto = t => ({ text: t, bruto: '', trace: [], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null });
    const primeira = !history.some(m => m.role === 'assistant');
    if (/^(e )?(qual|como) (e |eh |é )?(o )?(seu|teu) nome\??$|^quem (e|é) (voce|vc)\??$|^com quem (eu )?falo\??$/.test(u))
      return pronto(`Me chamo ${c.nome}, da ${c.empresa} 😊 ${primeira ? 'Como posso te ajudar?' : 'Em que posso te ajudar?'}`);
    const m = u.match(/^(o )?meu nome (e|eh|é) ([a-z]+)\??$/);
    if (m && m[3] === sa(c.nome)) return pronto(`Não 😄 ${c.nome} sou eu, a atendente da ${c.empresa}. E você, como se chama?`);
  }
  // "Se aparecer casa no Marilda, me avisa": pedido de AVISO, não de oferta agora. Resposta
  // fixa + fica registrado como interessado. (O modelo transformava isso em "achei um imóvel"
  // — num caso real, uma casa À VENDA pra quem queria alugar, 21/12.) Só quando a mensagem é
  // isso mesmo: se ele também perguntou algo ("…e tem alguma agora?"), segue o fluxo normal.
  { const u = sa(ultimo);
    const aviso = /\b(me avis[ae]|avisa[- ]?me|me (manda|mande|chama|chame|fala|fale|liga|ligue) (se|quando|caso)|(se|quando|caso) (aparecer|surgir|tiver|vagar|entrar)\b[^?]*\b(avis|manda|fala|chama|liga))|fico no aguardo|aguardo (o )?(seu )?(contato|retorno|aviso)/.test(u);
    if (aviso && !/\?/.test(ultimo) && !/\b(agora|hoje|tem (alguma|algum)|quais|qual|quanto|me mostra|mostra)\b/.test(u)) {
      const intc = ctx.intencao?.finalidade || (/alug|loca/.test(sa(ctx.falas)) ? 'aluguel' : /compr|venda/.test(sa(ctx.falas)) ? 'venda' : null);
      const bairroDito = (await bairrosConhecidos().catch(() => [])).filter(b => b && new RegExp(`\\b${sa(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/^(jardim|jd\\.?|vila|vl\\.?|parque|pq\\.?)\\s+/, '')}\\b`).test(u)).sort((a, b) => b.length - a.length)[0]
        || ((/\b(?:no|na|em|do|da)\s+((?:jardim|vila|parque|jd|vl)\s+)?([a-zà-ú][\wà-ú]+(?:\s+[a-zà-ú][\wà-ú]+)?)/i.exec(ultimo) || [])[0] || '').replace(/^(no|na|em|do|da)\s+/i, '').replace(/\s+(me|por|pfv|pf)\b.*$/i, '').trim();
      const oque = `${/casa/.test(u) ? 'uma casa' : /ap(to|artamento)/.test(u) ? 'um apartamento' : /kit/.test(u) ? 'uma kitnet' : /sal[aã]o|loja|comercial/.test(u) ? 'um imóvel comercial' : 'um imóvel'}${intc === 'venda' ? ' à venda' : intc === 'aluguel' ? ' pra alugar' : ''}${bairroDito ? ' no ' + bairroDito.replace(/^./, x => x.toUpperCase()) : ''}`;
      const nm = String(ctx.name || '').split(/\s+/)[0];
      if (!ctx.simulacao) crm('ia_registrar_interessado', { p_whatsapp: ctx.phone, p_nome: ctx.name || null, p_interesse: ('PEDIU AVISO: ' + ultimo).slice(0, 300), p_bairro: bairroDito || null, p_preco_max: null, p_finalidade: intc, p_uso: /sal[aã]o|loja|comercial/.test(u) ? 'comercial' : null, p_codigo_imovel: null }).catch(() => {});
      return { text: `Combinado${nm ? ', ' + nm : ''}! Assim que aparecer ${oque}, eu te aviso por aqui 😊`, bruto: '', trace: [{ ferramenta: 'registrar_interessado', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
    }
  }
  // Só mídia sem texto: resposta fixa (a IA inventava coisas, como "segunda às 10h")
  // (a FOTO do imóvel tem outro caminho: a IA olha a imagem e identifica a casa)
  if (/^\s*\[(áudio|audio|imagem|vídeo|video|figurinha|documento)\]\s*$/i.test(ultimo) && !ctx.media) {
    const oq = /udio/i.test(ultimo) ? 'ouvir seu áudio' : /imagem|figurinha/i.test(ultimo) ? 'abrir sua imagem' : 'abrir seu arquivo';
    return { text: `Não consegui ${oq} aqui 😕 Pode me escrever o que precisa?`, trace: [], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
  }
  const msgs = [{ role: 'system', content: systemPrompt(c, ctx.name, base) }, ...hist];
  // "Gerar outra" no painel: o atendente recusou a sugestão anterior — sem isso o modelo
  // tendia a escrever a MESMA resposta de novo e o botão parecia não ter feito nada.
  if (ctx.evitar) msgs[0].content += `\n\n🔁 O ATENDENTE PEDIU OUTRA SUGESTÃO — a anterior não serviu. Escreva uma resposta DIFERENTE desta (outra abordagem ou outras palavras; se a informação dela estiver certa, pode manter a informação, mas não repita o texto):\n«${String(ctx.evitar).slice(0, 600)}»`;
  // o que o cliente já disse que procura (alugar x comprar), olhando a conversa toda
  if (ctx.intencao?.finalidade) msgs[0].content += `\n\n📌 NESTA CONVERSA o cliente já disse que procura imóvel ${ctx.intencao.finalidade === 'venda' ? 'pra COMPRAR' : 'pra ALUGAR'}${ctx.intencao.comercial ? ' (comercial)' : ''} (${ctx.intencao.de}). Só fale de imóveis ${ctx.intencao.finalidade === 'venda' ? 'À VENDA' : 'PARA ALUGAR'} — nunca ofereça o outro tipo — e não pergunte isso de novo.`;
  let tools = toolsFor(c);
  // o imóvel da conversa inteira (o último link que a IA mandou ou código citado):
  // é o que a visita usa quando o cliente só responde "15" para o horário
  { const cods = [];
    for (const m of history) cods.push(...(m.role === 'assistant' ? codigosAtendente(m.content) : codigosCliente(m.content)));
    ctx.codigoHistorico = cods.filter(Boolean).pop() || ''; }

  /* ---------- MEMÓRIA DA VISITA ----------
     O cliente já tem visita marcada: a IA sabe quando é e onde é (para lembrar, remarcar,
     se despedir com "até amanhã" e reconhecer o "tô chegando"). */
  const iidMem = ctx.iid ?? 0;
  let visitaMarcada = null;
  try { visitaMarcada = ctx.phone ? proximaVisita(iidMem, ctx.phone) : null; } catch {}
  if (visitaMarcada) {
    // o cliente avisou que está chegando (no dia da visita): resposta pronta e o corretor fica sabendo
    if (visitaDeHoje(visitaMarcada) && CHEGANDO.test(ultimo) && !visitaMarcada.chegou) {
      ctx.chegada = visitaMarcada;
      const quem = visitaMarcada.corretor ? `o(a) corretor(a) ${visitaMarcada.corretor}` : 'o corretor';
      return { text: `Perfeito, obrigada por avisar! 😊 Já avisei ${quem}, ele(a) te encontra aí${visitaMarcada.endereco ? ` na ${visitaMarcada.endereco}` : ''}. Boa visita!`,
        bruto: '', trace: [{ ferramenta: 'aviso_chegada', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null, chegada: visitaMarcada };
    }
    msgs.push({ role: 'system', content: `MEMÓRIA: este cliente JÁ TEM visita marcada ${quandoTexto(visitaMarcada.inicio)}${visitaMarcada.endereco ? ` no endereço ${visitaMarcada.endereco}` : ''}${visitaMarcada.titulo ? ` (${visitaMarcada.titulo})` : ''}${visitaMarcada.corretor ? `, com ${visitaMarcada.corretor}` : ''}. Se ele perguntar da visita, responda com isso. Para remarcar ou cancelar use minhas_visitas e cancelar_visita. Ao se despedir diga "${ateQuando(visitaMarcada.inicio).replace(/ 😊$/, '')}" — nunca "ótima semana".` });
  }

  /* ---------- O CLIENTE ESCOLHEU O HORÁRIO DA LISTA ----------
     "15" / "15h" / "segunda 15:30" / "o primeiro" logo depois da lista de horários: o
     SISTEMA confere na agenda e marca — sem depender do modelo entender a hora solta. */
  // o nome que o cliente DISSE na conversa (o nome do WhatsApp não vale: o dono quer que a IA pergunte)
  ctx.nomeConversa = nomeNaConversa(history);
  if (c.agendar && !ctx.media) {
    const ultimaIA = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
    const ofertas = opcoesOferecidas(ultimaIA);
    let escolha = null, nomeAgora = null;
    // a IA tinha pedido o nome para marcar o horário escolhido: a resposta é o nome
    if (PEDIU_NOME.test(ultimaIA) && ofertas.length === 1) {
      nomeAgora = nomeDaFala(ultimo);
      if (nomeAgora) escolha = ofertas[0];
    }
    if (!escolha) escolha = escolhaDoCliente(ultimo, ofertas);
    const linhaDe = o => opcoesAgenda([{ data: o.data, h: o.h }], 1, 1)[0] || `• ${o.data} — ${o.h}`;
    const pronto = (text, trace = []) => ({ text, bruto: '', trace, fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null });
    // "às 15" quando só tem 15:30: pergunta se pode ser o mais perto (sem repetir a lista)
    if (escolha?.empate) {
      const lista = opcoesAgenda(escolha.empate.map(o => ({ data: o.data, h: o.h })), 2, 2);
      return pronto(`Às ${escolha.pedida} não tenho horário livre 😕 Os mais perto são:\n${lista.join('\n')}\nQual você prefere?`);
    }
    if (escolha?.aproximado) {
      return pronto(`Às ${escolha.pedida} não tenho horário livre 😕 O mais perto é:\n${linhaDe(escolha)}\nPosso marcar nesse horário?`);
    }
    if (escolha) {
      const dh = `${escolha.data} ${escolha.h}`;
      const auto = [];
      try {
        await runTool('ver_horarios', { data: escolha.data, dias: 1 }, ctx);
        auto.push({ ferramenta: 'ver_horarios', args: { data: escolha.data, dias: 1 }, ok: true, automatico: true });
        const livre = (ctx.horarios || []).some(x => x.data === escolha.data && x.h === escolha.h);
        const nome = nomeAgora || ctx.nomeConversa;
        // antes de marcar, o NOME do cliente (o horário ainda está livre: confere primeiro)
        if (livre && !nome && imovelEmDiscusao(ctx)) {
          return pronto(`Ótimo! Pra eu marcar a visita de:\n${linhaDe(escolha)}\nqual é o seu nome completo?`, auto);
        }
        if (imovelEmDiscusao(ctx)) {
          ctx.escolhaSistema = dh;
          if (nomeAgora) ctx.nomeConversa = nomeAgora;
          const r = await runTool('marcar_visita', { codigo: '', data_hora: dh, nome: nome || '' }, ctx);
          auto.push({ ferramenta: 'marcar_visita', args: { data_hora: dh }, ok: !!r?.ok, automatico: true });
          if (r?.ok && ctx.visitaConfirmada) {
            const [text, ...extras] = mensagensConfirmacao(ctx.visitaConfirmada);
            return { text, extras, bruto: '', trace: auto, fotos: [], handoff: null,
              visita: ctx.visita || null, lead: ctx.lead || null, cancelada: null, canceladaId: null, visitaConfirmada: ctx.visitaConfirmada };
          }
          if (r && !r.ok && (ctx.horarios || []).length) {
            // o horário acabou de ser ocupado: mostra o que sobrou (montado pelo sistema)
            const lista = opcoesAgenda(ctx.horarios, 3, 2);
            if (lista.length) return { text: `Esse horário acabou de ser ocupado 😕 Tenho estes livres:\n${lista.join('\n')}\nQual fica melhor pra você?`,
              bruto: '', trace: auto, fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
          }
        }
      } catch (e) { log('warn', 'ia', `Não consegui marcar o horário escolhido (${dh}): ${e.message}`); }
      finally { ctx.escolhaSistema = null; }
    }
  }
  /* ---------- FOTO DO IMÓVEL: o cliente mandou a casa que viu no anúncio ----------
     A IA olha a foto, procura no CRM e pergunta "é essa?". Se não der para identificar
     com segurança, ela DIZ que não conseguiu (prefere confirmar a errar na cara do cliente). */
  if (ctx.media) {
    const foto = await fluxoFoto(ctx, c);
    if (foto) {
      // o cliente mandou a foto E perguntou algo de regras (depósito, fiador, prazo):
      // responde as duas coisas — a casa e a dúvida
      if (DUVIDA_RE.test(ultimo)) { const cr = respostaCriterio(ultimo, base); if (cr) foto.text = foto.text + '\n' + String(cr).replace(/\s+/g, ' ').trim().slice(0, 400); }
      return foto;
    }
  }
  // Dúvida de documentos/taxas/pagamento: a resposta está nas INFORMAÇÕES OFICIAIS, não numa busca de imóvel.
  const DUVIDA = /\b(document|papelada|taxa|dep[óo]sito|cau[çc][ãa]o|contrato|fiador|seguro.?fian|multa|reajuste|comprovante|renda|holerite|garantia|como (eu )?pago|pagamento|pix|boleto|vistoria|iptu)/i;
  const duvida = DUVIDA.test(ultimo) && !/\b(casa|casas|apto|apartamento|kit|kitnet|sobrado|sal[aã]o|terreno|im[oó]ve(l|is)|quartos?|c[oô]modos?)\b/i.test(ultimo);
  // DÚVIDA DE CRITÉRIO com resposta pronta no CRM (caução, fiador, documentos, taxas).
  // O modelo pequeno respondia essas perguntas com "Cód. 012" — imóvel em vez da resposta.
  // Aqui a resposta sai do CRM, em texto, sem passar pelo modelo.
  // Vale mesmo quando a mensagem também fala de imóvel ("quero alugar, qual o depósito?"),
  // porque a dúvida é sobre a REGRA, não sobre um imóvel específico.
  if (DUVIDA_RE.test(ultimo) && !pedeFoto(ultimo)) {
    const criterio = respostaCriterio(ultimo, base);
    if (criterio) {
      const texto = String(criterio).replace(/\s+/g, ' ').trim().slice(0, 400);
      const extras = /\?\s*$/.test(ultimo.trim()) ? ' Você tem interesse em algum imóvel específico? Assim já te digo certinho.' : '';
      return { text: texto + extras, bruto: '', trace: [{ ferramenta: 'informacoes_oficiais', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
    }
  }
  // COMO FECHAR A LOCAÇÃO: o passo a passo está no documento oficial (subido pelo dono).
  // A IA explica o processo com segurança, sem "vou perguntar para o corretor".
  if (PERGUNTA_FECHAMENTO.test(ultimo) && !pedeFoto(ultimo)) {
    const passo = passoFechamento();
    if (passo) {
      return { text: passo, bruto: '', trace: [{ ferramenta: 'documento_locacao', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
    }
  }
  // Pagamento / PIX / fechar negócio: nunca fica com a IA. Vai direto para um corretor, com resposta fixa.
  if (/\b(pix|chave pix|dados banc|conta banc|transfer[êe]ncia|boleto|como (eu )?pago|onde (eu )?pago|quero pagar|fazer o pagamento|pagar (o|a)? ?(dep[óo]sito|taxa|aluguel|entrada|sinal)|fechar (o )?(contrato|neg[óo]cio|a loca[çc][ãa]o)|quero fechar|vou fechar|proposta|negociar|desconto)\b/i.test(ultimo)) {
    const motivo = 'Cliente quer fechar/pagar/negociar: ' + ultimo.slice(0, 150);
    try { await runTool('chamar_corretor', { motivo }, ctx); } catch {}
    return { text: 'Que ótimo! 😊 Essa parte de fechamento e pagamento é com a nossa equipe, pra tudo sair certinho e seguro. Já chamei um corretor, ele te chama aqui em instantes.', bruto: '', trace: [{ ferramenta: 'chamar_corretor', args: { motivo }, ok: true, automatico: true }], fotos: [], handoff: ctx.handoff || motivo, visita: null, cancelada: null, canceladaId: null };
  }
  const trace = [];                        // ferramentas já usadas nesta resposta (precisa existir antes dos gates)
  const sobreLista = /\b(isso|esse|essa|esses|essas|eles|elas|dessa|desse|desses|dessas)\b/i.test(ultimo) && /\?|\b(venda|aluguel|alugar|comprar|aceita|tem garagem|quantos|qual o valor|é longe|fica onde)\b/i.test(ultimo) && !!ultimaLista(history) && !pedeFoto(ultimo);
  if (sobreLista && !duvida) { tools = tools?.filter(t => ['detalhe_imovel', 'chamar_corretor'].includes(t.function.name)); msgs.push({ role: 'system', content: 'O cliente está perguntando sobre os imóveis que você acabou de mostrar. Responda com base nas suas mensagens anteriores (e em detalhe_imovel se precisar), curto e direto. Não faça nova busca.' }); }
  if (duvida) { tools = undefined; msgs.push({ role: 'system', content: base ? 'O cliente fez uma pergunta sobre regras, documentos ou taxas. Responda SÓ com as INFORMAÇÕES OFICIAIS, com os valores exatos, em até 5 linhas, sem mostrar imóveis e sem mostrar códigos.' : 'O cliente fez uma pergunta sobre regras, documentos ou taxas, mas as informações oficiais não carregaram. Diga que vai confirmar com o corretor.' }); }

  /* ---------- CONVERSA ANTES DA BUSCA ----------
     A IA não pode sair jogando imóvel em quem só disse "quero alugar". Ela precisa entender
     o cliente primeiro (bairro, cômodos, valor). Aqui tiramos a ferramenta de busca quando
     ainda faltam dados, e mandamos a IA perguntar. */
  const perfil = await perfilCliente(ctx.falas, { ultimo: ctx.ultimo, perguntouComodos: ctx.perguntouComodos, perguntouDormitorios: ctx.perguntouDormitorios });
  const soCumprimento = SO_CUMPRIMENTO.test(ultimo.trim());
  let precisaConhecer = false;
  if (soCumprimento && !history.some(m => m.role === 'assistant')) {
    // primeira mensagem: cumprimenta, se apresenta e pergunta o que a pessoa procura
    return { text: `Oi! Aqui é a ${c.nome}, da ${c.empresa} 😊 Você procura imóvel pra alugar ou pra comprar?`, bruto: '', trace: [], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
  }
  // só vale quando o cliente DISSE que quer alugar/comprar e ainda não deu detalhe nenhum.
  // Se ele já citou um imóvel, ou pediu visita/fotos, a conversa já está avançada.
  // A intenção é olhada na conversa inteira: quando o cliente responde só "no Jd. Varginha",
  // a palavra "alugar" está na mensagem ANTERIOR — se olhássemos só a última, a IA
  // acharia que ele mudou de assunto e pararia de perguntar o que falta.
  // MAS: se a conversa já está emvolvedida com visita/horário/fotos, não é hora de
  // recomeçar o "me diz o bairro" — o cliente já está avançando.
  const jaTemImovel = codigosCliente(ultimo).length > 0 || /\b(visitar|visita|conhecer|agendar|marcar|reservar)\b/i.test(ultimo);
  const ultimaAtendente = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
  ctx.ultimaAtendente = ultimaAtendente;      // a IA precisa saber o que ela ofereceu (trava da visita)
  // conversa de VISITA/agenda: o cliente já está fechando horário. Não é hora de recomeçar a
  // descoberta ("me diz o bairro") nem de forçar uma busca de imóvel no meio da conversa.
  // horaFalada = ele citou um horário CONCRETO ("às 21h", "14:00") — já está escolhendo, não pedindo.
  const horaFalada = /\b\d{1,2}\s*h\b|\b\d{1,2}:\d{2}\b/i.test(ultimo);
  const atendenteFalaVisita = /\b(visita|visitar|hor[áa]rios?|agendad[oa]|marcad[oa])\b/i.test(ultimaAtendente);
  // o dia que o CLIENTE falou ("amanhã", "sábado", "dia 5") — com ele a IA oferece os
  // horários daquele dia, em vez de despejar a semana inteira
  const diaCliente = diaDaFala(ultimo);
  const conversaDeVisita = /\b(visit|visita|visitar|conhecer|agendar|marcar|reservar)\b/i.test(ultimo)
    || (horaFalada && atendenteFalaVisita)
    || (!!diaCliente && atendenteFalaVisita);
  const conversaSobreImovel = jaTemImovel || pedeFoto(ultimo) || sobreLista || conversaDeVisita;
  /* ---------- O CLIENTE JÁ SABE QUAL CASA QUER (viu o anúncio) ----------
     Nesses casos (anúncio do Facebook, "aquela casa que vi"), o caminho SEGURO é o link
     do anúncio: é ele que garante a casa certa. Sem o link, a gente não pode afirmar que
     achou "a casa do anúncio" — seria chute, e o dono foi claro: não errar na frente do
     cliente. Se ele já disse o bairro, a gente mostra que já sabe onde é.

     E o que o dono reclamou (2026-12-04): o cliente MANDAVA o link e a IA pedia o link de
     novo. Por quê? porque a busca do código olhava SÓ a última mensagem — quando o cliente
     mandava o link e depois escrevia "é essa do anúncio", o código sumia da última frase e
     a IA repetia o pedido. Agora:
       · link/código na mensagem atual  → o SISTEMA busca a ficha exata e responde;
       · link/código em mensagem anterior + ele falando do anúncio → a ficha também (nada
         de pedir de novo);
       · link que a gente não sabe ler (post do Facebook) → pede o CÓDIGO, não o link todo
         de novo (para não ficar em loop). */
  const codAgora = codigoDoAnuncio(ultimo);
  const codAntes = codigoDoAnuncio(ctx.falas);
  const linkEnviado = /https?:\/\/\S+/i.test(ultimo) || /https?:\/\/\S+/i.test(ctx.falas);
  const falaDoAnuncio = /\b(an[úu]ncio|anuncios|facebook|instagram|vi no|vi na|aquela casa|aquele im[óo]vel|mesma casa|a casa que vi|aquele do an[úu]ncio|no site de voc[êe]s)\b/i.test(ultimo);
  // "manda as fotos dessa casa" NÃO entra aqui: esse pedido é do modelo (que tem a
  // ferramenta de enviar as fotos). O que entra é o cliente IDENTIFICANDO o imóvel.
  // O cliente NÃO tem o link/foto ("não tenho o link", "perdi o anúncio", "sem foto") ou a
  // IA já pediu o link há pouco: pedir de novo é o loop que o dono viu em 15/12 — o
  // cliente disse "parecia ser no centro" e ela repetiu "me manda o link". Nesses casos
  // segue o fluxo normal e usa as pistas que ele deu (bairro, valor, tamanho) para filtrar.
  const semLink = NEGA_LINK(ultimo);
  const jaPediuLink = /link do an[úu]ncio|c[óo]digo do an[úu]ncio/i.test(perguntasIA);
  const querFotos = /\b(manda(r|me)?|envia(r|me)?|envie|mostra(r|me)?|quero ver|queria ver|me mostra|pode mandar|me manda|passa(r|me)?)\b[^.?!]{0,25}\b(fotos?|imagens?|v[íi]deos?)\b/i.test(ultimo);
  if (!ctx.media && !sobreLista && !conversaDeVisita && !duvida && !querFotos
      && (codAgora || (falaDoAnuncio && codAntes) || (falaDoAnuncio && !jaTemImovel))) {
    const cod = codAgora || codAntes;
    if (cod) {
      const d = await crm('ia_detalhe_imovel', { p_codigo: String(cod) }).catch(() => null);
      const im = d?.imovel ? enxuto(d.imovel, true) : null;
      if (im) {
        ctx.imovelContexto = String(im.codigo || cod); ctx.vistos.push(im.codigo || cod);
        try { if (ctx.iid) saveConv(ctx.iid, ctx.phone, { imovel: String(im.codigo || cod) }); } catch {}
        return { text: `Recebi o link! Este aqui é o imóvel do anúncio:\n${linhaImovel(im)}\nÉ essa a casa que você viu?`,
          bruto: '', trace: [{ ferramenta: 'detalhe_imovel', args: {}, ok: true, automatico: true }], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
      }
      // o imóvel não está no CRM: se ele mandou link, diz isso. Se não mandou link, o número
      // provavelmente nem era código de imóvel — deixa a conversa seguir normal (sem chute).
      if (linkEnviado) return { text: `Recebi o link, mas esse imóvel não está no meu sistema agora 😅 Me manda o link do anúncio de novo (ou o bairro e o valor) que eu vejo o que tem parecido pra você.`,
        bruto: '', trace: [], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
    } else if (!semLink && !jaPediuLink) {
      // ainda sem código: se ele já mandou um link que a gente não sabe ler, pede o CÓDIGO
      const onde = perfil.bairro ? ` Já sei que é no ${perfil.bairro}.` : '';
      const texto = linkEnviado
        ? `Recebi o link! Só que esse link é do Facebook/Instagram e eu não consigo ver a casa por ele 😅 Me manda o CÓDIGO do anúncio (os números que aparecem no fim do link do anúncio no site) que eu te passo a ficha com todas as fotos e os detalhes 😊`
        : `Entendi!${onde} Me manda o link do anúncio (é o que me garante te mostrar a casa certa, sem risco de te passar outra) que eu te passo a ficha com todas as fotos e os detalhes 😊`;
      return { text: texto,
        bruto: '', trace: [], fotos: [], handoff: null, visita: null, cancelada: null, canceladaId: null };
    }
  }
  if (!duvida && !sobreLista && !pedeFoto(ultimo) && !conversaSobreImovel
      && (INTENCAO_IMOVEL.test(ultimo) || INTENCAO_IMOVEL.test(ctx.falas)) && perfil.finalidade && !perfil.pronto) {
    precisaConhecer = true;
    tools = tools?.filter(t => !['buscar_imoveis', 'detalhe_imovel', 'enviar_fotos'].includes(t.function.name));
    // O dono pediu: depois do bairro, perguntar até qual valor — é o filtro que mais
    // melhora o resultado (com 3 casas ruins na tela o cliente desiste).
    // Se o cliente já deu o valor, falta só o que ainda não veio.
    const _inj = `O cliente disse que ${perfil.finalidade === 'venda' ? 'quer COMPRAR' : 'quer ALUGAR'}, mas ainda falta${perfil.falta.length === 1 ? '' : 'm'} ${perfil.falta.join(' e ')}. NÃO mostre imóveis ainda e NÃO chame buscar_imoveis. ${!perfil.temBairro
      ? 'Faça UMA pergunta curta e natural perguntando o bairro ou região de preferência.'
      : !perfil.temValor
        ? 'Faça UMA pergunta curta e natural perguntando ATÉ QUANTO ele consegue pagar por mês — o valor é o filtro que mais importa, então pergunte pelo valor primeiro. Se quiser, pergunte os cômodos na mesma frase, mas o VALOR é o essencial.'
        : 'Faça UMA pergunta curta e natural perguntando quantos cômodos ele precisa.'}`;
    msgs.push({ role: 'system', content: _inj });
  }
  if (!codAgora && !codAntes && (semLink || (jaPediuLink && falaDoAnuncio))) {
    msgs.push({ role: 'system', content: `O cliente ${semLink ? 'disse que NÃO tem o link nem a foto do anúncio' : 'já foi perguntado sobre o link do anúncio e não mandou'}. NÃO peça o link, o código nem foto de novo. Trabalhe com as pistas que ele deu (bairro/região, tipo, valor, tamanho, pet, vaga): ${perfil.bairro ? `ele já disse a região (${perfil.bairro}) — use isso no filtro. ` : ''}se faltar algo essencial, pergunte UMA coisa curta (bairro ou valor); se já tiver bairro e valor, chame buscar_imoveis com esses filtros e mostre as opções que batem, dizendo que podem ser parecidas com a que ele viu.` });
  }
  if (perfil.semBairro) msgs.push({ role: 'system', content: 'O cliente NÃO tem um bairro certo em mente (não tem preferência, não conhece a região, ou falou de forma ampla — "zona sul", "região toda" etc). NÃO pergunte o bairro de novo e NUNCA peça para ele escolher um nome de bairro de uma lista (ele não tem como saber qual escolher). Quando for buscar, chame buscar_imoveis SEM o campo bairro (busca em todos) e use os outros filtros que ele deu (valor, cômodos). Se a descrição do imóvel mencionar estação de metrô/trem, avenida ou ponto conhecido por perto, destaque isso na sua frase — ajuda quem não conhece a região a se localizar.' });
  let listaImoveis = null;                 // a lista montada pelo sistema (sem código)
  let listaParecida = false;               // o imóvel não bateu exatamente (bairro/valor)
  let listaAbertura = '';                  // a frase honesta (falta bairro/valor/tamanho)
  let buscaVazia = false;                  // a busca rodou e não achou NADA
  let agendaSemDia = false;                // o dia pedido não tem horário (mas outros dias têm)
  let agendaAlternativa = [];              // os dias que têm horário
  const usar = async (fn, args, id) => {
    let out; try { out = await runTool(fn, args, ctx); } catch (e) { log('warn', 'ia', `Ferramenta ${fn} falhou: ${e.message}`); out = { erro: e.message, instrucao: 'Não deu para consultar agora. Diga, sem falar em sistema ou erro, que vai confirmar com um corretor e já retorna, e use chamar_corretor.' }; }
    if (fn === 'ver_horarios' && out?.sem_horarios) { agendaSemDia = true; agendaAlternativa = out.opcoes || []; }
    if (Array.isArray(out?.imoveis)) {
      ctx.vistos.push(...out.imoveis.map(i => i.codigo).filter(Boolean));
      // o imóvel que a IA está mostrando agora (é o primeiro da lista — o sistema
      // mostra UM por mensagem). É o que a visita vai referenciar se o modelo esquecer o código.
      if (out.imoveis[0]?.codigo) ctx.imovelContexto = String(out.imoveis[0].codigo);
      listaImoveis = out.imoveis;
      listaParecida = out.parecido === true;
      listaAbertura = out.abertura || '';
      buscaVazia = !out.imoveis.length;
    }
    // out?.ok === false (ex.: marcar_visita recusado por horário não livre) também é falha —
    // antes só "erro" contava, e uma recusa de verdade (sem campo "erro") aparecia como ok:true
    // no trace, mascarando no painel/logs/testes que a reserva não aconteceu.
    trace.push({ ferramenta: fn, args, ok: !out?.erro && out?.ok !== false });
    /* o texto da ferramenta é o que o MODELO lê. Com 10 imóveis e a descrição inteira, o
       JSON estourava o limite e o modelo recebia um texto cortado no meio (e aí escrevia
       "casa 2 quartos" do jeito dele). O cliente recebe a lista montada pelo sistema, com a
       descrição completa — aqui basta a versão curta. */
    const curto = Array.isArray(out?.imoveis)
      ? { ...out, imoveis: out.imoveis.map(i => ({ ...i, descricao: (i.descricao || '').slice(0, 220), resumo: undefined, descricao_site: undefined })) }
      : out;
    msgs.push({ role: 'tool', content: JSON.stringify(curto).slice(0, 6000), tool_name: fn, tool_call_id: id });
    return out;
  };
  let forcou = false, forcouAgenda = false, text = '';
  let vazias = 0;                       // respostas vazias seguidas nesta mensagem
  // "montado" = a resposta foi escrita pelo SISTEMA (lista de imóveis, horários, frase
  // honesta). Essas respostas são corretas por construção — a IA não pode "melhorar"
  // (nem estragar) substituting por texto dela.
  let montado = false;
  for (let round = 0; round < 5; round++) {
    let d;
    try { d = await modelo(c, msgs, tools); }
    catch (e) {
      // Falha grave corrigida (30/dez/2026): se a visita (ou o cancelamento) JÁ foi gravada de
      // verdade no CRM num round anterior desta mesma mensagem (usar() já rodou e setou
      // ctx.visita/ctx.cancelada), e o motor falha justo no round seguinte — o que pediria o
      // texto de confirmação — o erro subia sem ser pego aqui, pensarBase() lançava a exceção
      // inteira pra fora, e o efeito (já real no CRM) se perdia: o cliente nunca recebia a
      // confirmação, concluirVisita()/avisarVisita() nunca rodavam (sem lembrete de véspera, sem
      // avisar o grupo de corretores) — uma visita marcada (ou cancelada) da qual ninguém no
      // sistema ficava sabendo. Agora, quando isso acontece, fechamos a conversa com uma
      // confirmação de verdade (montada com o que já temos) em vez de propagar o erro.
      if (ctx.visita || ctx.cancelada) {
        text = ctx.cancelada
          ? 'Cancelei sua visita, tudo bem!'
          : `Prontinho! Visita marcada para ${ctx.visita.quando}${ctx.visita.endereco ? ` no ${ctx.visita.endereco}` : ''}. ${ctx.visita.corretor ? `O corretor ${ctx.visita.corretor} te encontra lá.` : ''}`.trim();
        montado = true;
        break;
      }
      throw e;
    }
    const m = d.message;
    // A nuvem voltou sem texto. Repetir a chamada agora só gasta tempo: a rede de
    // segurança 7 cuida do cliente. Conta e sai.
    if (!String(m.content || '').trim() && !(m.tool_calls || []).length) {
      if (++vazias >= 2) { log('warn', 'ia', 'A nuvem voltou sem texto duas vezes — encerrando as tentativas'); break; }
    }
    if (m.tool_calls.length && round < 4) {
      msgs.push({ role: 'assistant', content: m.content || '', tool_calls: m.tool_calls });
      for (const tc of m.tool_calls) await usar(tc.function.name, tc.function.arguments || {}, tc.id);
      continue;
    }
    text = m.content || '';
    // Rede de segurança 0 — visita: o cliente quer visitar e a IA respondeu sem olhar a agenda (e às vezes inventando horário).
    // Só quando o cliente pede a visita AGORA (não quando ele já está escolhendo o horário).
    // Falha grave corrigida (30/dez/2026): a palavra "visita" em "cancelar minha VISITA" também
    // casava no regex abaixo — e como ele só excluía ver_horarios/marcar_visita do trace, um
    // cancelamento (cancelar_visita/minhas_visitas) JÁ RESOLVIDO nesta mesma mensagem (visita
    // cancelada de verdade no CRM, ctx.cancelada setado) tinha sua confirmação ("Cancelei sua
    // visita, tudo bem!") DESCARTADA e trocada por "Tenho estes horários: ..." — o cliente nunca
    // ficava sabendo que o cancelamento funcionou. Agora essa rede nunca dispara depois de um
    // cancelamento (resolvido ou não) nesta mensagem.
    if (c.agendar && !forcouAgenda && round < 3 && !horaFalada && !ctx.cancelada
        && (/\b(visit|conhecer (a|o)? ?(casa|im[oó]vel|apart)|ver pessoalmente|ir a[íi] ver|agendar|marcar)/i.test(ultimo)
            || (diaCliente && atendenteFalaVisita))
        && !trace.some(t => ['ver_horarios', 'marcar_visita', 'cancelar_visita', 'minhas_visitas'].includes(t.ferramenta))) {
      forcouAgenda = true;
      const u = sa(ultimo), args = { dias: 3 };
      if (/manha/.test(u)) args.periodo = 'manha'; else if (/tarde/.test(u)) args.periodo = 'tarde';
      // o cliente já disse o dia → a consulta é SÓ desse dia (é o que ele quer ver)
      if (diaCliente) { args.data = diaCliente.data; args.dias = 1; }
      const id = 'auto_' + Date.now().toString(36);
      msgs.push({ role: 'assistant', content: '', tool_calls: [{ id, function: { name: 'ver_horarios', arguments: args } }] });
      await usar('ver_horarios', args, id);
      continue;
    }
    // Rede de segurança 1 — "busque primeiro": o cliente pediu imóvel, a IA não buscou nada e respondeu
    // só com pergunta. O sistema busca com o que o cliente já disse e pede para ela responder de novo.
    // (só quando já temos finalidade + um filtro: antes disso a conversa tem de continuar)
    // NUNCA durante uma conversa de visita/agenda: ali o cliente está fechando horário, e
    // buscar imóvel no meio bagunçava a resposta ("acabou de ser ocupado" virava lista de casas).
    if (!duvida && !sobreLista && !precisaConhecer && !conversaDeVisita && !forcou && !trace.length && round < 3
        && (INTENCAO_IMOVEL.test(ultimo) || INTENCAO_IMOVEL.test(ctx.falas)) && !pedeFoto(ultimo) && !/R\$\s*\d/.test(text)) {
      forcou = true;
      const ff = await extrairFiltros(usuarios.slice(-8).join('\n'), { ultimo: usuarios[usuarios.length - 1] || '', perguntouComodos: ctx.perguntouComodos, perguntouDormitorios: ctx.perguntouDormitorios });
      // só os filtros que a ferramenta entende (o resto fica com o runTool, que sabe
      // converter cômodos em dormitórios e filtrar pelo anúncio)
      const args = { finalidade: ff.finalidade || ctx.intencao?.finalidade, uso: ff.uso, bairro: ff.bairro, preco_max: ff.preco_max,
        quartos_min: ff.quartos_min, vagas_min: ff.vagas_min, aceita_pets: ff.aceita_pets };
      for (const k of Object.keys(args)) if (args[k] === undefined || args[k] === null) delete args[k];
      const id = 'auto_' + Date.now().toString(36);
      msgs.push({ role: 'assistant', content: '', tool_calls: [{ id, function: { name: 'buscar_imoveis', arguments: args } }] });
      await usar('buscar_imoveis', args, id);
      continue;
    }
    break;
  }
  // Resposta vazia (acontece às vezes com o modelo pequeno): tenta mais uma vez, sem ferramentas.
  // Uma tentativa só: se a nuvem já falhou, insistir só faz o cliente esperar mais.
  if (!String(text || '').trim() && !ctx.handoff) {
    try { const d = await modelo(c, [...msgs, { role: 'system', content: 'Responda agora ao cliente, em português, de forma curta e útil.' }], undefined, 260, { tentativas: 1 }); text = d.message.content || ''; } catch {}
  }
  const bruto = text;
  text = polir(text, c.nome, history.some(m => m.role === 'assistant'));

  /* ---------- A LISTA DE IMÓVEIS É DO SISTEMA, NÃO DA IA ----------
     O dono pediu: "achei duas casas que combinam com você" + a descrição, SEM código.
     Se deixarmos a IA escrever a lista, ela volta com "Cód. 012" e às vezes copia o anúncio.
     Aqui o sistema monta a lista (sem código) e a IA só escreve a frase de abertura e a
     pergunta final. */
  if (listaImoveis && listaImoveis.length) {
    montado = true;
    const abertura = apresentacaoImoveis(listaImoveis, 1, { parecido: listaParecida, abertura: listaAbertura });
    const soAbertura = /^(achei|encontrei|olha|tem|temos|consegui|segue|est[aá])[^\n]{0,60}$/i.test((text || '').trim())
      || /^(achei|encontrei|olha|temos)[^\n]{0,60}[.!]?$/i.test((text || '').trim());
    // se a IA só escreveu a abertura (sem lista), troca pela lista montada pelo sistema
    if (!/\d+\s*[-–]\s/.test(text || '') && !/\n\d+\./.test(text || '')) {
      const pergunta = (text || '').split('\n').pop().trim();
      const temPergunta = /\?/.test(pergunta) && pergunta.length > 12 && !/^(achei|encontrei|olha|tem|temos)/i.test(pergunta);
      text = abertura + (temPergunta ? '\n' + pergunta : '\nQuer ver as fotos de alguma?');
    } else {
      // a IA escreveu a lista: troca as linhas com código pela lista do sistema
      text = abertura + (/\?/.test(text) ? '\n' + (text.split('\n').filter(l => /\?/.test(l)).pop() || '').trim() : '');
    }
    // nunca deixa passar código para o cliente
    text = text.replace(/\bC[óo]d(?:igo)?\.?\s*\d{2,4}\b/gi, '').replace(/\bim[óo]vel\s+\d{2,4}\b/gi, '').replace(/[ \t]{2,}/g, ' ');
  } else if (buscaVazia) {
    /* ---------- NÃO TEM IMÓVEL COM ESSE FILTRO: A HONESTIDADE É OBRIGATÓRIA ----------
       O dono reclamou de ver a IA "deixando errar na cara dura". Quando a busca volta
       vazia, a resposta tem que dizer que NÃO TEM — nunca "achei", nunca um imóvel
       que não existe. */
    const fala = String(text || '');
    const jaHonesta = /n[aã]o (tem|tenho|achei|encontrei|temos|h[áa]|existe)|nada (com|de|nesse|nessa)|nenhum|sem (im[oó]vel|casa|apartamento|kitnet)|por enquanto n[ãa]o/i.test(fala);
    const inventou = /\bach(?:ei|ei|e|ou)\b/i.test(fala);
    if (!jaHonesta || inventou) {
      const pergunta = fala.split('\n').pop().trim();
      const temPergunta = /\?/.test(pergunta) && pergunta.length > 12 && !/^(achei|encontrei|olha|tem|temos)/i.test(pergunta);
      montado = true;
      text = (listaAbertura || 'Não tenho imóvel com esses filtros no momento')
        + (temPergunta ? '\n' + pergunta : '\nPosso te avisar assim que surgir um imóvel nesse perfil?');
    }
  }
  // TRAVA DE CONSISTÊNCIA: a IA não pode falar dados de outro imóvel. Se ela errou um
  // número (cômodos, dormitórios, vagas, valor), o sistema refaz a mensagem com o registro.
  if (listaImoveis && listaImoveis.length) text = travaConsistencia(text, listaImoveis);

  // Horário de visita só pode vir da agenda: sem consulta nesta mensagem, frase com dia/data + hora sai;
  // com consulta, hora citada que não estava na agenda sai.
  {
    const HORA = /\b(\d{1,2})(?::(\d{2})|h(\d{2})?)\b/g;
    const DIA = /(segunda|terça|terca|quarta|quinta|sexta|s[áa]bado|domingo|amanh[ãa]|hoje|\b\d{1,2}\/\d{1,2}\b|visita|agend|marc|hor[áa]rio)/i;
    const validos = new Set((ctx.horarios || []).map(x => x.h));
    // a visita que o sistema acabou de MARCAR é informação confirmada: o horário dela
    // nunca pode ser cortado (o cliente precisa saber quando é)
    if (ctx.visita?.quando) for (const m of String(ctx.visita.quando).matchAll(HORA)) validos.add(`${m[1].padStart(2, '0')}:${m[2] || m[3] || '00'}`);
    const consultou = trace.some(t => ['ver_horarios', 'marcar_visita', 'minhas_visitas'].includes(t.ferramenta));
    // separa em frases mantendo os separadores originais (e sem cortar em "Cód.", "Jd.", "R$ 1.200")
    const partes = text.split(/((?<![Cc][óo]d|Jd|Vl|n[ºo°]|Dr|Sra?|Av|R)[.!?](?=\s)\s+|\n)/);
    let mudou = false; const ok = [];
    for (let k = 0; k < partes.length; k += 2) {
      const f = partes[k] || '', sep = partes[k + 1] || '';
      const horas = [...f.matchAll(HORA)].map(m => `${m[1].padStart(2, '0')}:${m[2] || m[3] || '00'}`);
      const funcionamento = /(atend|funciona|aberto|abrimos|expediente|das \d{1,2} ?h?|de segunda a|seg(unda)? a sex)/i.test(f);
      const ruim = horas.length && DIA.test(f) && !funcionamento && (!consultou || horas.some(h => !validos.has(h)));
      if (ruim) { mudou = true; if (ok.length && /\n/.test(sep)) ok[ok.length - 1] = ok[ok.length - 1].replace(/\s+$/, '') + '\n'; continue; }
      ok.push(f + (/[.!?]/.test(sep) ? sep.trimEnd() + ' ' : sep));
    }
    const citados = [...text.matchAll(HORA)].length;
    /* As opções de horário são montadas pelo SISTEMA (dia + os horários livres dele),
       para o cliente nunca receber uma lista que não bate com a agenda. */
    const hsDoCliente = diaCliente ? (ctx.horarios || []).filter(x => x.data === diaCliente.data) : null;
    // (com a visita MARCADA nesta resposta, nunca volta para a lista: era o loop de 07/12 —
    //  no simulador ctx.visita não existia e a confirmação virava a lista de novo)
    if (consultou && citados && (ctx.horarios || []).length && trace.some(t => t.ferramenta === 'ver_horarios') && !ctx.visita && !ctx.visitaConfirmada) {
      const pedidos = (ctx.horarios || []).filter(x => text.includes(x.h));
      const base = hsDoCliente?.length ? hsDoCliente : (pedidos.length >= 2 ? pedidos : ctx.horarios);
      const lista = opcoesAgenda(base, 3, 2);
      if (lista.length) { montado = true; text = `Tenho estes horários livres pra visita:\n${lista.join('\n')}\nQual fica melhor pra você?`; mudou = false; }
    }
    if (mudou) {
      const opc = opcoesAgenda(hsDoCliente?.length ? hsDoCliente : ctx.horarios, 3, 2);
      text = ok.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (consultou && opc.length) text = `Tenho estes horários livres:\n${opc.join('\n')}\nQual fica melhor pra você?`;
      else if (!text || text.length < 15) text = consultou ? 'Nesse período não tenho horário livre 😕 Outro dia serve pra você?' : 'Qual dia e período (manhã ou tarde) fica melhor pra você visitar? Vejo os horários livres na agenda.';
    }
  }
  if (c.site) { const host = c.site.replace(/^https?:\/\//, '').split('/')[0];
    text = text.replace(/<?(https?:\/\/[^\s>)]+)>?/g, (m, u) => u.includes(host) ? u : '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }
  const anterior = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
  // a repetição só é corrigida quando a resposta foi escrita pela IA: as respostas
  // MONTADAS pelo sistema (lista, horários, frase honesta) são corretas por construção
  if (!montado && text && anterior && parecido(text, anterior) > 0.6) {
    msgs.push({ role: 'assistant', content: text }, { role: 'system', content: `Você repetiu a mensagem anterior. Responda AGORA, de forma direta e curta, só esta pergunta do cliente: "${ultimo.slice(0, 300)}"` });
    try { const d = await modelo(c, msgs, undefined, 220); const novo = polir(d.message.content, c.nome, true); if (novo && parecido(novo, anterior) < 0.6) text = novo; } catch {}
  }
  // Rede de segurança 2 — fotos: o cliente pediu foto/link e a IA não mandou. O sistema manda sozinho
  // as fotos do imóvel que está em discussão (código citado pelo cliente, buscado agora ou citado por último).
  const soLink = /\b(link|site|endere[çc]o do an[úu]ncio)\b/i.test(ultimo) && !/\b(foto|fotos|imagem|imagens|v[íi]deo)\b/i.test(ultimo);
  if (soLink && !text.includes('/site/imovel/')) {
    const ultimaAtendente = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
    const cod = [...codigosCliente(ultimo), escolhaNaLista(ultimo, ultimaLista(history)), ...ctx.vistos, ...codigosAtendente(ultimaAtendente)].filter(Boolean)[0];
    const link = linkImovel(cod);
    if (link) { text = `Claro! Aqui está o anúncio com todas as fotos e detalhes:\n${link}\nQuer marcar uma visita?`; trace.push({ ferramenta: 'link', args: { codigo: cod }, ok: true, automatico: true }); }
  } else if (pedeFoto(ultimo) && !ctx.fotos.length && !trace.some(t => t.ferramenta === 'enviar_fotos')) {
    const ultimaAtendente = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
    const cod = [...codigosCliente(ultimo), escolhaNaLista(ultimo, ultimaLista(history)), ...ctx.vistos, ...codigosAtendente(ultimaAtendente), ...codigosAtendente(text)].filter(Boolean)[0];
    if (cod) {
      const r = await runTool('enviar_fotos', { codigo: cod }, ctx).catch(() => null);
      if (r?.ok) {
        // o texto do modelo nesse caso não é confiável (citava outro imóvel, link inventado): frase fixa e correta
        trace.push({ ferramenta: 'enviar_fotos', args: { codigo: cod }, ok: true, automatico: true });
        const link = linkImovel(cod);
        text = `Claro! Te mandei as fotos aqui embaixo 👇${link ? `\nLink com todas as fotos e detalhes: ${link}` : ''}\nQuer marcar uma visita pra conhecer?`;
      }
    }
  }
  // Rede de segurança 3 — a IA chamou enviar_fotos, mas a MENSAGEM não ficou com o link do site.
  // O cliente precisa do link sempre que recebe as fotos (é o site com tudo).
  if (ctx.fotos.length && !text.includes('/site/imovel/')) {
    const link = linkImovel(ctx.fotos[0].codigo);
    if (link) text = (text ? text.replace(/\s*$/, '') + '\n' : '') + `Link com todas as fotos e detalhes: ${link}`;
  }
  // Rede de segurança 3b — LINK DE OUTRO IMÓVEL. O modelo às vezes copia o link do exemplo do
  // prompt ou de um imóvel antigo. Só vale link de imóvel que apareceu nesta conversa
  // (busca/fotos/detalhe deste turno, ou link que já foi mandado/recebido antes).
  {
    const norm = x => String(x || '').replace(/^0+/, '');
    const ok = new Set([...ctx.vistos, ...(ctx.fotos || []).map(f => f.codigo), ctx.imovelContexto,
      ...history.flatMap(m => [...String(m.content || '').matchAll(/\/site\/imovel\/(\d{2,4})/gi)].map(x => x[1])),
      ...codigosCliente(ctx.falas || '')].filter(Boolean).map(norm));
    const certo = ctx.imovelContexto || ctx.vistos[0] || '';
    text = text.replace(/https?:\/\/\S*?\/site\/imovel\/(\d{2,4})\b\S*/gi, (url, cod) => {
      if (ok.has(norm(cod))) return url;
      log('warn', 'ia', `A IA escreveu o link de um imóvel que não estava na conversa (${cod}) — ${certo ? 'trocado pelo certo' : 'removido'}`);
      return certo ? linkImovel(certo) : '';
    }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // Rede de segurança 4 — resposta "solta de códigos" (o modelo às vezes respondia só "012, 018").
  // Não é uma mensagem para o cliente: refaz a resposta.
  if (/^[\s\d.,;:\-–—*•#()\[\]]*$/i.test(text) && /\d/.test(text)) {
    const ultimaAtendente = [...history].reverse().find(m => m.role === 'assistant')?.content || '';
    const cod = [...codigosCliente(ultimo), escolhaNaLista(ultimo, ultimaLista(history)), ...ctx.vistos, ...codigosAtendente(ultimaAtendente)].filter(Boolean)[0];
    const d = await runTool('detalhe_imovel', { codigo: cod }, ctx).catch(() => null);
    const im = d?.imovel;
    if (im) {
      const desc = (im.descricao || im.resumo || '').trim();
      const caracter = im.caracteristicas ? `, ${im.caracteristicas}` : '';
      text = `Sobre esse imóvel: ${im.tipo} em ${im.bairro || 'nossa região'} – ${im.valor}${caracter}${desc ? `. ${desc}` : ''}.\nQuer ver as fotos?`;
    } else {
      text = 'Me conta melhor o que você procura que eu te mostro as opções 😊';
    }
  }
  // Rede de segurança 5 — o código NUNCA vai para o cliente.
  // (o link /site/imovel/XXX continua: é o endereço do anúncio, não um "código" solto)
  text = text.replace(/\bC[óo]d(?:igo)?\.?\s*:?\s*\d{2,4}\b/gi, '').replace(/\bim[óo]vel\s+(?:n[ºo°]\s*)?\d{2,4}\b/gi, '')
    .replace(/\b(c[óo]d|c[óo]digo|referencia|ref\.)\s*[:=]?\s*\d{2,4}\b/gi, '')
    .replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  // Rede de segurança 6 — CONFIANÇA. A IA não pode se recusar a responder o que ela tem no
  // documento de locação (depósito, fiador, documentos, prazo, fechamento). Se ela disse
  // "vou confirmar com o corretor" para uma pergunta que o documento responde, a gente
  // troca pela resposta certa.
  if (!ctx.handoff && DUVIDA_RE.test(ultimo)) {
    const semConfianca = /\b(vou (confirmar|verificar|consultar|perguntar|checar)|vou passar (isso |ao )?(nosso |ao )?(corretor|equipe)|preciso (confirmar|verificar)|consulte (o |a )?(corretor|nosso)|n[aã]o (tenho |sei )?(essa |essa informa|informacao))/i.test(text);
    if (semConfianca) {
      const criterio = respostaCriterio(ultimo, base);
      if (criterio) {
        text = String(criterio).replace(/\s+/g, ' ').trim().slice(0, 400);
        trace.push({ ferramenta: 'informacoes_oficiais', args: {}, ok: true, automatico: true });
      }
    }
  }
  // o modelo devolveu texto algum? (vazio ou só lixo de protocolo)
  const semTexto = !String(text || '').trim();
  if (!text) text = ctx.handoff ? 'Perfeito! Já chamei um corretor, ele continua seu atendimento por aqui em instantes.' : '';
  if (!text && trace.length) text = 'Deixa eu confirmar essas informações com um corretor e já te retorno, tudo bem?';
  // Rede de segurança 7 — o modelo voltou VAZIO (ou só com lixo de protocolo). O cliente
  // não pode ficar sem resposta nenhuma: diz a verdade e pede a confirmação da equipe.
  // IMPORTANT: aqui NÃO se marca handoff. A IA continua atendendo (a conversa não fica
  // muda esperando humano) — o que falhou foi UMA resposta, não o atendimento inteiro.
  const vazio = !text;
  if (vazio) {
    // A reserva tenta ser útil: se a pergunta tem resposta pronta no CRM (depósito,
    // fiador, documentos), ela é dada. Senão, uma frase que convida a continuar.
    const criterio = DUVIDA_RE.test(ultimo) ? respostaCriterio(ultimo, base) : null;
    text = criterio ? String(criterio).replace(/\s+/g, ' ').trim().slice(0, 400)
      : 'Deixa eu confirmar essa informação com a equipe e já te retorno, tudo bem?';
  }
  // TRAVA FINAL — a conversa já está sobre um imóvel: se a IA falou um número que não é
  // o dele, a resposta é refeita com a ficha. É a rede final contra "falar coisa com coisa".
  if (text && !ctx.handoff && !ctx.visitaConfirmada) { try { text = await travaImoveilDiscutido(text, ctx); } catch {} }
  // A VISITA FOI MARCADA AGORA: a confirmação é do SISTEMA — dia certo, endereço, mapa,
  // link, corretor, "me avisa quando estiver chegando" e "Até amanhã!"
  let extras = [];
  if (ctx.visitaConfirmada && !ctx.handoff) [text, ...extras] = mensagensConfirmacao(ctx.visitaConfirmada);
  // a despedida com o dia da visita ("ótima semana" → "Até amanhã!")
  else if (visitaMarcada && !ctx.cancelada) text = ajustarDespedida(text, visitaMarcada.inicio);
  return { text, bruto, trace, fotos: ctx.fotos, handoff: ctx.handoff, visita: ctx.visita || null, lead: ctx.lead || null,
    cancelada: ctx.cancelada || null, canceladaId: ctx.canceladaId || null, vazio: semTexto, visitaConfirmada: ctx.visitaConfirmada || null, extras };
}

// Deixa o modelo carregado e o começo do prompt já processado, para a primeira resposta do dia não levar minutos.
export async function aquecer() {
  const c = cfg();
  if (c.nuvem) {
    // Com a nuvem configurada, um teste rápido diz ao painel se ela está de pé — sem gastar conversa.
    await modeloVez();   // o teste também entra na fila de chamadas (não fura o limite)
    try { await testarNuvem(); log('info', 'ia', `IA na nuvem pronta (${c.apiModel})`); }
    catch (e) { log('warn', 'ia', `IA na nuvem não respondeu no teste automático: ${e.message}`); }
    finally { modeloLibera(); }
    return;
  }
  await modeloVez();
  try {
    const t0 = Date.now(); const base = await conhecimento();
    await ollama('/api/chat', { model: c.model, messages: [{ role: 'system', content: systemPrompt(c, '', base) }, { role: 'user', content: 'oi' }],
      tools: toolsFor(c), stream: false, keep_alive: '24h', options: { temperature: 0.3, num_ctx: 8192, num_predict: 1 } });
    registrarMotor('local', c.model, Date.now() - t0, null);
    log('info', 'ia', `IA pronta (${c.model} carregado em ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  } catch (e) { log('warn', 'ia', `Não consegui pré-carregar a IA: ${e.message}`); }
  finally { modeloLibera(); }
}
setTimeout(() => forEachCompanyAsync(() => { if (cfg().enabled) return aquecer(); }), 40000).unref();

/* ---------------- menu de opções ("Mande 1 para Locação de casas…") ----------------
   A mensagem automática do WhatsApp Business da imobiliária (e menus que atendente manda) tem
   opções numeradas; o cliente responde só "1". Sem traduzir, a IA não sabia o que era o "1" e
   chutava — num caso real o cliente tinha escolhido LOCAÇÃO e ela sugeriu uma casa À VENDA de
   R$ 250 mil (21/12). Aqui o número vira o texto da opção, pra ela e pros filtros da busca. */
const OPCAO_MENU = /^\s*(?:\*?\s*)?(?:mande|digite|envie|responda|tecle|escolha|op[cç][aã]o)?\s*(?:o\s+)?(?:n[uú]mero\s+)?\*?(\d{1,2})\*?\s*(?:\)|-|–|—|\.|:|=|para|pra|p\/)\s*(.{3,80}?)\s*$/i;
export function menuOpcoes(texto) {
  const m = new Map();
  for (const linha of String(texto || '').split(/\n+/)) { const x = linha.match(OPCAO_MENU); if (x) m.set(+x[1], x[2].replace(/[*_~]+/g, '').replace(/[.;,]+$/, '').trim()); }
  return m.size >= 3 ? m : null;
}
const SO_NUMERO = /^\s*\*?(\d{1,2})\*?\s*[.!)]?\s*$/;
// devolve a mensagem do cliente "traduzida" quando ela é só o número de uma opção do menu mais recente
export function traduzOpcao(texto, menu) {
  const x = String(texto || '').match(SO_NUMERO); if (!x || !menu || !menu.has(+x[1])) return null;
  return `${x[1]} — [o cliente escolheu no menu a opção "${menu.get(+x[1])}"]`;
}
// menu mais recente mandado ANTES desse instante (pode estar fora das últimas 16 mensagens)
function menuAntes(iid, phone, ts) {
  for (const r of q("SELECT text FROM inbox WHERE instance_id=? AND phone=? AND direction='out' AND ts<? ORDER BY ts DESC, id DESC LIMIT 12", iid, phone, ts)) { const m = menuOpcoes(r.text); if (m) return m; }
  return null;
}
/* O que o cliente procura NESTA conversa, olhando tudo que ele já disse (não só as últimas 4
   falas): alugar ou comprar. A última menção vale. É isso que impede de oferecer venda pra
   quem quer alugar quando a mensagem de agora não repete ("se aparecer casa no Marilda me avisa"). */
export function intencaoDaConversa(iid, phone) {
  const rows = q('SELECT * FROM (SELECT direction,text,ts,id FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 120) ORDER BY ts,id', iid, phone);
  let menu = rows.length ? menuAntes(iid, phone, rows[0].ts) : null, res = null;
  for (const r of rows) {
    if (r.direction === 'out') { const m = menuOpcoes(r.text); if (m) menu = m; continue; }
    const t = sa(traduzOpcao(r.text, menu) || r.text);
    const alugar = /alug|locar|loca[cç][aã]o|locacoes|locacao|aluguel/.test(t), comprar = /compr|venda|vender|financ|a vista/.test(t);
    if (alugar && !comprar) res = { finalidade: 'aluguel', de: r.text.length < 6 && traduzOpcao(r.text, menu) ? 'escolheu no menu' : 'disse na conversa', comercial: /comercia/.test(t) };
    else if (comprar && !alugar) res = { finalidade: 'venda', de: r.text.length < 6 && traduzOpcao(r.text, menu) ? 'escolheu no menu' : 'disse na conversa', comercial: /comercia/.test(t) };
  }
  return res;
}

function historico(iid, phone, lidoAte = 0) {
  // ANTES tinha um corte de "só as últimas 48h" aqui: se o cliente sumisse alguns dias (ou se a
  // conversa viesse de antes do número estar no ZapFlow, puxada da Evolution com data antiga de
  // verdade — ver buscarHistorico em atender()), a IA via a conversa vazia e respondia "no escuro",
  // como se nunca tivesse conversado — exatamente o "parece que ela não entende" que o dono via no
  // WhatsApp. O LIMIT abaixo já segura o tamanho do contexto (e o custo); não precisa também
  // cortar por data. Subido de 16 para 28 (dez/2026): com só 16 (8 idas e vindas), uma conversa
  // um pouco mais longa "perdia" o começo de verdade — não é só o perfil (ctx.falas) que
  // esquecia, o próprio modelo nunca via aquelas mensagens. Em produção quem responde é a
  // nuvem (o Ollama local nem roda no prod — ver docker-compose.prod.yml), então o contexto
  // extra não esbarra no limite de 8192 tokens que só vale pro Ollama.
  // autor vazio + mensagem que a IA não registrou como dela = alguém mandou pelo CELULAR (o
  // WhatsApp do número): também é de um humano, não da IA
  const rows = q(`SELECT x.direction,x.text,x.ts,x.autor,
      CASE WHEN x.direction='out' AND COALESCE(x.autor,'')='' AND x.external_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ia_enviadas e WHERE e.external_id=x.external_id) THEN 1 ELSE 0 END humano_cel
    FROM inbox x WHERE x.instance_id=? AND x.phone=? ORDER BY x.ts DESC, x.id DESC LIMIT 28`, iid, phone).reverse();
  // O cliente escreveu NO MEIO de uma resposta em várias partes da IA (ex.: confirmou a
  // visita e, enquanto saía o "me avisa quando estiver chegando", ele mandou "preciso
  // cancelar"). A parte que saiu depois ficava por último e a IA achava que não tinha
  // nada para responder — o cliente ficava no vácuo (15/12). Quem diz o que já foi lido é
  // lidoAte (a última fala do cliente que a IA viu ao montar a resposta anterior): a fala
  // que chegou depois disso vai para o fim, que é a ordem real da conversa.
  if (lidoAte) {
    const novas = rows.filter(r => r.direction === 'in' && r.ts > lidoAte);
    const iUlt = rows.reduce((k, r, i) => r.direction === 'in' ? i : k, -1);
    if (novas.length && iUlt < rows.length - 1) { const resto = rows.filter(r => !novas.includes(r)); rows.length = 0; rows.push(...resto, ...novas); }
  }
  const out = [];
  let menu = rows.length ? menuAntes(iid, phone, rows[0].ts) : null;
  for (const r of rows) {
    const role = r.direction === 'in' ? 'user' : 'assistant';
    if (role === 'assistant') { const m = menuOpcoes(r.text); if (m) menu = m; }
    else { const tr = traduzOpcao(r.text, menu); if (tr) r.text = tr; }   // "1" → "1 — [escolheu: Locação de casas]"
    // respostas antigas passam pelo mesmo filtro: a IA não vê (nem imita) os erros de antes.
    // 700 (e não 350) para a atendente: a lista de imóveis tem o link do anúncio e é ele
    // que permite achar o imóvel quando o cliente pede as fotos depois.
    let texto = role === 'assistant' ? encurtar(polir(r.text, cfg().nome), 700) : String(r.text || '').slice(0, 600);
    if (!texto) continue;
    // mensagem de saída que NÃO foi a IA quem escreveu (um atendente humano respondeu pelo
    // painel) fica marcada no histórico — sem isso a IA achava que ela mesma tinha escrito
    // aquilo (ex.: um menu numerado que o atendente manda manualmente) e, quando o cliente
    // respondia só um número solto sem explicar, a IA "completava" o sentido chutando —
    // uma vez chutou um imóvel do nada pra uma resposta que nem era sobre imóvel (18/12).
    // Ver REGRA_MSG_HUMANA no systemPrompt.
    // mensagem de campanha (disparo) é diferente: o texto é claro (é a oferta que a imobiliária
    // mandou) e o cliente responder "sim"/"quero" a ela é uma resposta direta — não é caso de
    // perguntar de volta. Só marca de onde veio.
    if (role === 'assistant' && r.autor === 'campanha') texto = `[mensagem de divulgação que a imobiliária enviou pra esse cliente]: ${texto}`;
    else if (role === 'assistant' && ((r.autor && r.autor !== 'ia') || r.humano_cel)) texto = `[mensagem de um ATENDENTE HUMANO, não foi você quem escreveu]: ${texto}`;
    const last = out[out.length - 1]; if (last && last.role === role) last.content += '\n' + texto; else out.push({ role, content: texto });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/* ---------------- estado da conversa ---------------- */
const conv = (iid, phone) => q1('SELECT * FROM ia_conversas WHERE instance_id=? AND phone=?', iid, phone) || { instance_id: iid, phone, paused_until: 0, handoff: 0, respostas: 0 };
const saveConv = (iid, phone, f) => { const cur = conv(iid, phone); const n = { ...cur, ...f };
  run(`INSERT INTO ia_conversas(instance_id,phone,paused_until,handoff,motivo,respostas,updated_at,imovel,sim_perfil) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(instance_id,phone) DO UPDATE SET paused_until=excluded.paused_until, handoff=excluded.handoff, motivo=excluded.motivo, respostas=excluded.respostas, updated_at=excluded.updated_at, imovel=excluded.imovel, sim_perfil=excluded.sim_perfil`,
    iid, phone, n.paused_until || 0, n.handoff || 0, n.motivo || '', n.respostas || 0, Date.now(), n.imovel || '', n.sim_perfil || ''); };
export const pausar = (iid, phone, horas, motivo = 'pausado no painel') => { saveConv(iid, phone, { paused_until: Date.now() + horas * 3600e3, motivo }); emit({ type: 'ia' }); };
// A PERGUNTA do cliente que chegou com a conversa pausada (ou esperando corretor) fica
// guardada no banco: sem isso ela morria junto com a pausa e o cliente ficava sem
// resposta (foi o que aconteceu com 93 falas em 29/11). Quando a conversa volta para a
// IA, a pergunta é respondida.
const guardaPergunta = (iid, phone, name, motivo) => {
  const hist = historico(iid, phone);
  const ultima = [...hist].reverse().find(m => m.role === 'user');
  if (!ultima || !ultima.content) return;
  try {
    run('INSERT INTO ia_conversas(instance_id,phone,paused_until,handoff,motivo,respostas,updated_at,pergunta,pergunta_nome,pergunta_ts) VALUES(?,?,0,0,?,0,?,?,?,?) ON CONFLICT(instance_id,phone) DO UPDATE SET pergunta=excluded.pergunta, pergunta_nome=excluded.pergunta_nome, pergunta_ts=excluded.pergunta_ts',
      iid, phone, motivo || '', Date.now(), ultima.content.slice(-400), name || '', Date.now());
  } catch {}
  log('info', 'ia', `📥 Pergunta de ${name || phone} guardada (${motivo}) — será respondida quando a conversa voltar para a IA`);
};
const pegaPergunta = (iid, phone) => {
  const s = conv(iid, phone);
  return s.pergunta ? { texto: s.pergunta, nome: s.pergunta_nome || '', quando: s.pergunta_ts || 0 } : null;
};
const limpaPergunta = (iid, phone) => { try { run("UPDATE ia_conversas SET pergunta='' WHERE instance_id=? AND phone=?", iid, phone); } catch {} };
// "responder=true" (quem devolve a conversa PARA a IA): se o cliente escreveu alguma
// coisa enquanto a conversa estava com um humano, essa pergunta ficou sem resposta —
// a IA responde agora.
export const retomar = (iid, phone, responder = false) => {
  saveConv(iid, phone, { paused_until: 0, handoff: 0, motivo: '', respostas: 0 });
  const key = chaveConversa(iid, phone), p = responder ? pegaPergunta(iid, phone) : null;
  if (p) {
    limpaPergunta(iid, phone);
    // só responde se a última fala do cliente ainda NÃO foi respondida
    const ult = q1("SELECT direction FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 1", iid, phone);
    if (ult && ult.direction === 'in') {
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => { timers.delete(key); atender(iid, phone, p.nome).catch(e => log('error', 'ia', e.message)); }, 2000));
      log('info', 'ia', `A pergunta que ficou sem resposta de ${p.nome || phone} vai ser respondida pela IA`);
    }
  }
  emit({ type: 'ia' });
};
export const iaState = (iid, phone) => { const s = conv(iid, phone); const c = cfg();
  return { ativa: getInst(iid)?.channel === 'simulado' || (c.enabled && (!c.instances.length || c.instances.includes(+iid))), pausada: s.paused_until > Date.now(), ate: s.paused_until, handoff: !!s.handoff, motivo: s.motivo || '',
    // no copiloto, pausa por humano/corretor NÃO cala as sugestões (ver atender) — o painel precisa saber
    sugerindo: (getInst(iid)?.channel === 'simulado' || c.mode !== 'auto') && !/pausado no painel/.test(s.motivo || ''),
    porClique: c.mode !== 'auto' && !c.sugestaoAuto && getInst(iid)?.channel !== 'simulado' }; };

/* ---------------- fila: espera a pessoa terminar de digitar ---------------- */
const timers = new Map(), busy = new Set(), again = new Set();
const falhas = new Map(), fila = new Map();

/* ---------------- por que a IA às vezes fica calada ----------------
   O dono perguntou isso, e a resposta precisa aparecer no painel: cada motivo de silêncio
   é contado aqui (falha do motor, resposta vazia, pausa de humano, handoff, limite,
   número desconectado). Sem contador, o silêncio é invisível. */
const silencio = { falha: 0, vazio: 0, pausa: 0, handoff: 0, desconectado: 0, limite: 0 };
const contaSilencio = (motivo, extra = '') => {
  silencio[motivo] = (silencio[motivo] || 0) + 1;
  log('warn', 'ia', `🤫 IA ficou calada [${motivo}] ${extra}`);
  emit({ type: 'ia' });
};
export const resumoSilencio = () => ({ ...silencio, desde: Date.now() });

export function onInbound(inst, phone, name, text) {
  const c = cfg();
  // a IA só atende WhatsApp (Instagram e Messenger ficam de fora: lá ela não responde —
  // o Messenger agora tem a própria mensagem automática, configurada no painel dele,
  // e não passa mais por aqui nem pelo Atendimento; ver lib/msn.js).
  // "simulado" é a conversa de treino do admin (simulador em Atendimento) — a Estela
  // também responde lá, sempre em modo copiloto (ver atender()), nunca mexendo no CRM de verdade.
  const canal = inst.channel || 'whatsapp';
  const sim = canal === 'simulado';   // o simulador funciona mesmo com a IA restrita a alguns números (ou desligada)
  if ((!c.enabled && !sim) || !['whatsapp', 'simulado'].includes(canal)) return;
  if (!sim && c.instances.length && !c.instances.includes(inst.id)) return;
  if (!sim && c.ignorar.includes(phone.slice(-8))) return;
  const key = chaveConversa(inst.id, phone);
  // nova mensagem invalida sugestão pendente (vai gerar outra com o contexto novo).
  // O horário que ela tinha reservado na agenda é devolvido dentro do atender(),
  // ANTES de a IA tentar marcar outro — senão o sistema ocupa o próprio horário.
  run("UPDATE ia_sugestoes SET status='substituida' WHERE instance_id=? AND phone=? AND status='pendente'", inst.id, phone);
  // copiloto "só quando clicar": a mensagem nova NÃO chama a IA (quem pede a sugestão é o
  // atendente, pelo botão). Só devolve o horário que a sugestão velha tinha reservado. O
  // simulador de treino continua sugerindo sozinho.
  if (c.mode !== 'auto' && !c.sugestaoAuto && !sim) {
    liberarSugestao(inst.id, phone, 'mensagem nova do cliente').catch(() => {});
    emit({ type: 'ia' });
    return;
  }
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => { timers.delete(key); atender(inst.id, phone, name).catch(e => log('error', 'ia', e.message)); }, c.debounce * 1000));
}

/* ---------------- simulador de atendimento (admin treina com a MESMA tela/fluxo da
   Atendimento, mas quem manda mensagem no lugar do cliente é outra IA, com um prompt
   diferente — não tem ferramentas, não mexe na agenda/CRM de verdade). ---------------- */
const SIMULADOR_PROMPT = `Você está simulando um possível CLIENTE mandando mensagem por WhatsApp para uma imobiliária, para treinar o atendente humano que vai te responder.
Fale EXATAMENTE como uma pessoa comum digitando rápido no celular, nunca como um texto de anúncio ou atendimento bem escrito:
- frases curtas, de WhatsApp — a maioria das suas falas cabe numa linha só; só raramente manda duas frases juntas;
- varie o jeito de escrever de mensagem para mensagem: às vezes sem pontuação, às vezes só com "..." ou "?", às vezes tudo minúsculo, de vez em quando um erro de digitação ou abreviação (vc, pra, pq, blz, tb, obg) — nunca sempre a mesma estrutura;
- emoji de vez em quando, nunca em toda mensagem;
- nunca liste várias perguntas de uma vez — pergunta uma coisa, espera responder, só depois pergunta a próxima, do jeito que uma pessoa normal conversa.
Invente e mantenha um perfil coerente ao longo de toda a conversa (se quer alugar ou comprar, bairro, valor que pode pagar, tipo de imóvel, quantos quartos, seu nome se perguntarem) e reaja de verdade ao que o atendente disser: tire dúvida, negocie, hesite, aceite ou recuse marcar visita, mude de ideia às vezes, demonstre impaciência se demorar ou empolgação se gostar — como um cliente real faria, não um roteiro.
Nunca diga que você é uma IA, um teste, um robô ou uma simulação, e nunca saia do personagem em nenhuma hipótese, nem se o atendente perguntar diretamente. Responda só com a mensagem do cliente, sem aspas e sem nenhum comentário fora do personagem.`;
// cada cenário é só o jeito como o cliente simulado puxa a primeira conversa — depois disso
// o personagem e o estilo são sempre os do SIMULADOR_PROMPT acima. É o que a pessoa escolhe
// no botão "Simular cliente", pra treinar com situações diferentes em vez de sempre a mesma.
export const SIMULADOR_CENARIOS = [
  { id: 'anuncio', nome: 'Viu um anúncio', abertura: 'Comece a conversa agora como alguém que acabou de ver um anúncio de um imóvel (aluguel ou venda) num site ou rede social e quer saber mais sobre ele. Mande só a primeira mensagem, curta, do jeito que um cliente de verdade manda.' },
  { id: 'indicacao', nome: 'Indicação de amigo', abertura: 'Comece a conversa agora como alguém que foi indicado por um amigo ou parente (invente um nome) que já alugou ou comprou com essa imobiliária e ficou satisfeito. Mande só a primeira mensagem, curta, dizendo quem indicou e o que está procurando.' },
  { id: 'apressado', nome: 'Com pressa, direto ao ponto', abertura: 'Comece a conversa agora direto ao ponto, com pressa, meio seco — quer uma resposta rápida sobre um imóvel específico (invente bairro e tipo) e não tem paciência pra enrolação. Mande só a primeira mensagem, bem curta.' },
  { id: 'indeciso', nome: 'Só pesquisando, indeciso', abertura: 'Comece a conversa agora como alguém ainda bem no início, só pesquisando, sem certeza se vai alugar ou comprar, nem em qual bairro — meio solto, sem compromisso nenhum. Mande só a primeira mensagem, curta.' },
  { id: 'negociando', nome: 'Já visitou, quer negociar', abertura: 'Comece a conversa agora como alguém que já visitou um imóvel dessa imobiliária há pouco tempo (invente qual) e está voltando pra tentar negociar o preço ou as condições antes de fechar. Mande só a primeira mensagem, curta.' },
  { id: 'antigo', nome: 'Já foi cliente antes', abertura: 'Comece a conversa agora como alguém que já alugou ou comprou um imóvel com essa imobiliária antes (invente há quanto tempo) e está voltando porque precisa de outro imóvel agora. Mande só a primeira mensagem, curta.' },
  { id: 'dificil', nome: 'Cliente difícil', abertura: 'Comece a conversa agora como alguém desconfiado e meio ríspido, que já se queixou de demora ou de ter sido mal atendido em outro lugar antes, cobrando atenção. Mande só a primeira mensagem, curta.' },
];
// Antes disto, o cliente fingido inventava tudo de novo a cada mensagem, olhando só o
// histórico da conversa — e com um modelo pequeno isso saía genérico ("quero uma casa",
// sem bairro nem valor) ou, pior, mudava de ideia no meio (virava outro bairro, outro
// valor). Este "perfil" é gerado UMA VEZ, no começo, e repetido em toda mensagem seguinte
// para o personagem ficar concreto e coerente a conversa inteira (o dono reclamou disso
// em 16/12: conversa "de longe", sem substância, e o atendente não tinha o que treinar).
async function simuladorPerfil(cen) {
  const c = cfg();
  const msgs = [
    { role: 'system', content: 'Invente o perfil de UM cliente fingido de imobiliária, pra um atendente treinar o atendimento. Responda em UMA frase curta, bem concreta — nunca vaga: diga se ele quer ALUGAR ou COMPRAR, um bairro ou região real de São Paulo (pode inventar também, contanto que soe real), um valor em reais que faz sentido pro bairro, quantos cômodos/quartos, e o nome do cliente. Nada de "um imóvel bom" ou "um valor razoável" — sempre um número e um lugar de verdade. Responda só a frase do perfil, sem aspas e sem comentário.' },
    { role: 'user', content: cen.abertura },
  ];
  const r = await modelo(c, msgs, undefined, 90, { tentativas: 2, temperature: 0.9 });
  return String(r.message?.content || '').replace(/^["“]|["”]$/g, '').trim();
}
async function simuladorFala(hist, cen, perfil) {
  const c = cfg();
  const sys = SIMULADOR_PROMPT + (perfil ? `\n\nO SEU perfil nesta conversa (decidido no começo — mantenha SEMPRE igual até o fim, nunca mude de bairro, valor ou nome no meio): ${perfil}` : '');
  const msgs = [{ role: 'system', content: sys }, ...hist];
  if (!hist.length) msgs.push({ role: 'user', content: cen.abertura });
  // temperatura mais alta só aqui: é o cliente FINGIDO treinando o atendente, não a IA de
  // verdade — quanto mais variado e imprevisível, melhor o treino (a IA real continua em 0.3/0.4).
  const r = await modelo(c, msgs, undefined, 220, { tentativas: 2, temperature: 0.95 });
  return String(r.message?.content || '').replace(/^["“]|["”]$/g, '').trim();
}
// primeira fala de uma simulação nova, no cenário escolhido pela pessoa — já decide e
// guarda o perfil do cliente fingido (iid/phone: a conversa de treino recém-criada).
export async function simuladorIniciar(cenarioId, iid, phone) {
  const cen = SIMULADOR_CENARIOS.find(x => x.id === cenarioId) || SIMULADOR_CENARIOS[0];
  const perfil = await simuladorPerfil(cen).catch(e => { log('warn', 'ia', `Não consegui gerar o perfil do cliente simulado, segue sem ele: ${e.message}`); return ''; });
  if (iid && phone) try { saveConv(iid, phone, { sim_perfil: perfil }); } catch {}
  return simuladorFala([], cen, perfil);
}
// lê o que já foi trocado nessa conversa de treino e inverte os papéis: o que o ATENDENTE
// (o admin) escreveu vira 'user' para este modelo, e o que o cliente simulado já falou
// antes vira 'assistant', para ele continuar o próprio personagem em vez de começar do zero.
export async function simuladorProximaFala(iid, phone) {
  const msgs = q('SELECT * FROM (SELECT direction,text,ts,id FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 60) ORDER BY ts,id', iid, phone);   // as 60 mais recentes
  const hist = msgs.map(m => ({ role: m.direction === 'out' ? 'user' : 'assistant', content: String(m.text || '').trim() })).filter(m => m.content);
  const perfil = conv(iid, phone)?.sim_perfil || '';
  return simuladorFala(hist, SIMULADOR_CENARIOS[0], perfil);
}

// devolve o horário que uma sugestão reserva na agenda e nunca chegou a ser usada.
// Só mexe em sugestão já SUBSTITUÍDA (nova mensagem, humano assumiu): a que está
// pendente pode estar prestes a ser aprovada pelo humano.
export async function liberarSugestao(iid, phone, motivo = '') {
  const ss = q("SELECT * FROM ia_sugestoes WHERE instance_id=? AND phone=? AND visita IS NOT NULL AND visita<>'' AND status='substituida' ORDER BY id DESC", iid, phone);
  if (!ss.length) return false;
  for (const s of ss) {
    await liberarVisita(s.visita, phone, motivo);
    run("UPDATE ia_sugestoes SET visita=NULL WHERE id=?", s.id);
  }
  return true;
}

// a instância pode ter caído entre a mensagem chegar e a hora de responder (a sessão do
// WhatsApp reconecta sozinha). Antes a mensagem era perdida em silêncio: agora volta para
// a fila e é respondida assim que o número volta.
function reenfileirar(iid, phone, name, motivo) {
  const key = chaveConversa(iid, phone);
  const f = fila.get(key) || { tent: 0 };
  if (f.tent >= 40) { fila.delete(key); contaSilencio('desconectado', `${name || phone}: ${motivo} — desistiu depois de ${f.tent} tentativas`); return; }
  f.tent++; fila.set(key, f);
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => { timers.delete(key); atender(iid, phone, name).catch(e => log('error', 'ia', e.message)); }, 30000));
  contaSilencio('desconectado', `${name || phone}: ${motivo} — nova tentativa em 30s (${f.tent})`);
}

const lidoAte = new Map();   // conversa → ts da última fala do cliente que a IA já leu
async function atender(iid, phone, name) {
  const key = chaveConversa(iid, phone); if (busy.has(key)) { again.add(key); return; }
  busy.add(key);
  emit({ type: 'atendimento' });   // avisa o painel na hora: "Estela está analisando essa conversa"
  const c = cfg();
  try {
    const s = conv(iid, phone); const inst = getInst(iid);
    if (!inst || (!c.enabled && inst.channel !== 'simulado')) return;
    // a conversa de treino (simulador em Atendimento) sempre se comporta como copiloto,
    // mesmo que o modo de verdade esteja em Automático — é o que dá para o admin treinar
    // a tela de sugestão sem depender de mudar a configuração real da IA.
    const modo = inst.channel === 'simulado' ? 'copiloto' : c.mode;
    // a mensagem nova invalidou a sugestão anterior: devolve o horário reservado (se houver)
    // ANTES de a IA tentar marcar outro
    await liberarSugestao(iid, phone, 'nova mensagem do cliente');
    if (inst.status !== 'open') { reenfileirar(iid, phone, name, 'número desconectado'); return; }
    // COPILOTO: a IA nunca manda nada sozinha, só deixa a sugestão pro humano decidir. Então
    // "um atendente respondeu", "em atendimento humano" e "precisa de corretor" NÃO podem
    // calar as sugestões — era exatamente quando a equipe mais precisava delas, e era por
    // isso que "não aparecia sugestão" depois que alguém assumia/respondia a conversa (a
    // pausa de 12h matava todas as sugestões seguintes). Só a pausa feita de propósito no
    // painel ("Pausar IA nesta conversa") continua valendo no copiloto.
    const copiloto = modo === 'copiloto';
    const pausaDeProposito = /pausado no painel/.test(s.motivo || '');
    if (copiloto && !pausaDeProposito && (s.handoff || s.paused_until > Date.now())) {
      // segue pra gerar a sugestão normalmente
    } else if (s.handoff) { guardaPergunta(iid, phone, name, 'corretor'); contaSilencio('handoff', `${name || phone}: aguardando corretor (${s.motivo || 'sem motivo'})`); return; }
    else if (s.paused_until > Date.now()) { guardaPergunta(iid, phone, name, s.motivo || 'pausada'); contaSilencio('pausa', `${name || phone}: conversa pausada até ${new Date(s.paused_until).toLocaleString('pt-BR')} (${s.motivo || 'pausada'})`); return; }
    if (!copiloto && s.respostas >= c.maxResp) {   // no copiloto cada resposta passa por um humano: limite não faz sentido
      saveConv(iid, phone, { handoff: 1, motivo: `limite de ${c.maxResp} respostas da IA` });
      log('warn', 'ia', `Conversa com ${name || phone} passou do limite — aguardando humano`);
      // o limite não pode ser um silêncio: o cliente avisa que a equipe assume
      if (inst.status === 'open' && modo === 'auto') {
        try { await enviar(inst, phone, 'Chegamos ao limite de mensagens que eu consigo responder por aqui. Já deixo a equipe te acompanhar, é só aguardar um instantinho 😊', [], 'ia'); } catch {}
      }
      contaSilencio('limite', `${name || phone}: ${c.maxResp} respostas`);
      emit({ type: 'ia' }); return;
    }
    // Antes de ler o histórico local, garante que o histórico ANTIGO (de antes do número
    // entrar no ZapFlow) já foi puxado da Evolution pelo menos uma vez — senão a IA responde
    // com a conversa pela metade (sem saber o que já foi combinado antes) e parece que ela
    // "não entende" o cliente. Antes isso só acontecia quando alguém abria a conversa no
    // painel de Atendimento — numa conversa em modo Automático isso podia nunca acontecer.
    // buscarHistorico já tem seu próprio cooldown (não martela a Evolution a cada mensagem).
    // Só na PRIMEIRA vez que a IA vê a conversa (depois disso, tudo novo chega pelo webhook) e
    // com tempo limitado: se a Evolution estiver lenta, a resposta não pode ficar esperando 30s+
    // por página — segue com o que já tem e o histórico termina de chegar em segundo plano.
    if ((inst.channel || 'whatsapp') === 'whatsapp' && !jaBuscouHistorico(iid, phone)) {
      const busca = buscarHistorico(inst, phone).catch(e => { log('warn', 'ia', `Não consegui buscar o histórico antigo de ${name || phone}: ${e.message}`); });
      await Promise.race([busca, sleep(10000)]);
    }
    const hist = historico(iid, phone, lidoAte.get(key) || 0);
    lidoAte.set(key, q1("SELECT MAX(ts) t FROM inbox WHERE instance_id=? AND phone=? AND direction='in'", iid, phone)?.t || 0);
    if (!hist.length || hist[hist.length - 1].role !== 'user') { contaSilencio('vazio', `${name || phone}: histórico sem fala do cliente`); return; }
    const t0 = Date.now();
    // FOTO: o cliente mandou a imagem do imóvel (viu o anúncio no Facebook). A IA olha e
    // identifica a casa. A foto "pendente" é a mais recente que ainda não foi lida.
    let media = null;
    try { media = fotoPendente(iid, phone); } catch {}
    // no simulador, nada disso pode tocar no CRM/agenda de verdade (simulacao:true já
    // faz a ferramenta de marcar visita devolver uma confirmação falsa, sem gravar nada)
    const simCtx = inst.channel === 'simulado' ? { simulacao: true, simAgenda: false } : {};
    const r = await pensar(hist, { phone, name, fotos: [], handoff: null, iid, media, ...simCtx });
    falhas.delete(key);            // o motor respondeu: a contagem de falhas volta a zero
    if (!r.text) { contaSilencio('vazio', `${name || phone}: modelo devolveu resposta vazia`); return; }
    if (r.vazio) contaSilencio('vazio', `${name || phone}: modelo devolveu resposta vazia (foi enviada a resposta de reserva)`);
    if (r.handoff) { saveConv(iid, phone, { handoff: 1, motivo: r.handoff }); log('warn', 'ia', `🙋 ${name || phone} precisa de corretor: ${r.handoff}`); }
    const pergunta = hist[hist.length - 1].content.slice(-500);
    // O cancelamento já foi feito no CRM dentro da ferramenta (nos dois modos): aqui só
    // fica registrado o que aconteceu (funil local, grupo e etiqueta).
    if (r.cancelada) await concluirCancelamento(iid, phone, name, r);
    // o cliente avisou que está chegando: o corretor fica sabendo no grupo de visitas
    if (r.chegada) {
      try { run('UPDATE ia_visitas SET chegou=? WHERE id=?', Date.now(), r.chegada.id); } catch {}
      avisarChegada({ ...r.chegada, quando: quandoTexto(r.chegada.inicio) || r.chegada.quando, titulo: r.chegada.titulo }, phone, name);
      log('info', 'ia', `🚶 ${name || phone} avisou que está chegando na visita (${r.chegada.inicio})`);
    }
    if (modo === 'auto') {
      // última checagem: chegou mensagem nova ou humano assumiu enquanto a IA pensava?
      const s2 = conv(iid, phone);
      if (again.has(key)) {
        // a resposta ficou velha: o horário que ela tinha reservado volta para a agenda
        if (r.visita) await liberarVisita({ visita: r.visita }, phone, 'resposta substituída por mensagem nova');
        log('info', 'ia', `Resposta de ${name || phone} descartada: chegou mensagem nova enquanto a IA pensava — respondendo de novo`);
        return;
      }
      if (s2.paused_until > Date.now()) { contaSilencio('pausa', `${name || phone}: humano assumiu enquanto a IA pensava`); return; }
      // A visita já está na agenda do CRM: ela vale mesmo que a mensagem falhe. Registra
      // ANTES de enviar para o corretor ver a etiqueta e o aviso no grupo na hora.
      if (r.visita) await concluirVisita(iid, phone, name, r.visita, r.lead);
      await enviar(inst, phone, r.text, r.fotos);
      // mensagens seguintes (ex.: "quando estiver chegando, me avisa?"), uma atrás da outra
      for (const x of r.extras || []) { await sleep(1500); try { await enviar(inst, phone, x, []); } catch (e) { log('warn', 'ia', `Não consegui mandar a mensagem seguinte: ${e.message}`); } }
      saveConv(iid, phone, { respostas: (conv(iid, phone).respostas || 0) + 1 });
      falhas.delete(key); fila.delete(key);
      log('info', 'ia', `Respondeu ${name || phone} em ${((Date.now() - t0) / 1000).toFixed(0)}s${r.trace.length ? ' · ' + r.trace.map(x => x.ferramenta).join(', ') : ''}`);
    } else {
      // chegou mensagem nova enquanto a IA pensava: essa sugestão já nasceu velha. Antes ela
      // era gravada assim mesmo e ficavam DUAS pendentes (a velha prendendo horário na agenda
      // pra sempre); agora é descartada e a próxima rodada (again) escreve a certa.
      if (again.has(key)) {
        if (r.visita) await liberarVisita({ visita: r.visita }, phone, 'sugestão substituída por mensagem nova');
        log('info', 'ia', `Sugestão de ${name || phone} descartada: chegou mensagem nova enquanto a IA pensava — escrevendo de novo`);
        return;
      }
      // qualquer sugestão pendente que ainda exista (ex.: gerada pelo "Forçar sugestão") sai
      // de cena antes — e devolve o horário que ela tinha reservado
      run("UPDATE ia_sugestoes SET status='substituida' WHERE instance_id=? AND phone=? AND status='pendente'", iid, phone);
      await liberarSugestao(iid, phone, 'sugestão nova');
      // no copiloto a visita fica guardada na sugestão: só vale depois que o humano aprovar
      run('INSERT INTO ia_sugestoes(instance_id,phone,name,pergunta,texto,fotos,ferramentas,status,created_at,visita) VALUES(?,?,?,?,?,?,?,?,?,?)',
        iid, phone, name || '', pergunta, [r.text, ...(r.extras || [])].join('\n\n'), JSON.stringify(r.fotos), JSON.stringify(r.trace), 'pendente', Date.now(),
        r.visita ? JSON.stringify({ visita: r.visita, lead: r.lead || null }) : null);
      fila.delete(key);
      log('info', 'ia', `Sugestão pronta para ${name || phone} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    }
    emit({ type: 'ia' });
  } catch (e) {
    // Qualquer falha do motor (nuvem, Ollama, CRM, rede) deixava o cliente no vácuo:
    // existia um log, mas ninguém avisava ninguém — a conversa ficava muda por 1 ou 2 horas.
    // Agora a IA pede desculpa, avisa que a equipe assume e a conversa vai para o painel.
    const nuvemTravada = !!(e && e.nuvemTravada);
    const msg = String(e?.message || e);
    const tentativas = (falhas.get(key) || 0) + 1; falhas.set(key, tentativas);
    again.delete(key);                    // não deixa o finally reagendar em paralelo
    if (tentativas <= 1 && !nuvemTravada) {
      log('warn', 'ia', `Falha ao atender ${name || phone} (tentativa ${tentativas}): ${msg} — tentando de novo em 8s`);
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => { timers.delete(key); atender(iid, phone, name).catch(() => {}); }, 8000));
      return;
    }
    try {
      const inst = getInst(iid);
      saveConv(iid, phone, { handoff: 1, motivo: nuvemTravada ? 'IA na nuvem indisponível (modo só a nuvem)' : `falha da IA: ${msg.slice(0, 120)}` });
      if (inst && inst.status === 'open' && inst.channel !== 'simulado' && c.mode === 'auto') {
        await enviar(inst, phone, 'Oi! Teu atendimento automático deu uma instabilidade agora 😕 Já chamo um corretor da equipe para te atender por aqui — é só aguardar um instantinho.', [], 'ia');
      }
      contaSilencio('falha', `${name || phone}: ${msg}`);
      log('error', 'ia', `${nuvemTravada ? '☁️ IA na nuvem fora do ar' : 'Falha ao atender'} — ${name || phone} foi passado para um corretor: ${msg}`);
      emit({ type: 'ia' });
    } catch (e2) { log('error', 'ia', `Falha ao passar ${name || phone} para humano: ${e2.message}`); }
    return;
  } finally {
    busy.delete(key);
    emit({ type: 'atendimento' });  // acabou de analisar (deu sugestão, respondeu sozinha, ou desistiu)
    if (again.delete(key)) setTimeout(() => atender(iid, phone, name).catch(() => {}), 500);
  }
}
// true enquanto a IA está lendo/montando a resposta dessa conversa (debounce já passou,
// motor rodando). O painel usa isso para mostrar "Analisando…" na mensagem do cliente.
export const analisando = (iid, phone) => busy.has(chaveConversa(iid, phone));

// Botão "forçar sugestão" no painel do Atendimento: o atendente pede pra IA analisar a
// conversa INTEIRA agora e gerar uma sugestão na hora, sem esperar o debounce, sem depender
// do modo configurado (mesmo em Automático isso NUNCA manda sozinho — só cria a sugestão
// pro humano revisar) e ignorando pausa/handoff/limite — é um pedido explícito da pessoa,
// não um gatilho automático. Existe porque, testando com a equipe, às vezes a sugestão
// simplesmente não aparecia (nova mensagem do cliente invalida a sugestão anterior — se a
// IA não conseguia terminar a próxima a tempo, ou falhava, ficava tudo em branco) — isso dá
// pra pessoa uma saída na hora, em vez de ficar esperando ou ficar sem entender o que houve.
export async function forcarSugestao(iid, phone, name) {
  const key = chaveConversa(iid, phone);
  if (busy.has(key)) throw new IaError('A IA já está analisando essa conversa — aguarde um instante');
  const inst = getInst(iid); if (!inst) throw new IaError('Número não encontrado');
  const canal = inst.channel || 'whatsapp';
  if (!['whatsapp', 'simulado'].includes(canal)) throw new IaError('A IA só atende WhatsApp (e a conversa de treino do simulador)');
  if (canal !== 'simulado' && inst.status !== 'open') throw new IaError('Esse número está desconectado');
  // última fala é da equipe ("avisamos sim"): não tem pergunta do cliente pra responder — era
  // aí que ela inventava uma oferta do nada (21/12). Checa antes de mexer em qualquer coisa.
  const ultMsg = q1('SELECT direction FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 1', iid, phone);
  if (ultMsg?.direction === 'out') throw new IaError('A última mensagem da conversa é da equipe — a IA sugere quando o cliente escrever de novo');
  clearTimeout(timers.get(key)); again.delete(key);
  busy.add(key);
  try {
    // a sugestão anterior sai logo de cara (antes até do aviso pro painel): se ficasse pendente
    // enquanto a IA pensa, a tela mostrava a VELHA de novo no meio da análise ("Gerar outra"
    // parecia não ter feito nada). E se ela tinha reservado um horário, ele precisa estar livre
    // de novo — senão a nova tentativa acha o próprio horário "ocupado".
    const anterior = q1("SELECT texto FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente' ORDER BY id DESC LIMIT 1", iid, phone)?.texto || '';
    run("UPDATE ia_sugestoes SET status='substituida' WHERE instance_id=? AND phone=? AND status='pendente'", iid, phone);
    emit({ type: 'atendimento' });
    await liberarSugestao(iid, phone, 'sugestão refeita no painel');
    // histórico antigo: só se nunca foi puxado, e sem deixar a pessoa esperando mais de 10s
    if (canal === 'whatsapp' && !jaBuscouHistorico(iid, phone)) {
      const busca = buscarHistorico(inst, phone).catch(e => { log('warn', 'ia', `Não consegui buscar o histórico antigo de ${name || phone} (sugestão forçada): ${e.message}`); });
      await Promise.race([busca, sleep(10000)]);
    }
    // lidoAte=0: ignora "o que já foi lido" e relê a conversa inteira (até o LIMIT do histórico),
    // mesmo que a última fala já seja do atendente — a pessoa pediu pra IA olhar de novo agora.
    const hist = historico(iid, phone, 0);
    if (!hist.length) throw new IaError('Essa conversa ainda não tem nenhuma mensagem pra analisar');
    const t0 = Date.now();
    // o botão do painel não sabe o nome do cliente: pega o último nome que o WhatsApp mandou
    if (!name) name = q1("SELECT name FROM inbox WHERE instance_id=? AND phone=? AND name<>'' ORDER BY ts DESC LIMIT 1", iid, phone)?.name || '';
    let media = null; try { media = fotoPendente(iid, phone); } catch {}
    const simCtx = canal === 'simulado' ? { simulacao: true, simAgenda: false } : {};
    const r = await pensar(hist, { phone, name, fotos: [], handoff: null, iid, media, evitar: anterior, ...simCtx });
    if (!r.text) throw new IaError('A IA não conseguiu gerar uma sugestão pra essa conversa agora — tente de novo em alguns segundos');
    const pergunta = hist[hist.length - 1].content.slice(-500);
    run('INSERT INTO ia_sugestoes(instance_id,phone,name,pergunta,texto,fotos,ferramentas,status,created_at,visita) VALUES(?,?,?,?,?,?,?,?,?,?)',
      iid, phone, name || '', pergunta, [r.text, ...(r.extras || [])].join('\n\n'), JSON.stringify(r.fotos), JSON.stringify(r.trace), 'pendente', Date.now(),
      r.visita ? JSON.stringify({ visita: r.visita, lead: r.lead || null }) : null);
    log('info', 'ia', `Sugestão forçada manualmente para ${name || phone} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    emit({ type: 'ia' });
    return q1("SELECT id, texto FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente' ORDER BY id DESC LIMIT 1", iid, phone);
  } finally { busy.delete(key); emit({ type: 'atendimento' }); }
}

/* ---------------- "Perguntar à IA": chat da EQUIPE com a IA ----------------
   O atendente conversa com a IA ao lado da conversa do cliente, pra tirar dúvida ("o que esse
   cliente quer?", "resume pra mim", "qual o depósito pra alugar?", "tem casa parecida mais
   barata?", "escreve uma resposta educada dizendo que..."). A IA aqui fala com o ATENDENTE,
   nunca com o cliente: não manda nada no WhatsApp, não marca visita, não mexe no CRM — só lê
   a conversa, as regras oficiais da imobiliária e consulta imóveis. Quando ela escreve uma
   mensagem pronta pro cliente, vem marcada entre ---MENSAGEM--- e ---FIM--- e o painel mostra
   um botão "Usar na resposta" (que só coloca o texto na caixa — quem manda é a pessoa). */
const ASSIST_TOOLS = ['buscar_imoveis', 'detalhe_imovel'];   // só leitura
export async function assistente(iid, phone, mensagens, quem = '') {
  const c = cfg();
  const inst = getInst(iid); if (!inst) throw new IaError('Número não encontrado');
  const chat = (Array.isArray(mensagens) ? mensagens : []).slice(-16)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').trim().slice(0, 2500) }))
    .filter(m => m.content);
  if (!chat.length || chat[chat.length - 1].role !== 'user') throw new IaError('Escreva sua pergunta');
  const tz = getS('timezone') || 'America/Sao_Paulo';
  const quando = ts => new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ts);
  const rows = q('SELECT * FROM (SELECT direction,text,ts,id,autor FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 40) ORDER BY ts,id', iid, phone);
  const nome = q1("SELECT name FROM inbox WHERE instance_id=? AND phone=? AND name<>'' ORDER BY ts DESC LIMIT 1", iid, phone)?.name || '';
  const quemFalou = r => r.direction === 'in' ? 'CLIENTE' : r.autor === 'ia' ? `${c.nome} (IA)` : r.autor === 'campanha' ? 'CAMPANHA (disparo)' : r.autor ? `ATENDENTE ${r.autor}` : 'EQUIPE (pelo celular)';
  const conversa = rows.map(r => `[${quando(r.ts)}] ${quemFalou(r)}: ${String(r.text || '').replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
  const st = conv(iid, phone);
  const sug = q1("SELECT texto FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente' ORDER BY id DESC LIMIT 1", iid, phone)?.texto || '';
  let regras = ''; try { regras = await conhecimento(); } catch {}
  const situacao = [st.handoff ? `a IA passou pra um corretor (${st.motivo || 'sem motivo'})` : '', st.paused_until > Date.now() ? `a IA está pausada nessa conversa (${st.motivo || 'pausada'})` : '', sug ? `tem uma sugestão da IA esperando: «${sug.slice(0, 400)}»` : ''].filter(Boolean).join('; ');
  const sistema = `Você é a ASSISTENTE INTERNA da equipe da ${c.empresa}. Quem fala com você agora é o ATENDENTE${quem ? ` (${quem})` : ''} — NÃO é o cliente. Você ajuda ele a atender melhor: tira dúvida, resume a conversa, explica o que o cliente quer, lembra as regras da imobiliária, procura imóveis e escreve mensagens prontas quando ele pedir.
Agora: ${agoraTexto()}.

COMO RESPONDER
- Português do Brasil, direto e curto (o atendente está no meio do atendimento). Pode usar tópicos curtos.
- Fale com o ATENDENTE ("o cliente quer…", "sugiro…"), nunca como se estivesse falando com o cliente — a não ser dentro da mensagem pronta (abaixo).
- Use SÓ o que está na conversa, nas informações oficiais e no que as ferramentas devolverem. Se não souber, diga que não tem essa informação — nunca invente valor, regra, endereço ou disponibilidade.
- Você NÃO manda mensagem pro cliente, NÃO marca visita e NÃO altera nada: só consulta. Se o atendente pedir pra fazer algo assim, explique que é ele quem faz pelo painel.
- Pode mostrar o código dos imóveis e o link do anúncio pro atendente (ele usa isso pra achar o imóvel).
- Quando o atendente pedir uma mensagem pronta pro cliente (ou quando ajudar muito), escreva a mensagem — do jeito que vai pro WhatsApp, curta, cordial, sem prometer o que não está confirmado — e coloque ela SOZINHA entre duas linhas exatamente assim:
---MENSAGEM---
(texto da mensagem para o cliente)
---FIM---

CONVERSA COM O CLIENTE${nome ? ` (${nome})` : ''} — canal ${inst.channel || 'whatsapp'}, número ${inst.label || ''}
${conversa || '(essa conversa ainda não tem mensagens)'}
${situacao ? `\nSITUAÇÃO AGORA: ${situacao}` : ''}

INFORMAÇÕES OFICIAIS DA IMOBILIÁRIA
${regras || '(as informações oficiais não carregaram agora — se a pergunta depender delas, diga que não conseguiu consultar)'}
${c.instrucoes ? `\nINSTRUÇÕES DO DONO PARA O ATENDIMENTO\n${String(c.instrucoes).slice(0, 2500)}` : ''}`;
  const msgs = [{ role: 'system', content: sistema }, ...chat];
  const tools = (c.crm || c.crmToken) ? TOOLS_ALL.filter(t => ASSIST_TOOLS.includes(t.function.name)) : undefined;
  // as ferramentas de busca corrigem os filtros pelo que foi FALADO — aqui o "falado" é a
  // pergunta do atendente + o que o cliente escreveu
  const falas = [...rows.filter(r => r.direction === 'in').map(r => r.text), ...chat.filter(m => m.role === 'user').map(m => m.content)].join('\n');
  const ctx = { falas, ultimo: chat[chat.length - 1].content, fotos: [], vistos: [], simulacao: true, assistente: true };
  const consultas = [];
  let text = '';
  for (let round = 0; round < 4; round++) {
    const d = await modelo(c, msgs, round < 3 ? tools : undefined, 700);
    const m = d.message || {};
    const tcs = m.tool_calls || [];
    if (tcs.length && round < 3) {
      msgs.push({ role: 'assistant', content: m.content || '', tool_calls: tcs });
      for (const tc of tcs) {
        const fn = tc.function?.name; let args = tc.function?.arguments || {};
        if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch { args = {}; } }
        let out;
        if (!ASSIST_TOOLS.includes(fn)) out = { erro: 'Essa ferramenta não está disponível aqui — você só pode consultar.' };
        else { try { out = await runTool(fn, args, ctx); } catch (e) { out = { erro: 'Não deu pra consultar agora: ' + e.message }; } }
        // o texto de "como mostrar pro cliente" da busca não vale aqui (quem lê é o atendente)
        if (out && typeof out === 'object') { delete out.como_mostrar; delete out.abertura; }
        consultas.push(fn);
        msgs.push({ role: 'tool', content: JSON.stringify(out).slice(0, 6000), tool_name: fn, tool_call_id: tc.id });
      }
      continue;
    }
    text = String(m.content || '');
    break;
  }
  text = limparLixoTool(text.replace(/<think>[\s\S]*?<\/think>/gi, '')).trim();
  if (!text) throw new IaError('A IA não conseguiu responder agora — tente de novo em alguns segundos');
  // separa a mensagem pronta (se tiver) pro botão "Usar na resposta"
  const mm = text.match(/-{3}\s*MENSAGEM\s*-{3}\s*\n?([\s\S]*?)\n?\s*-{3}\s*FIM\s*-{3}/i);
  const pronta = mm ? polir(mm[1].trim(), c.nome) : '';
  const explicacao = mm ? text.replace(mm[0], '').trim() : text;
  log('info', 'ia', `Assistente respondeu ${quem || 'atendente'} sobre ${nome || phone}${consultas.length ? ' · ' + consultas.join(', ') : ''}`);
  return { texto: explicacao, mensagem: pronta || null, consultas };
}

const mark = id => { if (id) try { run('INSERT OR IGNORE INTO ia_enviadas(external_id,ts) VALUES(?,?)', id, Date.now()); } catch {} };
async function enviar(inst, phone, text, fotos = [], autorIa = 'ia') {
  // simulador: não existe WhatsApp de verdade, a mensagem só entra na conversa de treino
  if (inst.channel === 'simulado') {
    run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,?)", inst.id, phone, '', 'out', text, null, Date.now(), autorIa);
    emit({ type: 'inbox' }); return;
  }
  // Messenger: o envio sai pelo serviço do Facebook (a Evolution é só do WhatsApp)
  if ((inst.channel || 'whatsapp') === 'messenger') {
    const { sendMessage } = await import('./msn.js');
    const r = await sendMessage(inst, phone, text);
    const ext = (r && r.id) ? 'msn:' + r.id : null;
    mark(ext);
    try { run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,?)", inst.id, phone, '', 'out', text, ext, Date.now(), autorIa); } catch { if (ext) run('UPDATE inbox SET autor=? WHERE external_id=?', autorIa, ext); }
    emit({ type: 'inbox' });
    return;
  }
  const typing = Math.min(6000, 1200 + text.length * 35);
  const ext = await sendText(inst.name, phone, text, typing); mark(ext);
  try { run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor) VALUES(?,?,?,?,?,?,?,1,?)", inst.id, phone, '', 'out', text, ext, Date.now(), autorIa); } catch { if (ext) run('UPDATE inbox SET autor=? WHERE external_id=?', autorIa, ext); }
  for (const f of (fotos || []).slice(0, 4)) {
    await sleep(900);
    try { const id = await sendMedia(inst.name, phone, { media_url: f.url, media_type: 'image', media_mimetype: 'image/jpeg', media_name: 'foto.jpg' }, f.legenda || '', 800); mark(id);
      let linhaId;
      try { linhaId = run("INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,read,autor,media_url,media_tipo,media_nome) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)", inst.id, phone, '', 'out', f.legenda || '', id, Date.now(), autorIa, f.url, 'image', 'foto.jpg').id; }
      catch { if (id) run('UPDATE inbox SET autor=? WHERE external_id=?', autorIa, id); }
      // Guarda uma cópia local da foto do imóvel em segundo plano (ver guardaMediaExterna em
      // lib/db.js): a URL do CRM pode não durar, então o painel passa a exibir a cópia local
      // (media_id) assim que o download terminar — sem await aqui de propósito, pra um CRM
      // lento ou fora do ar não atrasar o envio das próximas fotos nem a resposta ao cliente.
      // (AsyncLocalStorage mantém a empresa certa nessa cadeia mesmo sem o await.)
      if (linhaId) guardaMediaExterna(inst.id, phone, f.url).then(mediaId => {
        if (mediaId) run('UPDATE inbox SET media_id=?, media_url=NULL WHERE id=?', mediaId, linhaId);
      }).catch(() => {}); }
    catch (e) { log('warn', 'ia', `Não foi possível enviar uma foto: ${e.message}`); }
  }
  emit({ type: 'inbox' });
}

/* ---------------- copiloto: aprovar / descartar ---------------- */
// fotos/ferramentas/visita vêm de colunas TEXT (JSON em texto): uma linha com dado corrompido
// não pode derrubar a lista inteira de sugestões pendentes de todo mundo no painel — por isso
// os três têm o mesmo try/catch (antes só "visita" tinha; uma linha ruim em "fotos" ou
// "ferramentas" bastava pra /api/ia/sugestoes inteiro voltar 500 pra todos os atendentes).
const jsonSeguro = (s, def) => { try { return s ? JSON.parse(s) : def; } catch { return def; } };
export const sugestoes = () => q(`SELECT s.*, i.label instance_label FROM ia_sugestoes s LEFT JOIN instances i ON i.id=s.instance_id
  WHERE s.status='pendente' ORDER BY s.created_at DESC LIMIT 100`).map(s => ({ ...s, fotos: jsonSeguro(s.fotos, []), ferramentas: jsonSeguro(s.ferramentas, []),
    visita: jsonSeguro(s.visita, null) }));
export async function aprovar(id, texto, quem = '') {
  const s = q1("SELECT * FROM ia_sugestoes WHERE id=? AND status='pendente'", id); if (!s) throw new IaError('Sugestão não está mais pendente');
  const inst = getInst(s.instance_id); if (!inst || inst.status !== 'open') throw new IaError('Esse número está desconectado');
  run("UPDATE ia_sugestoes SET status='enviando' WHERE id=?", id);
  try { await enviar(inst, s.phone, String(texto || s.texto).trim(), JSON.parse(s.fotos || '[]'), 'ia'); }
  catch (e) { run("UPDATE ia_sugestoes SET status='pendente' WHERE id=?", id); throw new IaError(e.message); }
  const editou = !!(texto && texto.trim() !== s.texto);
  run("UPDATE ia_sugestoes SET status=?, texto=?, original=?, visita=NULL, quem=? WHERE id=?", editou ? 'editada' : 'aprovada', String(texto || s.texto).trim(), editou ? s.texto : null, quem || '', id);
  // a visita que a IA tinha reservado só passa a valer (agenda local, grupo e funil) depois do "Enviar"
  let v = null; try { v = s.visita ? JSON.parse(s.visita) : null; } catch {}
  if (v?.visita) await concluirVisita(s.instance_id, s.phone, s.name, v.visita, v.lead);
  saveConv(s.instance_id, s.phone, { respostas: (conv(s.instance_id, s.phone).respostas || 0) + 1 });
  emit({ type: 'ia' }); return { ok: true };
}
export async function descartar(id) {
  const s = q1('SELECT * FROM ia_sugestoes WHERE id=?', id);
  run("UPDATE ia_sugestoes SET status='descartada' WHERE id=? AND status='pendente'", id);
  // a sugestão descartada não pode deixar o cliente com horário preso na agenda
  if (s && s.visita) { await liberarVisita(s.visita, s.phone, 'sugestão descartada'); run('UPDATE ia_sugestoes SET visita=NULL WHERE id=?', id); }
  emit({ type: 'ia' }); return { ok: true };
}

/* ---------------- humano respondeu pelo celular → IA sai de cena ---------------- */
export function onOutbound(inst, phone, extId) {
  if (!extId) return;
  setTimeout(() => {
    if (q1('SELECT 1 FROM ia_enviadas WHERE external_id=?', extId)) return;           // foi a própria IA
    if (q1('SELECT 1 FROM messages WHERE external_id=?', extId)) return;              // foi disparo de campanha
    const c = cfg(); if (!c.enabled) return;
    const s = conv(inst.id, phone); if (s.paused_until > Date.now() + 60e3) return;
    saveConv(inst.id, phone, { paused_until: Date.now() + c.pausaH * 3600e3, motivo: 'um atendente respondeu' });
    run("UPDATE ia_sugestoes SET status='substituida' WHERE instance_id=? AND phone=? AND status='pendente'", inst.id, phone);
    // o horário que a IA tinha reservado volta para a agenda: o humano assume, a reserva não
    liberarSugestao(inst.id, phone, 'atendente humano assumiu').catch(() => {});
    log('info', 'ia', `Atendente humano assumiu ${phone} — IA pausada por ${c.pausaH}h`); emit({ type: 'ia' });
  }, 5000);
}

/* ---------------- painel ---------------- */
export const conversasIa = () => q(`SELECT a.*, i.label instance_label,
  COALESCE((SELECT name FROM inbox x WHERE x.instance_id=a.instance_id AND x.phone=a.phone AND name<>'' ORDER BY ts DESC LIMIT 1),'') name
  FROM ia_conversas a LEFT JOIN instances i ON i.id=a.instance_id WHERE a.handoff=1 OR a.paused_until>? OR a.pergunta<>'' ORDER BY a.updated_at DESC LIMIT 100`, Date.now());
export const resumoIa = () => {
  const d0 = Date.now() - 86400e3;
  return { pendentes: q1("SELECT COUNT(*) n FROM ia_sugestoes WHERE status='pendente'").n,
    corretor: q1('SELECT COUNT(*) n FROM ia_conversas WHERE handoff=1').n,
    respondidas_24h: q1('SELECT COUNT(*) n FROM ia_enviadas WHERE ts>?', d0).n,
    silencio: resumoSilencio() };
};
// painel do admin: como cada atendente está usando as sugestões da IA — quantas aprovou
// como veio, quantas editou antes de mandar, e quantas descartou. 'quem' só existe quando
// alguém aprovou pelo atendimento (a aba "Aprovar respostas" do admin também grava).
export function metricasSugestoes(dias = 30) {
  const d0 = Date.now() - Math.max(1, dias) * 86400e3;
  const porPessoa = q(`SELECT COALESCE(NULLIF(quem,''),'(sem registro)') quem,
      SUM(status='aprovada') aprovadas, SUM(status='editada') editadas, COUNT(*) total
    FROM ia_sugestoes WHERE status IN ('aprovada','editada') AND created_at>? GROUP BY quem ORDER BY total DESC`, d0);
  const descartadas = q1("SELECT COUNT(*) n FROM ia_sugestoes WHERE status='descartada' AND created_at>?", d0).n;
  const geradas = q1('SELECT COUNT(*) n FROM ia_sugestoes WHERE created_at>?', d0).n;
  return { dias, geradas, descartadas, porPessoa };
}
setInterval(() => forEachCompany(() => { try { run('DELETE FROM ia_enviadas WHERE ts<?', Date.now() - 30 * 86400e3); run("DELETE FROM ia_sugestoes WHERE status<>'pendente' AND created_at<?", Date.now() - 30 * 86400e3); } catch {} }), 6 * 3600e3).unref();

/* ---------------- LEMBRETE DA VISITA ----------------
   A IA lembra o cliente: na véspera (ex.: 18:00 do dia anterior) e algumas horas antes
   (ex.: 2h antes, já pedindo para avisar quando estiver chegando). Antes de mandar,
   confere no CRM se a visita continua marcada — se o corretor cancelou, não lembra. */
async function varrerLembretes() {
  const cc = clienteConfig(); const c = cfg();
  if (!cc.lembrete || !c.enabled) return;
  const agora = Date.now();
  const rows = q("SELECT * FROM ia_visitas WHERE status='marcada' AND instance_id>0 AND inicio IS NOT NULL AND (lembrete_vespera IS NULL OR lembrete_horas IS NULL)");
  for (const v of rows) {
    const t = epochDe(v.inicio); if (!t) continue;
    if (agora > t) { run('UPDATE ia_visitas SET lembrete_vespera=COALESCE(lembrete_vespera,0), lembrete_horas=COALESCE(lembrete_horas,0) WHERE id=?', v.id); continue; }
    let tipo = null;
    // véspera: no dia anterior, a partir da hora escolhida (só se a visita foi marcada com antecedência)
    if (v.lembrete_vespera == null) {
      if (!cc.vespera || t - (v.ts || 0) < 20 * 3600e3) run('UPDATE ia_visitas SET lembrete_vespera=0 WHERE id=?', v.id);
      else {
        const vesp = epochDe(new Intl.DateTimeFormat('en-CA', { timeZone: getS('timezone') || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t - 86400e3)) + ' ' + cc.horaVespera);
        if (vesp && agora >= vesp) { if (t - agora > 4 * 3600e3) tipo = 'vespera'; else run('UPDATE ia_visitas SET lembrete_vespera=0 WHERE id=?', v.id); }
      }
    }
    // horas antes
    if (!tipo && v.lembrete_horas == null) {
      const h = cc.horasAntes * 3600e3;
      if (!h || t - (v.ts || 0) < h + 30 * 60e3) run('UPDATE ia_visitas SET lembrete_horas=0 WHERE id=?', v.id);
      else if (agora >= t - h) tipo = 'horas';
    }
    if (!tipo) continue;
    const col = tipo === 'vespera' ? 'lembrete_vespera' : 'lembrete_horas';
    const inst = getInst(v.instance_id);
    if (!inst || inst.status !== 'open') continue;                 // tenta de novo no próximo minuto
    // a visita ainda está no CRM? (o corretor pode ter cancelado ou remarcado)
    try {
      const lista = await crm('ia_visitas_do_cliente', { p_whatsapp: v.phone });
      if (Array.isArray(lista) && v.visita_id && !JSON.stringify(lista).includes(String(v.visita_id))) {
        run("UPDATE ia_visitas SET status='cancelada' WHERE id=?", v.id);
        log('info', 'ia', `Lembrete não enviado: a visita ${v.visita_id} não está mais marcada no CRM`); continue;
      }
    } catch {}
    run(`UPDATE ia_visitas SET ${col}=? WHERE id=?`, Date.now(), v.id);    // marca antes: nunca manda duas vezes
    try {
      await enviar(inst, v.phone, textoLembrete(v, tipo), [], 'ia');
      log('info', 'ia', `⏰ Lembrete de visita (${tipo === 'vespera' ? 'véspera' : cc.horasAntes + 'h antes'}) enviado para ${v.cliente || v.phone}`);
    } catch (e) { run(`UPDATE ia_visitas SET ${col}=NULL WHERE id=?`, v.id); log('warn', 'ia', `Não consegui mandar o lembrete de visita: ${e.message}`); }
  }
}
setInterval(() => forEachCompanyAsync(() => varrerLembretes().catch(e => log('warn', 'ia', `Lembretes de visita: ${e.message}`))), 60000).unref();

/* ---------------- LEMBRETE PÓS-VISITA ----------------
   Um tempo depois da visita (padrão: 20h), se o lead ainda não voltou a falar e a visita
   continua marcada (ninguém cancelou), manda uma mensagem puxando assunto — "como foi,
   ainda está em dúvida?" — pra não deixar esfriar só porque ninguém retomou o contato.
   Desligado por padrão: é mensagem nova, não pedida, então só manda quem ligar. */
async function varrerPosVisita() {
  const cc = clienteConfig(); const c = cfg();
  if (!cc.posVisita || !c.enabled) return;
  const agora = Date.now();
  const rows = q("SELECT * FROM ia_visitas WHERE status='marcada' AND instance_id>0 AND inicio IS NOT NULL AND posvisita IS NULL");
  for (const v of rows) {
    const t = epochDe(v.inicio); if (!t) continue;
    if (agora < t + cc.horasPos * 3600e3) continue;             // ainda não passou o prazo configurado
    const inst = getInst(v.instance_id);
    if (!inst || inst.status !== 'open') continue;               // tenta de novo no próximo minuto
    // a visita ainda está no CRM? (o corretor pode ter cancelado direto por lá, sem passar pelo WhatsApp)
    try {
      const lista = await crm('ia_visitas_do_cliente', { p_whatsapp: v.phone });
      if (Array.isArray(lista) && v.visita_id && !JSON.stringify(lista).includes(String(v.visita_id))) {
        run("UPDATE ia_visitas SET status='cancelada' WHERE id=?", v.id);
        log('info', 'ia', `Lembrete pós-visita não enviado: a visita ${v.visita_id} não está mais marcada no CRM`); continue;
      }
    } catch {}
    run('UPDATE ia_visitas SET posvisita=? WHERE id=?', Date.now(), v.id);   // marca antes: nunca manda duas vezes
    try {
      await enviar(inst, v.phone, textoPosVisita(v), [], 'ia');
      log('info', 'ia', `📍 Lembrete pós-visita enviado para ${v.cliente || v.phone} (${cc.horasPos}h depois)`);
    } catch (e) { run('UPDATE ia_visitas SET posvisita=NULL WHERE id=?', v.id); log('warn', 'ia', `Não consegui mandar o lembrete pós-visita: ${e.message}`); }
  }
}
setInterval(() => forEachCompanyAsync(() => varrerPosVisita().catch(e => log('warn', 'ia', `Lembrete pós-visita: ${e.message}`))), +process.env.POSVISITA_POLL_MS || 60000).unref();
export { textoLembrete };
export const _teste = { escolhaDoCliente, opcoesOferecidas, nomeDaFala, nomeNaConversa, enxuto, apresentacaoImoveis, travaConsistencia };   // usado só pelos testes

/* ---------------- o sistema reiniciou: ninguém fica no vácuo ----------------
   A espera "o cliente terminar de digitar" (debounce) e as novas tentativas ficam só na
   memória. Se o ZapFlow reinicia (atualização, queda de luz, Docker reiniciando, travou e
   voltou), toda mensagem que estava nessa espera era perdida em silêncio — o cliente tinha
   escrito, a conversa terminava com a fala dele e nada acontecia. Agora, logo depois de
   subir, a IA olha as conversas das últimas 3h que terminam com fala do cliente sem
   resposta e retoma (uma por vez, espaçadas). Pausa/corretor continuam valendo: quem
   decide é o atender(), igual a uma mensagem nova. */
export function retomarPendentesDoReinicio(horas = 3) {
  // só no Automático: é onde um cliente ficaria SEM resposta. No copiloto isso gerava uma
  // sugestão pra cada conversa das últimas horas, todas de uma vez, logo depois de reiniciar.
  const c = cfg(); if (!c.enabled || c.mode !== 'auto') return 0;
  const desde = Date.now() - horas * 3600e3;
  const cands = q(`SELECT DISTINCT b.instance_id, b.phone FROM inbox b JOIN instances ins ON ins.id=b.instance_id
    WHERE b.direction='in' AND b.ts>? AND COALESCE(ins.channel,'whatsapp')='whatsapp'`, desde);
  let n = 0;
  for (const cnd of cands) {
    const iid = cnd.instance_id, phone = cnd.phone, key = chaveConversa(iid, phone);
    if (c.instances.length && !c.instances.includes(iid)) continue;
    if (c.ignorar.includes(String(phone).slice(-8))) continue;
    if (busy.has(key) || timers.has(key)) continue;
    const ult = q1('SELECT direction, name FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 1', iid, phone);
    if (!ult || ult.direction !== 'in') continue;                       // já foi respondida
    if (c.mode !== 'auto' && q1("SELECT 1 FROM ia_sugestoes WHERE instance_id=? AND phone=? AND status='pendente'", iid, phone)) continue;   // já tem sugestão esperando
    const name = ult.name || q1("SELECT name FROM inbox WHERE instance_id=? AND phone=? AND name<>'' ORDER BY ts DESC LIMIT 1", iid, phone)?.name || '';
    timers.set(key, setTimeout(() => { timers.delete(key); atender(iid, phone, name).catch(e => log('error', 'ia', e.message)); }, 3000 + n * 6000));
    n++;
  }
  if (n) log('info', 'ia', `↩️ ZapFlow reiniciou: ${n} conversa(s) tinham mensagem do cliente sem resposta — a IA vai retomar uma por uma`);
  return n;
}
// 60s depois de subir: dá tempo das conexões do WhatsApp voltarem (senão vai tudo pra fila de "desconectado")
if (!process.env.ZAPFLOW_SEM_RETOMADA) setTimeout(() => forEachCompany(() => { try { retomarPendentesDoReinicio(); } catch (e) { log('warn', 'ia', `Retomada pós-reinício: ${e.message}`); } }), +process.env.RETOMADA_MS || 60000).unref();

/* ---------------- pergunta que ficou sem resposta ----------------
   O cliente escreveu, a conversa estava pausada (ou esperando corretor) e a fala dele
   morreu ali. Quando a pausa acaba sozinha, a IA pega a pergunta e responde — o cliente
   não fica esperando sem retorno. */
setInterval(() => forEachCompany(() => {
  try {
    const c = cfg(); if (!c.enabled) return;
    const agora = Date.now();
    const linhas = q("SELECT instance_id,phone,pergunta_nome FROM ia_conversas WHERE pergunta<>'' AND handoff=0 AND paused_until<? AND paused_until>0", agora);
    for (const l of linhas) {
      const key = chaveConversa(l.instance_id, l.phone);
      if (busy.has(key) || timers.has(key)) continue;
      limpaPergunta(l.instance_id, l.phone);
      const ult = q1("SELECT direction FROM inbox WHERE instance_id=? AND phone=? ORDER BY ts DESC,id DESC LIMIT 1", l.instance_id, l.phone);
      if (!ult || ult.direction !== 'in') continue;      // já foi respondida
      timers.set(key, setTimeout(() => { timers.delete(key); atender(l.instance_id, l.phone, l.pergunta_nome || '').catch(e => log('error', 'ia', e.message)); }, 3000));
      log('info', 'ia', `↩️ Pergunta de ${l.pergunta_nome || l.phone} ficou sem resposta na pausa — a IA vai responder agora`);
    }
  } catch (e) { log('warn', 'ia', `Varredura de perguntas pendentes: ${e.message}`); }
}), 120000).unref();
