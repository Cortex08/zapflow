#!/usr/bin/env bash
# ZapFlow - instala o que falta (Docker), cria o .env com senhas aleatorias e sobe tudo.
set -u
cd "$(dirname "$0")"
say() { printf '%s\n' "$*"; }
die() { say ""; say " [!] $*"; exit 1; }

say ""
say " =========================================="
say "   ZapFlow  -  instalador e inicializador"
say " =========================================="
say ""

SUDO=""
[ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"

# 1) Docker instalado?
if ! command -v docker >/dev/null 2>&1; then
  say " O Docker nao esta instalado. Ele e o unico programa necessario:"
  say " com ele o ZapFlow, a Evolution API, o banco e o Instagram sobem juntos."
  case "$(uname -s)" in
    Linux)
      printf " Instalar o Docker agora (script oficial get.docker.com)? [S/n] "; read -r r
      case "${r:-S}" in [nN]*) die "Instale o Docker (https://docs.docker.com/engine/install/) e rode de novo." ;; esac
      command -v curl >/dev/null 2>&1 || die "Preciso do 'curl'. Instale-o (ex.: sudo apt install curl) e rode de novo."
      curl -fsSL https://get.docker.com | $SUDO sh || die "A instalacao do Docker falhou."
      $SUDO systemctl enable --now docker >/dev/null 2>&1 || true
      ;;
    Darwin)
      if command -v brew >/dev/null 2>&1; then
        printf " Instalar o Docker Desktop com o Homebrew agora? [S/n] "; read -r r
        case "${r:-S}" in [nN]*) ;; *) brew install --cask docker && say " Abra o aplicativo Docker uma vez, espere ele iniciar e rode este arquivo de novo."; exit 0 ;; esac
      fi
      open "https://www.docker.com/products/docker-desktop/" 2>/dev/null || true
      die "Instale o Docker Desktop, abra-o e rode este arquivo de novo."
      ;;
    *) die "Sistema nao suportado por este script. Instale o Docker e rode: docker compose up -d --build" ;;
  esac
fi

# 2) Docker ligado? (se precisar, usa sudo)
D="docker"
if ! docker info >/dev/null 2>&1; then
  if [ -n "$SUDO" ] && $SUDO docker info >/dev/null 2>&1; then D="$SUDO docker"
  else die "O Docker esta instalado mas desligado. Abra o Docker Desktop (ou rode: sudo systemctl start docker) e tente de novo."; fi
fi
$D compose version >/dev/null 2>&1 || die "Seu Docker nao tem o 'docker compose'. Atualize o Docker."

# 3) senhas
rnd() { if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"; else head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; fi; }
if [ ! -f .env ]; then
  [ -f .env.example ] || die "Falta o .env.example nesta pasta. Extraia o .zip inteiro antes de rodar."
  say " Criando o arquivo .env com senhas aleatorias..."
  sed -e "s|^EVOLUTION_API_KEY=.*|EVOLUTION_API_KEY=$(rnd 24)|" \
      -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rnd 16)|" \
      -e "s|^IG_API_KEY=.*|IG_API_KEY=$(rnd 16)|" \
      -e "s|^ADMIN_PASS=.*|ADMIN_PASS=$(rnd 6)|" .env.example > .env
  chmod 600 .env 2>/dev/null || true
fi

# 4) subir tudo
say ""
say " Baixando e iniciando os servicos (a primeira vez demora alguns minutos)..."
CF="-f docker-compose.yml"
if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then say " Placa NVIDIA encontrada - a IA vai usar a GPU."; CF="$CF -f docker-compose.gpu.yml"
else say " Sem placa NVIDIA - a IA vai rodar no processador (mais lenta)."; fi
$D compose $CF up -d --build || die "Algo falhou ao iniciar. Veja o erro acima."
# Messenger (canal nao oficial): opcional — se falhar, o resto continua funcionando.
$D compose -f docker-compose.yml -f docker-compose.msn.yml up -d --build msn >/dev/null 2>&1 && say " Servico do Messenger no ar." || say " O servico do Messenger nao subiu (opcional)."

# 5) esperar o painel
envv() { grep -E "^$1=" .env | head -n1 | cut -d= -f2-; }
PORTA="$(envv APP_PORT)"; PORTA="${PORTA:-3000}"
if command -v curl >/dev/null 2>&1; then
  for _ in $(seq 1 40); do curl -sf -o /dev/null "http://localhost:$PORTA/api/health" && break; sleep 3; done
fi

# 6) modelo da IA (só na primeira vez)
MODELO="$(envv OLLAMA_MODEL)"; MODELO="${MODELO:-qwen2.5:7b}"
if ! $D exec zapflow_ollama ollama list 2>/dev/null | grep -q "^$MODELO"; then
  say " Baixando o modelo da IA $MODELO (só na primeira vez, alguns GB)..."
  $D exec zapflow_ollama ollama pull "$MODELO" || say " [!] Não consegui baixar o modelo agora. Dá para baixar depois em Atendente IA → Configurar."
fi

say ""
say " =========================================="
say "   ZapFlow no ar!"
say ""
say "   Endereco : http://localhost:$PORTA"
say "   Usuario  : $(envv ADMIN_USER)"
say "   Senha    : $(envv ADMIN_PASS)"
say ""
say "   (a senha tambem esta no arquivo .env)"
say "   Para desligar: ./parar.sh   |   Para ligar de novo: ./iniciar.sh"
say "   Em um servidor (VPS): acesse http://IP-DO-SERVIDOR:$PORTA e libere a porta no firewall."
say " =========================================="
( command -v xdg-open >/dev/null 2>&1 && xdg-open "http://localhost:$PORTA" ) >/dev/null 2>&1 || ( command -v open >/dev/null 2>&1 && open "http://localhost:$PORTA" ) >/dev/null 2>&1 || true
