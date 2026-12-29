@echo off
rem Aplica as correcoes do ZapFlow: liga o Docker se precisar, reconstroi a imagem,
rem liga a placa de video (com reserva para CPU) e roda a verificacao.
rem Pode deixar rodando. Os dados (contatos, conversas, campanhas) NAO se perdem.
cd /d "%~dp0"
title ZapFlow - aplicar correcoes
set PORTA=3000
for /f "tokens=2 delims==" %%a in ('findstr /b "APP_PORT=" .env 2^>nul') do set PORTA=%%a

echo.
echo  ==========================================================
echo     ZapFlow - aplicar correcoes
echo  ==========================================================
echo.

where docker.exe >nul 2>&1
if errorlevel 1 (
  echo  [!] Docker nao encontrado. Abra o Docker Desktop pelo menu Iniciar e tente de novo.
  echo.
  pause
  exit /b 1
)

docker info >nul 2>nul
if not errorlevel 1 goto docker_ok
echo  Ligando o Docker, aguarde (pode levar 1 ou 2 minutos)...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a n=0
:espera_docker
timeout /t 3 /nobreak >nul
docker info >nul 2>nul
if not errorlevel 1 goto docker_ok
set /a n+=1
if %n% GEQ 80 goto sem_docker
goto espera_docker

:docker_ok
echo  [1/8] Reconstruindo o ZapFlow (1 a 3 minutos). As camadas ficam em cache...
echo.
if exist ".gpu" goto com_gpu
:sem_gpu
docker compose -f docker-compose.yml up -d --build
if errorlevel 1 goto falhou
goto placa

:com_gpu
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build
if errorlevel 1 goto gpu_falhou
goto placa

:gpu_falhou
echo.
echo  A placa de video nao subiu; seguindo sem ela (a IA fica mais lenta)...
del ".gpu" 2>nul
docker compose -f docker-compose.yml up -d --build
if errorlevel 1 goto falhou

:placa
echo.
echo  [1b/8] Subindo o servico do Messenger (canal nao oficial do Facebook)...
docker compose -f docker-compose.yml -f docker-compose.msn.yml up -d --build msn
if errorlevel 1 (
  echo  [!] O servico do Messenger NAO subiu (falta de internet no build, provavelmente).
  echo  O resto do ZapFlow continua funcionando normalmente.
) else (
  echo  Messenger no ar.
)
echo.
echo  [2/8] Esperando o painel subir...
ping -n 20 127.0.0.1 >nul

echo  [3/8] Verificando o webhook e as mensagens atrasadas...
echo.
docker exec -i zapflow node /backups/diag/d7.mjs
echo.
echo  [4/8] Ajustando o prompt da IA (tamanho do imóvel sempre em cômodos)...
echo.
docker exec -i zapflow node /backups/diag/d9.mjs
echo.
echo  [5/8] Conferindo as mensagens recebidas (webhook)...
echo.
docker exec -i zapflow node /backups/diag/d10.mjs
echo.
echo  [6/8] Guardando o log do Evolution (para ver por que a conexao cai)...
if not exist "%~dp0backups\diag" mkdir "%~dp0backups\diag"
docker logs evolution_api --tail 120 --timestamps > "%~dp0backups\diag\log-evolution.txt" 2>&1
docker inspect evolution_api --format "reinicios={{.RestartCount}} OOMKilled={{.State.OOMKilled}} inicio={{.State.StartedAt}}" > "%~dp0backups\diag\docker-inspect.txt" 2>&1
echo  pronto.
echo.
echo  [7/8] Conferindo o acesso remoto (link de fora do escritorio)...
echo.
docker exec -i zapflow node /backups/diag/d11.mjs
echo.
echo  [8/8] Verificando os canais Instagram e Messenger (aparecem? estao logados?)...
echo.
docker exec -i zapflow node /backups/diag/d12.mjs
echo.
echo  ==========================================================
echo     PRONTO! Abrindo http://localhost:%PORTA%
echo.
echo     Teste rapido: mande um "oi" de outro celular. Em poucos
echo     segundos a mensagem tem que aparecer em Conversas e a IA
echo     tem que responder.
echo.
echo     No painel:
echo       1) Atendimento - aba "Em atendimento" - "Devolver todas a IA"
echo       2) Atendente IA - Configurar - modo "Automatico" (para a IA
echo          responder sozinha, e nao so sugira)
echo  ==========================================================
echo.
start "" "http://localhost:%PORTA%"
pause
exit /b 0

:falhou
echo.
echo  [!] Falhou ao subir o ZapFlow. Tente o instalador completo:
echo      %~dp0INSTALAR-ZAPFLOW.bat
echo.
pause
exit /b 1

:sem_docker
echo.
echo  O Docker nao ligou. Abra o "Docker Desktop" pelo menu Iniciar,
echo  espere ficar verde e rode este arquivo de novo.
pause
