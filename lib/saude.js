// Saúde dos chips (WhatsApp): nota de risco de bloqueio, motivos, limite recomendado,
// pausa automática e aquecimento de chip novo (limite em rampa + conversas entre os próprios chips).
import { db, q, q1, run, getS, registerSchema } from './db.js';
import { log, emit } from './bus.js';
import { sendText } from './instances.js';
import { rand, today } from './util.js';
import { currentCompanyId, forEachCompany } from './tenancy.js';

registerSchema(raw => {
  raw.exec(`CREATE TABLE IF NOT EXISTS chip_eventos(id INTEGER PRIMARY KEY, instance_id INTEGER, tipo TEXT, ts INTEGER);
CREATE INDEX IF NOT EXISTS ix_chipev ON chip_eventos(instance_id, ts);
CREATE TABLE IF NOT EXISTS aquec_log(id INTEGER PRIMARY KEY, ts INTEGER, de INTEGER, para INTEGER, texto TEXT);`);
  const addCol = (t, c, d) => { try { raw.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch {} };
  addCol('instances', 'aquecer', 'INTEGER DEFAULT 0'); addCol('instances', 'aquecer_desde', 'INTEGER DEFAULT 0');
  addCol('instances', 'auto_pausado', 'INTEGER DEFAULT 0'); addCol('instances', 'primeira_conexao', 'INTEGER DEFAULT 0');
});

const DAY = 86400e3;
export function chipEvento(iid, tipo) {
  try { run('INSERT INTO chip_eventos(instance_id,tipo,ts) VALUES(?,?,?)', iid, tipo, Date.now()); if (tipo === 'conectou') run('UPDATE instances SET primeira_conexao=? WHERE id=? AND COALESCE(primeira_conexao,0)=0', Date.now(), iid); } catch {}
}

/* ---- aquecimento: limite diário em rampa (14 dias) ---- */
const RAMPA = [20, 30, 40, 50, 65, 80, 100, 120, 140, 160, 180, 200, 230, 260];
export const diaAquecimento = i => Math.floor((Date.now() - (i.aquecer_desde || Date.now())) / DAY);
export function limiteEfetivo(i) {
  if (!i.aquecer) return i.daily_limit;
  const d = diaAquecimento(i);
  if (d >= RAMPA.length) { run('UPDATE instances SET aquecer=0 WHERE id=?', i.id); log('info', 'saude', `${i.label}: aquecimento concluído (14 dias)`); return i.daily_limit; }
  return Math.min(i.daily_limit, RAMPA[d]);
}
const recomendadoPorIdade = dias => dias < 3 ? 30 : dias < 7 ? 60 : dias < 14 ? 120 : dias < 30 ? 200 : 300;

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').trim();

export function avaliar(i) {
  const desde = Date.now() - 7 * DAY;
  const m = q1(`SELECT SUM(status IN ('sent','delivered','read')) enviados, SUM(status IN ('delivered','read')) entregues,
      SUM(status='failed' AND COALESCE(updated_at,0)>=?) falhas FROM messages WHERE instance_id=? AND (sent_at>=? OR (status='failed' AND COALESCE(updated_at,0)>=?))`, desde, i.id, desde, desde);
  const enviados = m.enviados || 0, entregues = m.entregues || 0, falhas = m.falhas || 0;
  const respostas = q1(`SELECT COUNT(DISTINCT substr(mm.phone,-8)) n FROM messages mm WHERE mm.instance_id=? AND mm.sent_at>=? AND mm.status IN ('sent','delivered','read')
      AND EXISTS(SELECT 1 FROM inbox x WHERE x.direction='in' AND x.instance_id=mm.instance_id AND substr(x.phone,-8)=substr(mm.phone,-8) AND x.ts>mm.sent_at AND x.ts<mm.sent_at+?)`, i.id, desde, 3 * DAY).n || 0;
  const kws = getS('optout_keywords').split(',').map(norm).filter(Boolean);
  const descad = q(`SELECT text FROM inbox WHERE instance_id=? AND direction='in' AND ts>=? AND length(text)<25`, i.id, desde).filter(r => kws.includes(norm(r.text))).length;
  const quedas = q1(`SELECT COUNT(*) n FROM chip_eventos WHERE instance_id=? AND tipo='desconectou' AND ts>=?`, i.id, desde).n || 0;
  /* A última mensagem RECEBIDA. Se o chip está "conectado" mas ninguém writes há
     muito tempo (e ele recebia antes), a sessão do WhatsApp pode ter ficado zumbi:
     ela reconecta e avisa a confirmação de leitura, mas não entrega as mensagens.
     É o defeito que sumiu com a mensagem do cliente. */
  const ultIn = q1(`SELECT MAX(ts) t FROM inbox WHERE instance_id=? AND direction='in'`, i.id)?.t || 0;
  const ultIn7 = q1(`SELECT COUNT(*) n FROM inbox WHERE instance_id=? AND direction='in' AND ts>=?`, i.id, desde).n || 0;
  const horasSemMsg = ultIn ? Math.round((Date.now() - ultIn) / 36e5) : null;
  const idade = Math.max(0, Math.floor((Date.now() - (i.primeira_conexao || i.created_at || Date.now())) / DAY));
  const maxDia = q1(`SELECT MAX(n) n FROM (SELECT date(sent_at/1000,'unixepoch','localtime') d, COUNT(*) n FROM messages WHERE instance_id=? AND sent_at>=? AND status IN ('sent','delivered','read') GROUP BY d)`, i.id, desde).n || 0;

  let pen = 0; const motivos = [], dicas = [];
  const pct = (a, b) => b ? Math.round(a * 1000 / b) / 10 : 0;
  if (enviados >= 20) { const t = entregues / enviados; if (t < 0.9) { const p = Math.min(35, (0.9 - t) * 120); pen += p; motivos.push([p, `Só ${pct(entregues, enviados)}% das mensagens chegaram (o normal é acima de 90%).`]); dicas.push('Valide os números da lista antes de disparar (Contatos → Validar).'); } }
  const fr = falhas / Math.max(1, enviados + falhas);
  if (enviados + falhas >= 10 && fr > 0.05) { const p = Math.min(25, fr * 150); pen += p; motivos.push([p, `${pct(falhas, enviados + falhas)}% de falhas no envio.`]); dicas.push('Muitas falhas costumam ser números inválidos ou o WhatsApp já limitando o chip.'); }
  if (enviados >= 50) { const t = respostas / enviados; if (t < 0.03) { pen += 15; motivos.push([15, `Quase ninguém responde (${pct(respostas, enviados)}%). Para o WhatsApp isso parece spam.`]); dicas.push('Mensagem mais curta e pessoal, com pergunta no final, e lista mais qualificada.'); } }
  if (enviados >= 30 && descad / enviados > 0.02) { const p = Math.min(20, (descad / enviados) * 500); pen += p; motivos.push([p, `${descad} pessoa(s) pediram para sair (${pct(descad, enviados)}%). Denúncias vêm junto disso.`]); dicas.push('Limpe a lista e deixe claro quem está falando e por quê.'); }
  if (quedas) { const p = Math.min(30, quedas * 10); pen += p; motivos.push([p, `O número desconectou ${quedas}x nesta semana.`]); dicas.push('Quedas seguidas podem ser bloqueio temporário: reduza o volume por alguns dias.'); }
  if (i.status === 'open' && horasSemMsg !== null && horasSemMsg >= 24 && ultIn7 > 0) {
    const p = 20; pen += p;
    motivos.push([p, `Nenhuma mensagem recebida há ${horasSemMsg} h, mesmo com o número "conectado".`]);
    dicas.push('A sessão do WhatsApp pode ter ficado zumbi (reconecta, mas não entrega mensagem): rode o diagnóstico das mensagens recebidas.');
  }
  const rec = recomendadoPorIdade(idade);
  if (maxDia > rec * 1.2) { const p = idade < 14 ? 20 : 10; pen += p; motivos.push([p, `Mandou ${maxDia} num dia; para um chip com ${idade} dia(s) o seguro é até ${rec}.`]); dicas.push('Ligue o aquecimento ou baixe o limite diário.'); }
  if (idade < 14 && !i.aquecer) dicas.push('Chip novo: ligue o aquecimento por 14 dias antes de disparar muito.');
  if (enviados < 20) dicas.push('Pouco envio na semana: a nota fica mais precisa depois de 20+ mensagens.');

  const score = Math.max(0, Math.round(100 - pen));
  const nivel = i.status !== 'open' ? 'off' : score >= 70 ? 'ok' : score >= 40 ? 'atencao' : 'risco';
  const recomendado = Math.max(10, Math.round(rec * (score < 40 ? 0.3 : score < 70 ? 0.6 : 1)));
  const aq = q1('SELECT COUNT(*) n FROM aquec_log WHERE de=? AND ts>=?', i.id, Date.now() - DAY).n;
  return { id: i.id, label: i.label, phone: i.phone, status: i.status, enabled: !!i.enabled, score, nivel,
    motivos: motivos.sort((a, b) => b[0] - a[0]).map(x => x[1]), dicas: [...new Set(dicas)].slice(0, 3),
    metricas: { enviados, entrega: enviados ? pct(entregues, enviados) : null, resposta: enviados ? pct(respostas, enviados) : null, falhas: pct(falhas, enviados + falhas), descadastros: descad, quedas, idade_dias: idade, max_dia: maxDia, horas_sem_mensagem: horasSemMsg },
    limite: i.daily_limit, limite_hoje: limiteEfetivo(i), recomendado, enviados_hoje: i.sent_day === today() ? i.sent_today : 0,
    aquecer: !!i.aquecer, aquecer_dia: i.aquecer ? diaAquecimento(i) + 1 : 0, aquecer_conversas_24h: aq, auto_pausado: !!i.auto_pausado };
}
export const saudeTodos = () => q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp' ORDER BY id").map(avaliar);

/* ---- pausa automática ---- */
export function verificar() {
  if (getS('saude_auto_pausar') === '0') return;
  for (const i of q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp' AND status='open' AND enabled=1")) {
    const a = avaliar(i);
    if (a.score < 40 && a.metricas.enviados >= 30) {
      run('UPDATE instances SET enabled=0, auto_pausado=1 WHERE id=?', i.id);
      log('warn', 'saude', `🛡️ ${i.label} tirado das campanhas: risco alto de bloqueio (nota ${a.score}). ${a.motivos[0] || ''}`); emit({ type: 'instance' });
    }
  }
}

/* ---- conversas de aquecimento entre os próprios chips ---- */
const PARES = [['Bom dia! Tudo certo por aí?', 'Bom dia! Tudo ótimo e com você?'], ['Conseguiu ver aquele orçamento?', 'Vi sim, depois te mando os detalhes'],
  ['Que horas você chega amanhã?', 'Lá pelas 9h, te aviso quando sair'], ['Viu o jogo ontem?', 'Vi! Que sufoco no final kkk'], ['Me manda o endereço de novo?', 'Mando já já'],
  ['Obrigado pela ajuda hoje 🙏', 'Imagina, precisando é só chamar'], ['Vai dar pra passar aqui mais tarde?', 'Acho que sim, lá pelas 17h'], ['Boa tarde! Chegou a encomenda?', 'Chegou sim, tudo certinho'],
  ['Lembra de levar os documentos', 'Já separei, obrigado por lembrar'], ['Tá chovendo muito aí?', 'Aqui deu uma parada agora'], ['Fechou a reunião de amanhã?', 'Fechado, 10h'],
  ['Consegue me ligar depois?', 'Consigo, te ligo no fim da tarde'], ['Ficou ótimo o resultado!', 'Que bom que gostou 😄'], ['Já almoçou?', 'Ainda não, vou agora'], ['Bom fim de semana!', 'Pra você também!']];
const proximo = new Map();
export async function aquecerTick() {
  const h = +new Intl.DateTimeFormat('en-GB', { timeZone: getS('timezone') || 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  if (h < 9 || h >= 20) return;
  const abertos = q("SELECT * FROM instances WHERE COALESCE(channel,'whatsapp')='whatsapp' AND status='open' AND phone IS NOT NULL AND phone<>''");
  const cid = currentCompanyId();
  for (const i of abertos.filter(x => x.aquecer)) {
    const outros = abertos.filter(x => x.id !== i.id); if (!outros.length) continue;
    const meta = Math.min(20, 4 + diaAquecimento(i) * 2);
    if (q1('SELECT COUNT(*) n FROM aquec_log WHERE de=? AND ts>=?', i.id, Date.now() - DAY).n >= meta) continue;
    const chave = `${cid}:${i.id}`;
    if ((proximo.get(chave) || 0) > Date.now()) continue;
    proximo.set(chave, Date.now() + rand(25, 70) * 60e3);
    const par = outros[rand(0, outros.length - 1)], [pergunta, resposta] = PARES[rand(0, PARES.length - 1)];
    try {
      await sendText(i.name, par.phone, pergunta, rand(2000, 5000)); run('INSERT INTO aquec_log(ts,de,para,texto) VALUES(?,?,?,?)', Date.now(), i.id, par.id, pergunta);
      setTimeout(() => sendText(par.name, i.phone, resposta, rand(2000, 6000)).catch(() => {}), rand(40, 180) * 1000);
    } catch (e) { log('warn', 'saude', `Aquecimento de ${i.label}: ${e.message}`); }
  }
}
export function iniciarSaude() {
  setInterval(() => forEachCompany(() => { try { verificar(); } catch (e) { log('error', 'saude', e.message); } }), 15 * 60e3).unref?.();
  setInterval(() => forEachCompany(() => { aquecerTick().catch(() => {}); }), 5 * 60e3).unref?.();
}
