@echo off
rem Liga o acesso ao ZapFlow de fora do escritorio (link seguro https, sem abrir porta no roteador).
cd /d "%~dp0"
set CF=-f docker-compose.yml
if exist ".gpu" set CF=-f docker-compose.yml -f docker-compose.gpu.yml
echo  Ligando o acesso remoto...
docker compose %CF% --profile remoto up -d tunnel
echo.
echo  Pronto. Em 10 a 20 segundos o link aparece no painel:
echo  Configuracoes ^> Acesso de fora do escritorio.
timeout /t 12 /nobreak >nul
start "" "http://localhost:3000/#configuracoes"
