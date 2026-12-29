@echo off
rem Atalho do dia a dia: garante que o Docker e o ZapFlow estao ligados e abre o painel.
cd /d "%~dp0"
title ZapFlow
set PORTA=3000
for /f "tokens=2 delims==" %%a in ('findstr /b "APP_PORT=" .env 2^>nul') do set PORTA=%%a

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
rem Com --build o Docker reconstroi a imagem do ZapFlow: e assim que as alteracoes no
rem codigo entram no sistema. As camadas ficam em cache, entao leva poucos segundos.
rem Se a placa de video nao subir, refaz sem ela (a IA roda no processador, mais devagar).
if exist ".gpu" goto com_gpu
:sem_gpu
docker compose -f docker-compose.yml up -d --build
goto abrindo

:com_gpu
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build
if errorlevel 1 goto gpu_falhou
goto abrindo

:gpu_falhou
echo  A placa de video nao subiu; seguindo sem ela (a IA fica mais lenta)...
del ".gpu" 2>nul
docker compose -f docker-compose.yml up -d --build

:abrindo
rem O servico do Messenger (canal nao oficial) e opcional: se ele nao subir,
rem o ZapFlow continua funcionando normal.
docker compose -f docker-compose.yml -f docker-compose.msn.yml up -d --build msn >nul 2>nul
echo  Abrindo o ZapFlow...
set /a n=0
:espera_painel
curl -s -f -o nul "http://localhost:%PORTA%/api/health" >nul 2>nul
if not errorlevel 1 goto abrir
set /a n+=1
if %n% GEQ 45 goto abrir
timeout /t 2 /nobreak >nul
goto espera_painel

:abrir
start "" "http://localhost:%PORTA%"
exit /b 0

:sem_docker
echo.
echo  O Docker nao ligou. Abra o "Docker Desktop" pelo menu Iniciar,
echo  espere ficar verde e clique no atalho ZapFlow de novo.
pause
