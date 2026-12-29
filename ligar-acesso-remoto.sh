#!/usr/bin/env bash
# Liga o acesso ao ZapFlow de fora (Cloudflare Tunnel). O link aparece em Configurações.
cd "$(dirname "$0")"; CF="-f docker-compose.yml"; [ -f .gpu ] && CF="$CF -f docker-compose.gpu.yml"
docker compose $CF --profile remoto up -d tunnel && echo "Pronto: veja o link em Configurações > Acesso de fora do escritório."
