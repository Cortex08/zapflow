@echo off
rem ============================================================================
rem  ZapFlow - move o Docker Desktop para outro disco (padrao: E:).
rem
rem  POR QUE: o Docker guarda imagens, banco de dados, modelos da IA e as sessoes
rem  do WhatsApp dentro de um arquivo grande no disco do Windows. Se esse disco
rem  encher, os containers caem sozinhos e o WhatsApp desconecta sem aviso.
rem
rem  O script primeiro mostra quanto espaço o Docker esta usando e, se o seu
rem  Docker for da versao antiga, faz a mudanca sozinho. Se for da versao nova,
rem  ele explica o caminho pelo painel do Docker (que e mais seguro).
rem
rem  NADA se perde: o script exporta antes de apagar e so desregistra depois
rem  de conferir que o export deu certo.
rem ============================================================================
cd /d "%~dp0"
title ZapFlow - mover o Docker para outro disco
set DEST=E:\DockerData

echo.
echo  ==========================================================
echo    ZapFlow - mover o Docker para o %DEST%
echo  ==========================================================
echo.
echo  === 1) Quanto o Docker esta usando agora ===
docker system df
echo.
echo  === 2) Versao do Docker Desktop ===
for /f "tokens=3" %%v in ('docker version --format "{{.Client.Version}}" 2^>nul') do set DCVER=%%v
echo  Docker: %DCVER%
powershell -NoProfile -Command "$p='C:\Program Files\Docker\Docker\Docker Desktop.exe'; if(Test-Path $p){ (Get-Item $p).VersionInfo.ProductVersion } else { 'nao encontrado' }"
echo.

echo  === 3) Descobrindo onde o Docker guarda os dados ===
if exist "%LOCALAPPDATA%\Docker\wsl\disk\docker_data.vhdx" (
  echo  Versao nova: os dados estao em %LOCALAPPDATA%\Docker\wsl\disk\docker_data.vhdx
  echo.
  echo  ----------------------------------------------------------
  echo   ESTE E O CAMINHO MAIS SEGURO - faca pelo painel do Docker:
  echo.
  echo     1) Feche este arquivo. Abra o "Docker Desktop".
  echo     2) Clique na engrenagem (Settings) ^> Resources ^> Advanced.
  echo     3) Em "Disk image location", escolha a pasta  %DEST%
  echo        (crie a pasta se ela ainda nao existir).
  echo     4) Clique em "Apply & restart" e espere.
  echo.
echo     O Docker para, muda o arquivo para o E: e volta sozinho.
echo     Pode demorar alguns minutos na primeira vez.
  echo  ----------------------------------------------------------
  echo.
  echo  (Se a opcao "Disk image location" nao aparecer na sua versao do
  echo   Docker Desktop, me avise que eu te passo o caminho antigo.)
  echo.
  pause
  exit /b 0
)

echo  Versao antiga: os dados estao na distribuicao WSL "docker-desktop-data".
echo.
echo  === 4) Preparando ===
echo  Vamos fechar o Docker Desktop e exportar os dados para %DEST%.
echo  Isso pode levar varios minutos (o arquivo e grande).
echo.
choice /C SN /N /M "Pode continuar? (S=sim, N=nao) "
if errorlevel 2 exit /b 0

if not exist "%DEST%" mkdir "%DEST%"

echo  Fechando o Docker Desktop...
taskkill /IM "Docker Desktop.exe" /F >nul 2>&1
taskkill /IM "com.docker.backend.exe" /F >nul 2>&1
timeout /t 5 /nobreak >nul
wsl --shutdown

echo.
echo  Exportando os dados (aguarde, nao feche a janela)...
wsl --export docker-desktop-data "%DEST%\docker-data.tar"
if errorlevel 1 (
  echo.
  echo  [!] O export falhou. NADA foi apagado - o Docker continua como estava.
  pause
  exit /b 1
)

for %%A in ("%DEST%\docker-data.tar") do set TARSIZE=%%~zA
if not defined TARSIZE set TARSIZE=0
echo  Arquivo exportado: %TARSIZE% bytes
if %TARSIZE% LSS 1000000 (
  echo.
  echo  [!] O arquivo exportado esta vazio - abortando para nao perder nada.
  pause
  exit /b 1
)

echo.
echo  Trocando a pasta de dados do Docker para %DEST%\docker-data ...
wsl --unregister docker-desktop-data
wsl --import docker-desktop-data "%DEST%\docker-data" "%DEST%\docker-data.tar" --version 2
if errorlevel 1 (
  echo.
  echo  [!] A importacao falhou. O backup esta em %DEST%\docker-data.tar
  echo      (nao apague esse arquivo). Reinicie o Docker Desktop e me chame.
  pause
  exit /b 1
)

echo.
echo  Apagando o arquivo temporario (a copia de seguranca continua em %DEST%\docker-data)...
del "%DEST%\docker-data.tar"

echo.
echo  ==========================================================
echo   Pronto! Abra o Docker Desktop e espere ficar verde.
echo   Depois rode o ZapFlow (atalho "ZapFlow") e o
echo   LIMPAR-ESPACO.bat para conferir o espaco.
echo  ==========================================================
echo.
pause
