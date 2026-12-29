@echo off
rem Desliga o acesso de fora do escritorio. O ZapFlow continua funcionando aqui.
cd /d "%~dp0"
docker compose --profile remoto stop tunnel
docker compose --profile remoto rm -f tunnel >nul 2>nul
echo  Acesso remoto desligado.
pause
