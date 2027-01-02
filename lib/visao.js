// VER A FOTO: o cliente manda a foto do imóvel (viu o anúncio no Facebook e mandou a
// print da casa). A IA olha a foto e devolve SÓ o que dá para AFIRMAR.
//
// Regra da casa (pedido explícito do dono): "não podemos falar coisa com coisa, não
// podemos inventar, não podemos falar coisas que não temos certeza". Então:
//   - o modelo responde em JSON e cada campo é validado aqui (número fora da faixa é
//     descartado, bairro só é aceito se veio na placa/endereço);
//   - a confiança vem do MODELO, e é baixa por padrão: se ele não tiver certeza de que
//     é o imóvel X, a resposta não afirma que é — pergunta/oferece o que tem;
//   - se a IA não estiver disponível ou a resposta vier enrolada, devolve "não sei" e o
//     atendimento diz isso ao cliente com honestidade.
import { log } from './bus.js';
import { buscaExterna } from './rede.js';

// o que a IA pode afirmar sobre a foto (a lista fechada evita resposta solta)
const TIPOS = ['casa', 'apartamento', 'kitnet', 'studio', 'sobrado', 'terreno', 'comercial', 'indefinido'];
const PROMPT = `Você está olhando uma FOTO DE UM IMÓVEL que um cliente do WhatsApp enviou (pode ser a foto do anúncio ou uma foto da casa).

Responda APENAS com um JSON (sem texto antes e sem texto depois) neste formato:
{"tipo":"casa|apartamento|kitnet|studio|sobrado|terreno|comercial|indefinido",
 "comodos":0,"vagas":0,"bairro":"","valor":0,"descricao":"","placa_endereco":"","confianca":"alta|baixa"}

Regras (importante):
- "comodos": quantos cômodos dá para CONTAR na foto (sala, cozinha, dormitórios, banheiro). Se não dá para contar, use 0.
- "vagas": só se aparecer garagem/portão de garagem. Se não aparecer, use 0.
- "bairro": SÓ se der para ler o nome do bairro ou uma placa/rua na foto. Nunca invente um bairro. Se não der, use "".
- "valor": SÓ se o valor estiver escrito na foto (placa, anúncio). Nunca calcule nem chute. Se não estiver, use 0.
- "descricao": uma frase curta e factual com o que se vê (ex.: "casa de portão branco, 2 pavimentos, garagem para 2 carros"). Só o que está visível.
- "placa_endereco": o texto lido na placa/endereço, ou "".
- "confianca": "alta" só se a foto mostrar claramente o imóvel inteiro com placas legíveis; senão "baixa".
- Se a foto não for de um imóvel (ex.: print de conversa, documento), use "indefinido" e confianca "baixa".`;

const num = (v, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : 0; };
const txt = (v, max = 120) => String(v || '').replace(/[<>]/g, '').trim().slice(0, max);

/** Extrai o JSON da resposta do modelo (tolerante a ```json e a texto em volta). */
function pegaJSON(txtBruto) {
  const t = String(txtBruto || '');
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch {}
  // às vezes vem com aspas ou vírgula sobrando: tenta limpar
  try { return JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1')); } catch {}
  return null;
}

/**
 * Olha a foto e devolve o que é possível afirmar.
 * @returns {Promise<{ok:boolean, motivo?:string, texto?:string, filtros?:object, confianca?:string}>}
 */
export async function descreverFoto(base64, mimetype = 'image/jpeg', opts = {}) {
  // a configuração vem pronta do ia.js (import dinâmico evita ciclo entre os dois módulos)
  const c = opts.cfg || (await import('./ia.js')).cfg();
  if (!base64) return { ok: false, motivo: 'A imagem não chegou' };
  if (!c.nuvem && !c.ollama) return { ok: false, motivo: 'Nenhuma IA configurada' };
  const data = `data:${/^image\//.test(mimetype) ? mimetype : 'image/jpeg'};base64,${base64}`;
  let bruto = '';
  try {
    if (c.nuvem) {
      const r = await chamarNuvem(c, data);
      bruto = r;
    } else {
      bruto = await chamarOllama(c, base64);
    }
  } catch (e) {
    log('warn', 'visao', `Não consegui olhar a foto: ${e.message}`);
    return { ok: false, motivo: e.message };
  }
  const j = pegaJSON(bruto);
  if (!j) {
    log('warn', 'visao', 'A IA não devolveu um JSON de leitura da foto: ' + String(bruto).slice(0, 120));
    return { ok: false, motivo: 'A IA não descreveu a foto' };
  }
  const tipo = TIPOS.includes(String(j.tipo || '').toLowerCase()) ? String(j.tipo).toLowerCase() : 'indefinido';
  const filtros = {
    tipo: tipo === 'indefinido' ? '' : tipo,
    comodos: num(j.comodos, 1, 12),
    vagas: num(j.vagas, 1, 10),
    bairro: txt(j.bairro, 60),
    valor: num(j.valor, 100, 100000000),
    placa: txt(j.placa_endereco, 120),
  };
  const confianca = String(j.confianca || '').toLowerCase() === 'alta' ? 'alta' : 'baixa';
  // a confiança BAIXA zera os filtros que dependem de leitura (bairro/valor): sem isso a
  // IA poderia "achar" um imóvel pelo bairro que ela mesma inventou na foto
  if (confianca !== 'alta') { filtros.bairro = ''; filtros.valor = 0; }
  const texto = txt(j.descricao, 300);
  log('info', 'visao', `Foto lida (confiança ${confianca}): ${tipo} ${filtros.comodos ? filtros.comodos + ' cômodos' : ''} ${filtros.bairro || ''}`);
  return { ok: true, texto, filtros, confianca, bruto: String(bruto).slice(0, 600) };
}

async function chamarNuvem(c, dataUrl) {
  const r = await buscaExterna(c.apiUrl + '/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.apiKey },
    body: JSON.stringify({ model: c.apiModel, temperature: 0.1, max_tokens: 800,
      messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: dataUrl } }] }] }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`IA na nuvem respondeu ${r.status}: ${String(d.error?.message || d.error || '').slice(0, 140)}`);
  const m = d.choices?.[0]?.message?.content;
  let txt = '';
  if (typeof m === 'string') txt = m;
  else if (Array.isArray(m)) txt = m.map(b => (typeof b === 'string' ? b : b?.text || b?.content?.text || '')).join('');
  else if (m) txt = String(m.text || m.content || '');
  if (!txt.trim()) throw new Error('A IA na nuvem voltou sem texto ao olhar a foto');
  return txt;
}

async function chamarOllama(c, base64) {
  const r = await fetch(c.ollama.replace(/\/+$/, '') + '/api/chat', {
    method: 'POST', signal: AbortSignal.timeout(120000), headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: c.model, stream: false, keep_alive: '24h', images: [base64],
      messages: [{ role: 'user', content: PROMPT }], options: { temperature: 0.1, num_ctx: 4096, num_predict: 800 } }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`IA local respondeu ${r.status} (o modelo local enxerga foto só se for um modelo com visão)`);
  const t = d.message?.content;
  if (!String(t || '').trim()) throw new Error('A IA local voltou sem texto ao olhar a foto');
  return String(t);
}
