@echo off
rem Coleta o estado do Docker: containers, memoria e os logs da Evolution (motivo da queda).
rem Os arquivos ficam em backups\diag\
cd /d "%~dp0"
title ZapFlow - diagnostico do Docker
set D=%~dp0backups\diag
if not exist "%D%" mkdir "%D%"
echo.
echo  Coletando o estado do Docker (leva uns 10 segundos)...
echo.
docker ps -a --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" > "%D%\docker-ps.txt" 2>&1
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}" > "%D%\docker-stats.txt" 2>&1
docker logs evolution_api --tail 80 --timestamps > "%D%\log-evolution.txt" 2>&1
docker logs zapflow --tail 60 --timestamps > "%D%\log-zapflow.txt" 2>&1
docker inspect evolution_api --format "reinicios={{.RestartCount}} iniciado={{.State.StartedAt}}" > "%D%\docker-inspect.txt" 2>&1
echo  Pronto. Arquivos em %D%
echo.
echo  === containers ===
type "%D%\docker-ps.txt"
echo.
echo  === memoria ===
type "%D%\docker-stats.txt"
echo.
echo  === evolution (ultimas 25 linhas) ===
powershell -NoProfile -Command "Get-Content '%D%\log-evolution.txt' -Tail 25"
echo.
pause
