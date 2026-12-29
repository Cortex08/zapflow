#!/usr/bin/env bash
cd "$(dirname "$0")"
D="docker"; docker info >/dev/null 2>&1 || D="sudo docker"
echo "Desligando o ZapFlow (seus dados e celulares conectados sao mantidos)..."
$D compose down
echo "Pronto. Para ligar de novo: ./iniciar.sh"
