@echo off
rem ZapFlow - instalador de um clique. Clique duas vezes e deixe rodar.
cd /d "%~dp0"
title ZapFlow - Instalacao
if not exist "%~dp0instalar.ps1" (
  echo.
  echo  [!] Extraia o arquivo .zip INTEIRO para uma pasta antes de rodar
  echo      ^(botao direito no .zip ^> Extrair tudo^).
  echo.
  pause
  exit /b 1
)
set "EXTRA="
if /i "%~1"=="continuar" set "EXTRA=-Continuacao"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" %EXTRA%
