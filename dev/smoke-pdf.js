// Teste do upload de PDF: o dono sobe o "Critérios de Locação" e a IA passa a usar.
//   node dev/smoke-pdf.js
// Usa o PDF de exemplo que fica em dev/exemplo-locacao.pdf
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import zlib from 'node:zlib';
// o módulo de locação usa o banco (settings) — aponta para uma pasta temporária
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zfpdf-'));
const { extrairConhecimentoPdf } = await import('../lib/pdf.js');
const { arrumarLocacao, PADRAO_LOCACAO } = await import('../lib/locacao.js');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EX = path.join(root, 'dev', 'exemplo-locacao.pdf');
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

console.log('Leitura de PDF');
if (!fs.existsSync(EX)) { console.log('  (sem PDF de exemplo — pulei)'); process.exit(0); }
const texto = extrairConhecimentoPdf(fs.readFileSync(EX));
ok(texto.length > 800, `extraiu ${texto.length} caracteres do PDF`);
ok(/dep[óo]sito/i.test(texto) && /2\s*alugu[ée]is/i.test(texto), 'achou a regra do depósito (2 aluguéis)');
ok(/R\$\s*75/.test(texto), 'achou a taxa administrativa de R$ 75');
ok(/36\s*meses/i.test(texto), 'achou o prazo de 36 meses');
ok(/documenta[çc][ãa]o/i.test(texto), 'achou o checklist de documentação');
ok(/PIX/i.test(texto) && /boleto/i.test(texto), 'achou as regras de pagamento');
ok(/Enel/i.test(texto) && /Sabesp/i.test(texto), 'achou a regra de transferência de titularidade');
ok(!/\bph\b|\bhh\b|\bhp\b/.test(texto), 'não sobrou lixo de posicionamento de texto');

console.log('Limpeza do texto');
const arrumado = arrumarLocacao(texto);
ok(arrumado.length > 700, `texto arrumado com ${arrumado.length} caracteres`);
ok(!/\n\d\n/.test(arrumado), 'juntou as letras que estavam separadas');
ok(/PASSO A PASSO DO FECHAMENTO/i.test(arrumado), 'achou a seção do passo a passo');

console.log('Documento padrão');
ok(/Depósito/i.test(PADRAO_LOCACAO) && /2 aluguéis/i.test(PADRAO_LOCACAO), 'padrão tem o depósito');
ok(/PASSO A PASSO DO FECHAMENTO/i.test(PADRAO_LOCACAO), 'padrão tem o passo a passo');
ok(/CHECKLIST DE DOCUMENTOS/i.test(PADRAO_LOCACAO), 'padrão tem o checklist');
ok(/PIX/i.test(PADRAO_LOCACAO) && /boleto/i.test(PADRAO_LOCACAO), 'padrão tem as regras de pagamento');

console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
