@echo off
rem Teste de inteligencia da Estela: roda situacoes de atendimento na IA de verdade
rem (o mesmo modelo e o mesmo CRM do ZapFlow) e da uma nota de 0 a 100.
rem E seguro com o sistema no ar: usa uma COPIA do banco, nao manda nada no WhatsApp
rem e nao marca visita nem grava nada no CRM. Gasta um pouco do plano da IA.
cd /d "%~dp0"
title ZapFlow - teste de inteligencia da IA
echo.
echo  ==========================================================
echo     Teste de inteligencia da IA (leva de 2 a 6 minutos)
echo  ==========================================================
echo.
docker ps --format "{{.Names}}" | findstr /x "zapflow" >nul
if errorlevel 1 (
  echo  O ZapFlow nao esta rodando. Abra o iniciar.bat primeiro.
  pause
  exit /b 1
)
docker exec zapflow node testar-ia.js
if errorlevel 1 (
  echo.
  echo  O teste nao terminou. Rode o APLICAR-CORRECOES.bat ^(o arquivo do teste vem com ele^) e tente de novo.
  pause
  exit /b 1
)
echo.
echo  Abrindo o relatorio... ^(ele fica em backups\teste-ia-ultimo.html^)
start "" "%~dp0backups\teste-ia-ultimo.html"
pause
