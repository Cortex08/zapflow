@echo off
title ZapFlow - corrigir acesso (senha do painel)
cd /d "%~dp0"
echo.
echo  ================================================================
echo   CORRIGIR ACESSO DO ZAPFLOW
echo.
echo   O banco do painel ficou de uma instalacao antiga (16/11), com
echo   OUTRA senha. Por isso a senha do arquivo "ZapFlow - ACESSO.txt"
echo   nao entra. O mesmo vale para a senha do banco da Evolution.
echo.
echo   Este script apaga SOMENTE os bancos vazios e recria tudo:
echo     - banco do painel        (0 contatos, 0 campanhas, 0 mensagens)
echo     - banco da Evolution     (0 numeros conectados)
echo     - cache Redis e sessoes do Instagram
echo.
echo   NAO apaga os modelos de IA (Ollama/Whisper). Nada de 5 GB
echo   para baixar de novo.
echo.
echo   Depois disso a senha do arquivo "ZapFlow - ACESSO.txt" passa
echo   a valer.
echo  ================================================================
echo.
pause

echo.
echo  [1/4] Parando os containers...
docker compose down --remove-orphans

echo.
echo  [2/4] Removendo os bancos antigos...
docker volume rm zapflow_zapflow_data zapflow_postgres_data zapflow_evolution_instances zapflow_redis_data zapflow_ig_data

echo.
echo  [3/4] Subindo tudo de novo...
docker compose up -d

echo.
echo  [4/4] Esperando o painel responder...
set /a n=0
:espera
curl -s -f -o nul "http://localhost:3000/api/health" >nul 2>nul
if not errorlevel 1 goto pronto
set /a n+=1
if %n% GEQ 60 goto demorou
timeout /t 2 /nobreak >nul
goto espera

:pronto
echo.
echo  ================================================================
echo   PRONTO. Entre com o usuario e a senha do arquivo
echo   "ZapFlow - ACESSO.txt" na Area de Trabalho.
echo.
echo   Depois de entrar, troque a senha em Configuracoes.
echo   Para o acesso pelo celular, rode ligar-acesso-remoto.bat.
echo  ================================================================
start "" "http://localhost:3000"
pause
exit /b 0

:demorou
echo.
echo  O painel demorou a responder. Abra o Docker Desktop e veja se o
echo  container "zapflow" esta verde, depois tente http://localhost:3000
pause
