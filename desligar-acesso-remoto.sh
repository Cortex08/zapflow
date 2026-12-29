#!/usr/bin/env bash
cd "$(dirname "$0")"; docker compose --profile remoto stop tunnel && docker compose --profile remoto rm -f tunnel && echo "Acesso remoto desligado."
