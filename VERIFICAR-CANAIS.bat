@echo off
rem Verifica os canais Instagram e Messenger do ZapFlow: aparecem no painel, estao
rem logados de verdade e as mensagens chegam. Nao muda nada, so le e mostra.
cd /d "%~dp0"
title ZapFlow - verificar canais
set PORTA=3000
for /f "tokens=2 delims==" %%a in ('findstr /b "APP_PORT=" .env 2^>nul') do set PORTA=%%a

echo.
echo  ==========================================================
echo     ZapFlow - verificacao dos canais
echo  ==========================================================
echo.

where docker.exe >nul 2>&1
if errorlevel 1 (
  echo  [!] Docker nao encontrado. Abra o Docker Desktop e tente de novo.
  pause
  exit /b 1
)

echo  [1/4] Os containers que estao de pe...
echo.
docker compose -f docker-compose.yml -f docker-compose.msn.yml ps
echo.

echo  [2/4] O painel que esta rodando tem o canal novo...
echo.
docker exec -i zapflow node /backups/diag/d12.mjs
echo.

echo  [3/4] Ultimas linhas do servico do Messenger...
echo.
docker logs zapflow_msn --tail 25 --timestamps 2>&1
echo.

echo  [4/4] Ultimas linhas do servico do Instagram...
echo.
docker logs zapflow_ig --tail 15 --timestamps 2>&1
echo.

echo  ==========================================================
echo     Os detalhes ficaram em: backups\diag\d12.json
echo  ==========================================================
echo.
pause
