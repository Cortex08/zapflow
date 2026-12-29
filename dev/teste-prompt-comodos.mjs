// Teste da limpeza do prompt guardado (corrigirPrompt em lib/ia.js).
// Garante que a regra antiga do "cômodo" e os exemplos com código saiam, mesmo que o
// prompt guardado no painel ainda seja o velho.   Uso: node dev/teste-prompt-comodos.mjs
import { DatabaseSync } from 'node:sqlite';

function corrigirPrompt(texto) {
  let t = String(texto || '');
  t = t.replace(/^\s*\d+[.)]\s*.*c[ôo]modos?\s*n[ãa]o\s*[ée]\s*quarto.*$/gim, '');
  t = t.replace(/^\s*\d+[.)]\s*"?C[ôo]modos"?.*$/gim, '');
  t = t.replace(/^\s*\d+[.)]\s*.*no m[áa]ximo\s+3\s+im[óo]veis.*$/gim, '');
  t = t.replace(/((?:casa|apartamento|apto|kitnet)\s+)(\d+)\s*quartos?\b/gi, (m, a, n) => `${a}${n} cômodo${+n > 1 ? 's' : ''}`);
  t = t.replace(/^.*C[óo]d(?:igo)?\.?\s*\d{2,4}.*$/gim, '');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

const db = new DatabaseSync('backups/zapflow-2026-12-03_1334.db');
const antigo = db.prepare("select value from settings where key='ia_prompt_custom'").get()?.value || '';
const limpo = corrigirPrompt(antigo);
let falhas = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) falhas++; };
console.log('Limpeza do prompt guardado');
ok(antigo.length > 0, `prompt original lido (${antigo.length} caracteres)`);
ok(!/n[ãa]o\s+[ée]\s+quarto/i.test(limpo), 'a regra antiga ("cômodos não é quarto") saiu');
ok(!/c[óo]d\.?\s*\d{2,4}/i.test(limpo), 'os exemplos com código do imóvel saíram');
ok(!/\d+\s*quartos\b/i.test(limpo), 'não sobrou "N quartos"');
ok(/CALEND[ÁA]RIO/i.test(limpo), 'o resto do prompt continua intacto');
ok(limpo.length < antigo.length && limpo.length > 1000, `encurtou sem virar nada (${antigo.length} → ${limpo.length})`);
console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo ✓');
process.exit(falhas ? 1 : 0);
