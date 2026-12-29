@echo off
rem Diagnostico rapido do sistema ao vivo (sem reconstruir nada).
rem O resultado fica em backups\diag\d8.json
cd /d "%~dp0"
title ZapFlow - diagnostico
echo.
echo  Rodando o diagnostico do sistema ao vivo...
echo.
docker exec -i zapflow node /backups/diag/d8.mjs
if errorlevel 1 (
  echo.
  echo  [!] O container "zapflow" nao respondeu. O ZapFlow esta ligado?
  echo      Se nao estiver, clique duas vezes no atalho "ZapFlow" da Area de Trabalho.
  echo.
  pause
  exit /b 1
)
echo.
echo  Resultado em: %~dp0backups\diag\d8.json
echo  (esse arquivo e o que eu leio para saber o que esta acontecendo)
echo.
start "" notepad "%~dp0backups\diag\d8.json"
pause
