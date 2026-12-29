// O "Critérios de Locação" da imobiliária: o documento oficial que a IA precisa saber de cor.
// Vem do PDF que o dono sobe no painel (Atendente IA → Configurar → Documento de locação)
// e também pode ser escrito à mão. A IA usa isso para responder caução, fiador, documentos,
// prazo, multa e o passo a passo do fechamento — com segurança, sem "vou perguntar ao corretor".
import fs from 'node:fs';
import path from 'node:path';
import { q1, getS, setS, DATA_DIR } from './db.js';
import { log } from './bus.js';
import { extrairConhecimentoPdf } from './pdf.js';

const CHAVE = 'ia_locacao_doc';

/* O padrão (o mesmo do PDF "Critérios de Locação 2026" do Grupo Estrela de Davi).
   Serve para a IA já sair informada antes de o dono subir o arquivo. */
export const PADRAO_LOCACAO = `CONDIÇÕES CONTRATUAIS
Depósito: no valor de 2 aluguéis.
Taxa administrativa: R$ 75,00 (residencial) ou R$ 150,00 (comercial).
Prazo de locação: 36 meses, sendo 12 meses obrigatórios para não haver quebra de contrato.
Desistência: após a assinatura do contrato, em caso de desistência não será devolvido o valor da taxa administrativa (R$ 75 / R$ 150) e o inquilino arcará com multa no valor de 50% do valor do aluguel.
Quebra de contrato: multa no valor de até 02 (dois) aluguéis vigentes, proporcional ao tempo restante, além da perda do depósito destinado ao último mês.
Assinatura reconhecida: via Gov ou em cartório.

PASSO A PASSO DO FECHAMENTO
1. Entrega de documentação (foto/PDF, via WhatsApp ou presencialmente).
2. Pagamento dos depósitos e da taxa administrativa (via PIX).
3. Criação e envio do contrato (em até 24h).
4. Assinatura do contrato por todos os envolvidos (via Gov ou em cartório).
5. Envio dos números de fornecimento/instalação para o inquilino transferir a titularidade de Enel e Sabesp.
6. Envio dos protocolos/comprovantes de transferência de Enel/Sabesp.
7. Agendamento da entrega das chaves e assinatura da documentação restante.

CHECKLIST DE DOCUMENTOS
RG e CPF (de todos os maiores de idade que forem morar no local).
Comprovante de residência (conta de luz, água, telefone etc. dos últimos 30 dias).
Estado civil.
Profissão.
Comprovante de renda dos últimos 3 meses: holerite (se empregado CLT) ou extrato bancário (se autônomo ou profissional liberal).
3 números para contato (preferencialmente de familiares ou amigos próximos).

COMUNICADO IMPORTANTE
Pagamentos iniciais (depósito e taxa) são exclusivamente via PIX. Nunca deve-se efetuar qualquer pagamento sem antes consultar a equipe de Finanças — pagamentos sem a devida orientação podem não ser reconhecidos e não garantem a efetivação da locação.
Pagamentos mensais de aluguel são via boleto bancário. O boleto é enviado próximo à data de vencimento para o WhatsApp cadastrado. O pagamento deve ser feito até o vencimento para evitar multas e juros.
Transferência de titularidade de Sabesp e Enel é de responsabilidade exclusiva do cliente; a imobiliária não realiza esse procedimento. A entrega das chaves só ocorre quando a transferência for devidamente comprovada. Sem ela, pode haver suspensão dos serviços de água e energia e encargos financeiros adicionais.`;

/* Documento extraído do PDF, arrumado para a IA (mantém a ordem do original). */
export function arrumarLocacao(texto) {
  let linhas = String(texto || '')
    .replace(/\r/g, '')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter(l => !/^[-–—•\s]*$/.test(l))
    .filter(l => !/^(ph|hh|hp|pp|cc|ad|qt|ii|es|ee|ce|EE|ES|CADQATATI|p hhh|hh h p)+$/i.test(l.replace(/\s/g, '')));

  // título que o PDF quebra em duas linhas ("PASSO A PASSO" + "DO FECHAMENTO")
  const juntados = [];
  for (const l of linhas) {
    const anterior = juntados[juntados.length - 1];
    if (anterior && /PASSO A PASSO/i.test(anterior) && /^DO FECHAMENTO/i.test(l)) {
      juntados[juntados.length - 1] = anterior + ' ' + l;
      continue;
    }
    juntados.push(l);
  }
  linhas = juntados;

  // a ordem dos passos: o PDF desenha os passos em círculo — devolve 1, 2, 3...
  linhas = ordenaPassos(linhas);

  return linhas
    .join('\n')
    .replace(/(\d)\n(?=\d)/g, '$1 ')      // "1-\nDocumentação" → "1- Documentação"
    .replace(/\n{2,}/g, '\n')
    .trim();
}

const ehNum = l => /^\d+\s*[-.–]\s*\S/.test(l);
const emCaixaAlta = l => {
  const t = l.replace(/[^A-Za-zÀ-ÿ0-9]/g, '');
  return t.length >= 4 && t === t.toUpperCase();
};

/* O passo a passo do PDF vem desenhado em círculo (o 7 no topo, o 1 embaixo) e o
   subtítulo de cada passo é escrito ANTES do número dele. Aqui os passos voltam
   para a ordem 1, 2, 3... com o texto junto. */
function ordenaPassos(linhas) {
  const i0 = linhas.findIndex(l => /PASSO A PASSO/i.test(l));
  if (i0 < 0) return linhas;

  // separa as linhas numeradas em blocos (um bloco = passos que ficam juntos)
  const blocos = [];
  let bloco = [];
  for (let i = i0 + 1; i < linhas.length; i++) {
    if (!ehNum(linhas[i])) continue;
    if (bloco.length && i - bloco[bloco.length - 1] > 12) { blocos.push(bloco); bloco = []; }
    bloco.push(i);
  }
  if (bloco.length) blocos.push(bloco);
  const passos = blocos.find(b => b.length >= 3);
  if (!passos) return linhas;

  // cada passo pega as linhas que o precedem (o subtítulo vem antes do número)
  const itens = [];
  passos.forEach((idx, k) => {
    const m = linhas[idx].match(/^(\d+)\s*[-.–]\s*(.*)$/);
    const anterior = passos[k - 1];
    let a = idx - 1;
    const sub = [];
    while (a > i0 && (anterior === undefined || a > anterior) && !ehNum(linhas[a]) && !emCaixaAlta(linhas[a]) && !/[!]$/.test(linhas[a])) {
      sub.unshift(linhas[a]); a--;
    }
    itens.push({ n: parseInt(m[1], 10), sub, texto: [m[2], ...sub].join(' ').replace(/\s+/g, ' ').trim() });
  });
  itens.sort((x, y) => x.n - y.n);

  const ini = Math.min(...passos);
  const fim = Math.max(...passos);
  // as linhas do bloco que não são passo (ex.: "PRA QUE TUDO FLUA...") ficam depois
  const extras = [];
  for (let i = i0 + 1; i < ini; i++) extras.push(linhas[i]);
  const usados = new Set(passos);
  for (let i = ini; i <= fim; i++) if (!usados.has(i)) extras.push(linhas[i]);

  // as linhas que entraram como subtítulo de um passo não aparecem de novo
  const consumidas = new Set();
  itens.forEach(it => { it.sub.forEach(s => consumidas.add(s)); });
  const extrasLimpo = extras.filter(l => !consumidas.has(l));

  return [
    ...linhas.slice(0, i0 + 1),
    ...itens.map(it => `${it.n}- ${it.texto}`),
    ...extrasLimpo.filter(l => !emCaixaAlta(l) || /PRA QUE TUDO|MUITO IMPORTANTE/.test(l)),
    ...linhas.slice(fim + 1),
  ];
}

export function documentoLocacao() {
  const custom = (getS(CHAVE) || '').trim();
  return custom || PADRAO_LOCACAO;
}
export const temLocacaoCustom = () => !!(getS(CHAVE) || '').trim();

/* Salva um PDF enviado pelo painel: extrai o texto e guarda. */
export function salvarDocumentoLocacao(buffer, nomeArquivo) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Arquivo vazio');
  if (buffer.length > 12 * 1024 * 1024) throw new Error('Arquivo muito grande (máximo 12 MB)');
  const texto = extrairConhecimentoPdf(buffer);
  if (!texto || texto.length < 80) throw new Error('Não consegui ler texto desse PDF. Se for um PDF escaneado (imagem), mande o arquivo como texto ou use o botão "Subir o conteúdo em texto".');
  const arrumado = arrumarLocacao(texto);
  setS(CHAVE, arrumado);
  // guarda o arquivo original para o dono baixar depois
  try {
    const dir = path.join(DATA_DIR, 'documentos');
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(nomeArquivo || '') || '.pdf';
    fs.writeFileSync(path.join(dir, `locacao${ext}`), buffer);
  } catch {}
  log('info', 'ia', `Documento de locação atualizado (${arrumado.length} caracteres) a partir de ${nomeArquivo || 'PDF'}`);
  return { ok: true, caracteres: arrumado.length, texto: arrumado };
}
export function limparDocumentoLocacao() {
  setS(CHAVE, '');
  log('info', 'ia', 'Documento de locação voltou ao padrão');
  return { ok: true };
}
export const infoDocumentoLocacao = () => ({
  custom: temLocacaoCustom(),
  caracteres: documentoLocacao().length,
  texto: documentoLocacao(),
  preview: documentoLocacao().slice(0, 400),
});
