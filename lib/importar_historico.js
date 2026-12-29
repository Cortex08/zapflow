// Importar histórico antigo de uma conversa a partir do arquivo .txt que o próprio WhatsApp
// gera em "Exportar conversa" (Sem mídia) no celular. Serve pra trazer mensagens de ANTES do
// número ter sido conectado no ZapFlow — a Evolution/Baileys não sincroniza isso sozinha
// (a conexão é feita com syncFullHistory:false, de propósito, pra não pesar — então ela só
// enxerga o que o WhatsApp manda dali pra frente), então sem isso aquele histórico fica só
// no celular, inacessível pro painel e pra IA (caso real: cliente "Duda", 21/12/2026).
import { q1, run } from './db.js';
import crypto from 'node:crypto';

// linhas de início de mensagem nos dois formatos que o WhatsApp exporta:
//   Android: "21/12/2026, 14:32 - Duda: oi tudo bem?"   (às vezes sem a vírgula, ou com "h")
//   iOS:     "[21/12/2026, 14:32:05] Duda: oi tudo bem?"
const LINHA = /^\s*(?:\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:AM|PM|am|pm)?\]|(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2})\s*(?:AM|PM|am|pm)?)\s*-?\s*([^:]{1,60}):\s(.*)$/;
// linhas de sistema (entraram no grupo, trocou a figurinha, aviso de criptografia...) — têm
// data mas não têm "Nome: ", então não batem com LINHA; detecta só isso (tem o prefixo de
// data) pra NÃO virar "continuação" da mensagem anterior por engano.
const LINHA_DATA = /^\s*(?:\[\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}|(?:\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+\d{1,2}:\d{2})/;

function paraTs(dataStr, horaStr) {
  const [d, m, yRaw] = dataStr.split('/').map(Number);
  const y = yRaw < 100 ? 2000 + yRaw : yRaw;
  const partes = horaStr.split(':').map(Number);
  const ampm = /pm/i.test(horaStr) ? 'pm' : /am/i.test(horaStr) ? 'am' : null;
  let h = partes[0] || 0;
  if (ampm === 'pm' && h < 12) h += 12; if (ampm === 'am' && h === 12) h = 0;
  const dt = new Date(y, (m || 1) - 1, d || 1, h, partes[1] || 0, partes[2] || 0);
  return +dt;
}

/** Quebra o .txt exportado em mensagens { dataStr, horaStr, autor, texto, ts }. Mensagens de
 *  várias linhas (quebra de linha dentro do texto) ficam juntas na mesma entrada. */
export function parsear(conteudo) {
  const linhas = String(conteudo || '').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const msgs = [];
  for (const linha of linhas) {
    const m = LINHA.exec(linha);
    if (m) {
      const dataStr = m[1] || m[3], horaStr = m[2] || m[4], autor = m[5].trim(), texto = m[6];
      const ts = paraTs(dataStr, horaStr);
      if (ts) msgs.push({ autor, texto, ts });
    } else if (LINHA_DATA.test(linha)) {
      // linha de sistema (tem data, não tem "Nome: ") — não é mensagem de ninguém, ignora
    } else if (msgs.length && linha.trim()) {
      msgs[msgs.length - 1].texto += '\n' + linha;      // continuação da mensagem anterior
    }
  }
  return msgs;
}

const MIDIA_OCULTA = /^<m[ií]dia oculta>$|^<media omitted>$|^\u200e?<attached:/i;

/** Importa pra `inbox` só o que é genuinamente MAIS ANTIGO do que a mensagem mais velha que
 *  já temos dessa conversa (com uma folga de 2h pra não duplicar nada na borda) — assim nunca
 *  duplica o que a Evolution já sincronizou, nem precisa adivinhar isso mensagem por mensagem.
 *  `nomeContato` é o nome que já conhecemos desse cliente (vindo da conversa) — quem na
 *  exportação tem ESSE nome como autor vira "in" (cliente); qualquer outro nome (o seu, o de
 *  quem atendia antes) vira "out" (equipe). */
// bate por igual, por conter um o outro, ou pelo primeiro nome — "Duda" bate com "Duda
// Imóveis Marilda" e com "Maria Eduarda (Duda)"; evita exigir que o nome salvo seja idêntico
const bateNome = (autorNorm, alvo) => !!alvo && !!autorNorm && (autorNorm === alvo || autorNorm.includes(alvo) || alvo.includes(autorNorm) || autorNorm.split(' ')[0] === alvo.split(' ')[0]);

export function importar(iid, phone, conteudo, nomeContato) {
  const todas = parsear(conteudo);
  if (!todas.length) return { erro: 'Não encontrei nenhuma mensagem reconhecível nesse arquivo. Confirma que é o .txt que o WhatsApp exporta (menu da conversa → Mais → Exportar conversa → Sem mídia)?' };
  const alvo = sa(nomeContato || '');
  const autoresNoArquivo = [...new Set(todas.map(m => m.autor))];
  // Sem o nome do cliente não dá pra saber quem é quem com segurança — e isso é especialmente
  // importante quando `alvo` vem vazio (contato ainda sem nome salvo no inbox): nesse caso
  // `bateNome` nunca bate com ninguém e TUDO virava "out" (equipe) por engano, inclusive o que
  // o próprio cliente escreveu — o que também contaminava o material do "Estudo" da IA com fala
  // de cliente marcada como se fosse resposta da equipe (bug corrigido em dez/2026). Por isso,
  // sem nome nenhum, nem tentamos adivinhar: pedimos pra pessoa confirmar o nome primeiro.
  if (!alvo)
    return { erro: `Ainda não sei o nome desse cliente nessa conversa (não achei nenhuma mensagem anterior com nome salvo). Pra eu separar direito quem é cliente e quem é equipe, me diga qual desses nomes é o do cliente: ${autoresNoArquivo.join(', ')}.`, autores: autoresNoArquivo };
  if (!autoresNoArquivo.some(a => bateNome(sa(a), alvo)))
    return { erro: `Não achei "${nomeContato}" entre quem manda mensagem nesse arquivo (achei: ${autoresNoArquivo.join(', ')}). Confirma o nome do cliente abaixo.`, autores: autoresNoArquivo };
  const maisVelha = q1('SELECT MIN(ts) t FROM inbox WHERE instance_id=? AND phone=?', iid, phone)?.t;
  const corte = maisVelha ? maisVelha - 2 * 3600e3 : Infinity;
  let novas = 0, ignoradasRecentes = 0;
  for (const msg of todas) {
    if (msg.ts >= corte) { ignoradasRecentes++; continue; }
    if (MIDIA_OCULTA.test(msg.texto.trim())) msg.texto = '[mídia do histórico antigo — não ficou salva aqui, só no celular]';
    if (!msg.texto.trim()) continue;
    const dir = bateNome(sa(msg.autor), alvo) ? 'in' : 'out';
    const extId = 'imp:' + crypto_randomId();
    try {
      run('INSERT INTO inbox(instance_id,phone,name,direction,text,external_id,ts,ts_envio,read) VALUES(?,?,?,?,?,?,?,?,1)',
        iid, phone, dir === 'in' ? msg.autor.slice(0, 60) : '', dir, msg.texto.slice(0, 4000), extId, msg.ts, msg.ts);
      novas++;
    } catch { /* external_id repetido (não deveria acontecer, é aleatório) */ }
  }
  return { encontradas: todas.length, novas, ignoradasRecentes };
}
const sa = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const crypto_randomId = () => crypto.randomBytes(10).toString('hex');
