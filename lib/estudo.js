// ESTUDO DA ESTELA — a IA estuda como os atendentes de verdade conversam com os clientes e
// passa a atender do mesmo jeito.
//
// De onde ela aprende (só conversas dos últimos 21 dias):
//  • as respostas que os atendentes mandaram (pelo painel ou pelo celular do número) e a
//    mensagem do cliente que veio logo antes;
//  • as sugestões dela que o atendente EDITOU antes de mandar (o que ela escreveu × o que foi
//    mandado de verdade) — é o recado mais direto do que ela fazia errado.
// O que sai: um guia curto (tom, frases, como explicam as coisas, o que perguntam e em que
// ordem, respostas que a equipe dá pras dúvidas comuns, o que ela deve parar de fazer). O guia
// entra no prompt dela, ABAIXO das regras oficiais (que continuam valendo mais).
//
// Roda sozinho de madrugada (uma vez por dia, se tiver conversa nova suficiente) ou pelo botão
// "Estudar agora" em Atendente IA. O dono vê o que ela aprendeu, pode editar o texto, desligar
// o uso ou voltar pra uma versão anterior.
import { db, q, q1, run, getS, setS, registerSchema } from './db.js';
import { log, emit } from './bus.js';
import { perguntarModelo, cfg, IaError } from './ia.js';
import { currentCompanyId, forEachCompany } from './tenancy.js';

registerSchema(raw => raw.exec(`CREATE TABLE IF NOT EXISTS ia_estudos(
  id INTEGER PRIMARY KEY AUTOINCREMENT, criado_em INTEGER, texto TEXT, respostas INTEGER DEFAULT 0, edicoes INTEGER DEFAULT 0,
  conversas INTEGER DEFAULT 0, origem TEXT DEFAULT 'auto', segundos INTEGER DEFAULT 0)`));

const DIAS = 21, MIN_RESPOSTAS = 8;
// tira o que identifica o cliente antes de mandar pro modelo: telefone, e-mail, CPF, link
// (telefone: separador entre DDD/9/número aceita espaço, hífen OU ponto — "11-98765-4321" e
// "11.98765.4321" são formatos comuns no Brasil que a versão anterior desta regex deixava passar
// sem mascarar nenhuma parte; bug corrigido em dez/2026)
const anon = (t, manterLinhas = false) => { const x = String(t || '')
  .replace(/https?:\/\/\S+/g, '[link]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[e-mail]')
  .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[cpf]')
  .replace(/(\+?55[-.\s]?)?\(?\d{2}\)?[-.\s]?9?[-.\s]?\d{4}[-.\s]?\d{4}/g, '[telefone]');
  return (manterLinhas ? x.replace(/[ \t]+/g, ' ') : x.replace(/\s+/g, ' ')).trim(); };

// junta o material do estudo
export function material(dias = DIAS) {
  const desde = Date.now() - dias * 86400e3;
  // respostas de HUMANO: autor = usuário do painel, ou autor vazio que não foi a IA (celular)
  const humanas = q(`SELECT x.id, x.instance_id, x.phone, x.text, x.ts, x.autor FROM inbox x
      JOIN instances ins ON ins.id=x.instance_id AND COALESCE(ins.channel,'whatsapp')='whatsapp'
    WHERE x.direction='out' AND x.ts>? AND length(COALESCE(x.text,''))>=8
      AND COALESCE(x.autor,'') NOT IN ('ia','campanha')
      AND NOT (COALESCE(x.autor,'')='' AND (x.external_id IS NULL OR EXISTS (SELECT 1 FROM ia_enviadas e WHERE e.external_id=x.external_id)))
    ORDER BY x.ts DESC LIMIT 400`, desde);
  const pares = [], vistos = new Set(), conversas = new Set();
  for (const h of humanas) {
    if (pares.length >= 140) break;
    const tx = anon(h.text); if (!tx || vistos.has(tx)) continue;   // a mesma mensagem pronta repetida 30x não ensina nada novo
    const cli = q("SELECT text FROM inbox WHERE instance_id=? AND phone=? AND direction='in' AND ts<=? ORDER BY ts DESC, id DESC LIMIT 2", h.instance_id, h.phone, h.ts)
      .reverse().map(r => anon(r.text)).filter(Boolean).join(' / ');
    vistos.add(tx); conversas.add(h.instance_id + ':' + h.phone);
    pares.push({ cliente: cli.slice(0, 280), equipe: tx.slice(0, 420) });
  }
  const edicoes = q(`SELECT pergunta, original, texto FROM ia_sugestoes WHERE status='editada' AND original IS NOT NULL AND created_at>? ORDER BY id DESC LIMIT 40`, desde)
    .map(e => ({ cliente: anon(e.pergunta).slice(0, 250), ia: anon(e.original).slice(0, 380), equipe: anon(e.texto).slice(0, 380) }));
  return { pares, edicoes, conversas: conversas.size };
}

// Multi-empresa: "rodando" era uma flag só, compartilhada — a empresa A estudando bloqueava
// (ou pior, o "finally" de uma liberava por engano) o estudo da empresa B. Agora é um Set por
// empresa.
const rodando = new Set();
export const estudando = () => rodando.has(currentCompanyId());

export async function estudar(origem = 'auto') {
  const cid = currentCompanyId();
  if (rodando.has(cid)) throw new IaError('A IA já está estudando — espera terminar');
  const { pares, edicoes, conversas } = material();
  if (pares.length + edicoes.length * 2 < MIN_RESPOSTAS)
    throw new IaError(`Ainda tem pouca conversa de atendente pra estudar (${pares.length} resposta(s) nos últimos ${DIAS} dias; precisa de pelo menos ${MIN_RESPOSTAS}). Conforme a equipe for atendendo, ela consegue.`);
  rodando.add(cid); emit({ type: 'ia' });
  const t0 = Date.now();
  try {
    const c = cfg(), anterior = String(getS('ia_estudo') || '').trim();
    const sistema = `Você é uma especialista em atendimento ao cliente e vai treinar a ${c.nome}, a atendente virtual da ${c.empresa} (imobiliária), que conversa com clientes pelo WhatsApp.
Abaixo estão conversas REAIS em que os ATENDENTES HUMANOS da equipe responderam clientes${edicoes.length ? ', e casos em que a equipe CORRIGIU a resposta que a ' + c.nome + ' tinha sugerido' : ''}.
Estude como a equipe atende e escreva um GUIA para a ${c.nome} atender do mesmo jeito.

O GUIA deve ter, em tópicos curtos e práticos (no máximo uns 2.800 caracteres no total):
1. JEITO DE FALAR: tom, tamanho das mensagens, uso de emoji, como cumprimentam e como se despedem (com 2 ou 3 frases de exemplo tiradas das conversas).
2. COMO CONDUZEM O ATENDIMENTO: o que perguntam primeiro, em que ordem, como apresentam um imóvel, como convidam pra visita.
3. RESPOSTAS DA EQUIPE PARA DÚVIDAS QUE SE REPETEM: a dúvida → como a equipe costuma responder (só o que aparece nas conversas).
${edicoes.length ? '4. O QUE A ' + c.nome.toUpperCase() + ' DEVE MUDAR: o que a equipe corrigia nas sugestões dela (ex.: "era longa demais", "não oferecia visita", "faltava perguntar o bairro").\n' : ''}
REGRAS DO GUIA:
- Use SÓ o que está nas conversas. Não invente valor, taxa, regra, endereço nem promessa.
- Valor, preço, taxa ou condição que apareceu numa conversa NÃO é regra geral (pode ter sido de um imóvel específico): não transforme isso em regra.
- Nada de nome, telefone ou dado de cliente nem de atendente.
- Escreva direto pra ela ("Cumprimente assim…", "Antes de mostrar imóvel, pergunte…").
- Responda SÓ com o guia, sem introdução e sem comentário no fim.
${anterior ? '\nO guia ATUAL dela está abaixo: mantenha o que continua valendo, corrija o que as conversas novas mostram diferente e acrescente o que for novo.\n<<GUIA ATUAL>>\n' + anterior.slice(0, 3000) + '\n<<FIM>>' : ''}`;
    const blocoPares = pares.map((p, i) => `#${i + 1}\nCliente: ${p.cliente || '(sem mensagem antes)'}\nAtendente: ${p.equipe}`).join('\n\n');
    const blocoEd = edicoes.map((e, i) => `#E${i + 1}\nCliente: ${e.cliente}\n${c.nome} sugeriu: ${e.ia}\nA equipe mandou: ${e.equipe}`).join('\n\n');
    const usuario = `CONVERSAS DA EQUIPE (${pares.length})\n\n${blocoPares}${edicoes.length ? `\n\n\nCORREÇÕES NAS SUGESTÕES DA ${c.nome.toUpperCase()} (${edicoes.length})\n\n${blocoEd}` : ''}`.slice(0, 60000);
    let texto = await perguntarModelo([{ role: 'system', content: sistema }, { role: 'user', content: usuario }], 1800);
    texto = texto.replace(/^```[a-z]*\s*|\s*```$/g, '').replace(/^\s*(aqui est[áa]|segue)[^\n]*\n/i, '').trim();
    if (texto.length < 120) throw new IaError('A IA não conseguiu escrever o estudo agora — tenta de novo em alguns minutos');
    texto = anon(texto, true).replace(/\n{3,}/g, '\n\n').slice(0, 3800);   // anon de novo: se escapou algum telefone/link, sai aqui
    const seg = Math.round((Date.now() - t0) / 1000);
    run('INSERT INTO ia_estudos(criado_em,texto,respostas,edicoes,conversas,origem,segundos) VALUES(?,?,?,?,?,?,?)', Date.now(), texto, pares.length, edicoes.length, conversas, origem, seg);
    setS('ia_estudo', texto); setS('ia_estudo_em', String(Date.now())); setS('ia_estudo_erro', '');
    log('info', 'ia', `🎓 ${c.nome} estudou ${pares.length} resposta(s) da equipe em ${conversas} conversa(s)${edicoes.length ? ` e ${edicoes.length} correção(ões) nas sugestões dela` : ''} (${seg}s) — já está usando o que aprendeu`);
    return info();
  } finally { rodando.delete(cid); emit({ type: 'ia' }); }
}

// pelo botão: confere na hora se dá pra estudar e roda em segundo plano (leva de 20s a 2min) —
// o painel acompanha pelo info() / evento 'ia'
export function comecar(origem = 'manual') {
  if (rodando.has(currentCompanyId())) throw new IaError('A IA já está estudando — espera terminar');
  const { pares, edicoes } = material();
  if (pares.length + edicoes.length * 2 < MIN_RESPOSTAS)
    throw new IaError(`Ainda tem pouca conversa de atendente pra estudar (${pares.length} resposta(s) nos últimos ${DIAS} dias; precisa de pelo menos ${MIN_RESPOSTAS}). Conforme a equipe for atendendo, ela consegue.`);
  setS('ia_estudo_erro', '');
  estudar(origem).catch(e => { setS('ia_estudo_erro', e.message); log('warn', 'ia', `Estudo: ${e.message}`); emit({ type: 'ia' }); });
  return { ...info(), estudando: true };
}
export function info() {
  const ult = q1('SELECT id, criado_em, respostas, edicoes, conversas, origem, segundos FROM ia_estudos ORDER BY id DESC LIMIT 1');
  const m = material();
  return {
    texto: String(getS('ia_estudo') || ''), usando: getS('ia_estudo_on') !== '0', automatico: getS('ia_estudo_auto') !== '0',
    estudando: rodando.has(currentCompanyId()), ultimo: ult || null, erro: String(getS('ia_estudo_erro') || ''),
    disponivel: { respostas: m.pares.length, edicoes: m.edicoes.length, conversas: m.conversas, minimo: MIN_RESPOSTAS, dias: DIAS },
    versoes: q('SELECT id, criado_em, respostas, edicoes, origem FROM ia_estudos ORDER BY id DESC LIMIT 10'),
    // o material real (já sem telefone/e-mail/link) pra mostrar com transparência tudo que ela está vendo —
    // já vem limitado (140 pares / 40 edições) lá no material(), então é seguro mandar tudo
    exemplos: m.pares, exemplosEditados: m.edicoes,
  };
}
export function salvarTexto(texto) {
  const t = String(texto || '').trim().slice(0, 3800);
  setS('ia_estudo', t);
  // marca ia_estudo_em também (igual ao estudar()): senão o guia editado na mão vale só até o próximo
  // ciclo automático de madrugada, que não tem como saber que já tem edição recente e sobrescreve
  // sem avisar ninguém (bug corrigido em dez/2026, mesma causa do voltarVersao abaixo)
  setS('ia_estudo_em', String(Date.now()));
  if (t) run("INSERT INTO ia_estudos(criado_em,texto,origem) VALUES(?,?,'editado')", Date.now(), t);
  emit({ type: 'ia' }); return info();
}
export function voltarVersao(id) {
  const v = q1('SELECT texto FROM ia_estudos WHERE id=?', id); if (!v) throw new IaError('Versão não encontrada');
  // sem isso, o estudo automático de madrugada (que só olha ia_estudo_em pra saber se já estudou
  // "recentemente") não sabe que acabou de restaurar uma versão antiga e pode rodar de novo no
  // ciclo seguinte e sobrescrever silenciosamente o que a pessoa acabou de escolher voltar
  // (bug corrigido em dez/2026)
  setS('ia_estudo', v.texto); setS('ia_estudo_em', String(Date.now())); emit({ type: 'ia' }); return info();
}

// de madrugada (2h–5h, horário da imobiliária), uma vez por dia, se tiver conversa nova
function horaLocal() { try { return +new Intl.DateTimeFormat('en-GB', { timeZone: getS('timezone') || 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()); } catch { return new Date().getHours(); } }
setInterval(() => forEachCompany(() => {
  try {
    if (getS('ia_estudo_auto') === '0' || !cfg().enabled || rodando.has(currentCompanyId())) return;
    const h = horaLocal(); if (h < 2 || h > 5) return;
    if (Date.now() - (+getS('ia_estudo_em') || 0) < 20 * 3600e3) return;
    const ult = +getS('ia_estudo_em') || 0;
    const novas = q1(`SELECT COUNT(*) n FROM inbox WHERE direction='out' AND ts>? AND COALESCE(autor,'') NOT IN ('ia','campanha')`, ult).n;
    if (novas < 5 && ult) { setS('ia_estudo_em', String(Date.now() - 4 * 3600e3)); return; }   // pouca coisa nova: tenta amanhã
    estudar('auto').catch(e => log('warn', 'ia', `Estudo automático: ${e.message}`));
  } catch {}
}), 15 * 60e3).unref();
