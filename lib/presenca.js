// Presença da equipe: quem está online agora e em qual tela — pra um admin bater o olho
// e ver "a Rubia está no Atendimento", sem precisar perguntar. Guardado em memória (não no
// banco): é um estado de "agora", não um histórico — reinicia com o servidor, sem problema.
import { q } from './db.js';

const PRESENCA = new Map(); // username -> { pagina, atualizado_em }
const AUSENTE_APOS = 90e3;  // sem avisar nada por 90s = considera que saiu/trocou de aba

/** Chamado pela própria pessoa (a cada ida de página ou a cada ciclo de atualização
 *  automática) pra avisar "ainda estou aqui, e estou em tal tela". */
export function marcar(username, pagina) {
  PRESENCA.set(username, { pagina: String(pagina || '').slice(0, 40), atualizado_em: Date.now() });
}

const NOMES_TELA = {
  dashboard: 'Painel', campaigns: 'Campanhas', contacts: 'Contatos', instances: 'WhatsApp', instagram: 'Instagram',
  maps: 'Buscar empresas', atendimento: 'Atendimento', inbox: 'Conversas', ia: 'Atendente IA', templates: 'Modelos',
  quick: 'Envio rápido', install: 'Instalação', logs: 'Atividade', settings: 'Configurações', resultados: 'Resultados',
  saude: 'Saúde dos chips', equipe: 'Equipe', conta: 'Minha conta',
};

/** Lista pro admin: pra cada pessoa ativa, se está online agora e em qual tela —
 *  quem nunca avisou nada (ou não loga há muito tempo) aparece como "offline". */
export function listar() {
  const agora = Date.now();
  return q("SELECT username, nome, role FROM users WHERE ativo=1 ORDER BY nome, username").map(u => {
    const p = PRESENCA.get(u.username);
    const online = !!p && (agora - p.atualizado_em) < AUSENTE_APOS;
    return { username: u.username, nome: u.nome || u.username, role: u.role || 'admin', online,
      pagina: online ? (NOMES_TELA[p.pagina] || p.pagina || '') : '', desde: p?.atualizado_em || null };
  });
}
