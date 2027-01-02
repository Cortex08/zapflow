// Espaço em disco: o Docker Desktop guarda TUDO num arquivo grande (imagens, banco do Postgres,
// modelos da IA, sessões do WhatsApp) dentro do disco do Windows. Quando esse disco enche,
// os containers morrem sem aviso e a conexão do WhatsApp cai sozinha — e nada no painel avisa.
// Este módulo mede o espaço que sobra e avisa antes de virar problema.
import fs from 'node:fs';
import path from 'node:path';
import { log, emit } from './bus.js';
import { q, run, arquivoDaMidia } from './db.js';
import { forEachCompany } from './tenancy.js';

const GB = 1e9;
const gb = b => (b / GB).toFixed(1).replace('.', ',');

/* As fotos que os clientes mandam (a casa do anúncio) ficam em /data/media. Depois de
   lidas, elas não servem para mais nada — e foto accumulando é foto enchendo o disco
   (o mesmo disco do Docker). Depois de 15 dias, a foto e o registro dela são apagados. */
function limpaFotos(anos = 15) {
  try {
    const limite = Date.now() - anos * 86400e3;
    const velhas = q('SELECT id, path FROM media WHERE ts < ?', limite);
    for (const m of velhas) { try { const f = arquivoDaMidia(m); if (f) fs.unlinkSync(f); } catch {} }
    if (velhas.length) { run('DELETE FROM media WHERE ts < ?', limite); log('info', 'disco', `${velhas.length} foto(s) antiga(s) apagadas para liberar espaço`); }
    return velhas.length;
  } catch { return 0; }
}

function medir(caminho) {
  try {
    const s = fs.statfsSync(caminho);
    const total = Number(s.blocks) * Number(s.bsize);
    const livre = Number(s.bavail) * Number(s.bsize);
    const usado = total - livre;
    return { caminho, total, livre, usado, pct: total ? Math.round(usado / total * 1000) / 10 : 0 };
  } catch (e) { return { caminho, erro: e.message }; }
}

let ultimo = null, nivel = null;   // nivel: null (normal) | 'aviso' | 'critico'

export function espacoDisco() {
  // '/' e '/data' estão no mesmo disco (o arquivo do Docker), mas '/data' é o volume do ZapFlow
  const alvos = ['/data', '/'].map(medir).filter(x => !x.erro);
  if (!alvos.length) return { erro: 'Não consegui medir o disco' };
  const pior = alvos.reduce((a, b) => (b.livre < a.livre ? b : a));
  const critico = pior.livre < 3 * GB || (pior.total && pior.livre / pior.total < 0.10);
  const aviso = pior.livre < 8 * GB || (pior.total && pior.livre / pior.total < 0.20);
  return { ...pior, livre_gb: Number(gb(pior.livre)), total_gb: Number(gb(pior.total)), critico, aviso, alvos };
}

/** Roda a cada 10 minutos. Só avisa uma vez por estado, para não encher o log. */
export function vigiarDisco() {
  const d = espacoDisco();
  if (d.erro) return d;
  ultimo = d;
  // antes era uma flag "avisado" só, compartilhada entre os dois níveis: uma vez avisado do
  // "aviso" (baixo), a checagem de "crítico" nunca mais disparava, porque `!avisado` já dava
  // falso — então se o disco continuasse enchendo depois do primeiro aviso, NINGUÉM era avisado
  // de que virou crítico (bug corrigido em dez/2026). Agora guarda qual nível foi avisado por
  // último e loga de novo sempre que o nível mudar — pra cima (aviso→crítico) ou pra baixo.
  const novoNivel = d.critico ? 'critico' : d.aviso ? 'aviso' : null;
  if (novoNivel !== nivel) {
    if (novoNivel === 'critico') log('warn', 'disco', `Espaço em disco CRÍTICO: só ${gb(d.livre)} GB livres de ${gb(d.total)} GB (${d.pct}% usado). O Docker usa esse mesmo disco — se encher, o WhatsApp desconecta sozinho e os containers caem. Libere espaço ou mova o Docker para outro disco.`);
    else if (novoNivel === 'aviso') log('warn', 'disco', `Espaço em disco baixo: ${gb(d.livre)} GB livres de ${gb(d.total)} GB (${d.pct}% usado).`);
    else log('info', 'disco', `Espaço em disco voltou ao normal: ${gb(d.livre)} GB livres.`);
    nivel = novoNivel;
    // vigiarDisco() roda fora de qualquer contexto de empresa (o disco é da máquina, não de
    // uma empresa), e emit() do bus.js só manda o evento pra quem está conectado NA MESMA
    // empresa de quem gerou o evento — sem isso, só os clientes da empresa "default" recebiam
    // o aviso em tempo real (as outras empresas só veriam ao atualizar a tela). O disco é
    // compartilhado de verdade, então o aviso é pra TODO MUNDO: manda uma vez por empresa.
    forEachCompany(() => emit({ type: 'disco' }));
  }
  return d;
}

// limpaFotos() apaga linhas da tabela "media" — essa tabela é por empresa (cada uma tem seu
// próprio banco), então essa limpeza roda uma vez pra cada empresa. vigiarDisco() mede o disco
// FÍSICO da máquina (um disco só, compartilhado por todas as empresas), então continua global.
function limpaFotosTodasEmpresas() { forEachCompany(() => { try { limpaFotos(); } catch (e) { log('error', 'disco', e.message); } }); }
export function iniciarDisco() {
  setTimeout(() => { try { vigiarDisco(); } catch {} }, 5000);
  setTimeout(limpaFotosTodasEmpresas, 15000);
  setInterval(() => { try { vigiarDisco(); } catch (e) { log('error', 'disco', e.message); } }, 10 * 60e3).unref?.();
  setInterval(limpaFotosTodasEmpresas, 24 * 60 * 60e3).unref?.();
}
