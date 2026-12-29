// Espaço em disco: o Docker Desktop guarda TUDO num arquivo grande (imagens, banco do Postgres,
// modelos da IA, sessões do WhatsApp) dentro do disco do Windows. Quando esse disco enche,
// os containers morrem sem aviso e a conexão do WhatsApp cai sozinha — e nada no painel avisa.
// Este módulo mede o espaço que sobra e avisa antes de virar problema.
import fs from 'node:fs';
import path from 'node:path';
import { log, emit } from './bus.js';
import { q, run, DATA_DIR } from './db.js';

const GB = 1e9;
const gb = b => (b / GB).toFixed(1).replace('.', ',');

/* As fotos que os clientes mandam (a casa do anúncio) ficam em /data/media. Depois de
   lidas, elas não servem para mais nada — e foto accumulando é foto enchendo o disco
   (o mesmo disco do Docker). Depois de 15 dias, a foto e o registro dela são apagados. */
function limpaFotos(anos = 15) {
  try {
    const limite = Date.now() - anos * 86400e3;
    const velhas = q('SELECT id, path FROM media WHERE ts < ?', limite);
    for (const m of velhas) { try { if (m.path && fs.existsSync(m.path)) fs.unlinkSync(m.path); } catch {} }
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

let ultimo = null, avisado = false;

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
  const mudou = !ultimo || ultimo.pct !== d.pct;
  ultimo = d;
  if (d.critico && !avisado) {
    avisado = true;
    log('warn', 'disco', `Espaço em disco CRÍTICO: só ${gb(d.livre)} GB livres de ${gb(d.total)} GB (${d.pct}% usado). O Docker usa esse mesmo disco — se encher, o WhatsApp desconecta sozinho e os containers caem. Libere espaço ou mova o Docker para outro disco.`);
    emit({ type: 'disco' });
  } else if (d.aviso && !avisado) {
    avisado = true;
    log('warn', 'disco', `Espaço em disco baixo: ${gb(d.livre)} GB livres de ${gb(d.total)} GB (${d.pct}% usado).`);
    emit({ type: 'disco' });
  } else if (!d.aviso && avisado && mudou) {
    avisado = false;
    log('info', 'disco', `Espaço em disco voltou ao normal: ${gb(d.livre)} GB livres.`);
    emit({ type: 'disco' });
  }
  return d;
}

export function iniciarDisco() {
  setTimeout(() => { try { vigiarDisco(); } catch {} }, 5000);
  setTimeout(() => { try { limpaFotos(); } catch {} }, 15000);
  setInterval(() => { try { vigiarDisco(); } catch (e) { log('error', 'disco', e.message); } }, 10 * 60e3).unref?.();
  setInterval(() => { try { limpaFotos(); } catch (e) { log('error', 'disco', e.message); } }, 24 * 60 * 60e3).unref?.();
}
