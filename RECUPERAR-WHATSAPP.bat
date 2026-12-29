@echo off
rem ============================================================================
rem  ZapFlow - recupera o WhatsApp e coleta o diagnostico do Docker.
rem  O que faz:
rem    1) reinicia o container do Evolution (a sessao "zombie" so se resolve assim)
rem    2) espera o WhatsApp reconectar
rem    3) grava os logs em backups\diag\ para eu ler o motivo da queda
rem  O numero do WhatsApp NAO e desvinculado: a sessao fica salva no volume.
rem ============================================================================
cd /d "%~dp0"
title ZapFlow - recuperar WhatsApp
set D=%~dp0backups\diag
if not exist "%D%" mkdir "%D%"

echo.
echo  === 1) Reiniciando o container do Evolution...
rem "up -d" recria o container (assim pega o LOG_LEVEL novo); "restart" so reinicia.
docker compose up -d evolution
if errorlevel 1 (
  echo  [!] O comando falhou. Tentando pelo nome do container...
  docker restart evolution_api
)
echo.
echo  === 2) Esperando o WhatsApp reconectar (30 segundos)...
timeout /t 30 /nobreak >nul

echo.
echo  === 3) Estado dos containers ===
docker ps --format "table {{.Names}}\t{{.Status}}" > "%D%\docker-ps.txt" 2>&1
type "%D%\docker-ps.txt"
echo.
echo  === memoria em uso ===
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}" > "%D%\docker-stats.txt" 2>&1
type "%D%\docker-stats.txt"
echo.
echo  === reinicios do container do Evolution ===
docker inspect evolution_api --format "reinicios={{.RestartCount}}  OOMKilled={{.State.OOMKilled}}  inicio={{.State.StartedAt}}" > "%D%\docker-inspect.txt" 2>&1
type "%D%\docker-inspect.txt"
echo.
echo  === ultimas linhas do log do Evolution ===
docker logs evolution_api --tail 60 --timestamps > "%D%\log-evolution.txt" 2>&1
powershell -NoProfile -Command "Get-Content '%D%\log-evolution.txt' -Tail 20"
echo.
echo  Log do ZapFlow:
docker logs zapflow --tail 40 --timestamps > "%D%\log-zapflow.txt" 2>&1
powershell -NoProfile -Command "Get-Content '%D%\log-zapflow.txt' -Tail 12"
echo.
echo  ==========================================================
echo   Pronto. Agora mande um "oi" de outro celular e veja
echo   se aparece em Conversas (leva uns segundos).
echo   Os arquivos de diagnostico estao em: %D%
echo  ==========================================================
echo.
pause
