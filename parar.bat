@echo off
cd /d "%~dp0"
echo Desligando o ZapFlow (seus dados e celulares conectados sao mantidos)...
docker compose down
echo.
echo Pronto. Para ligar de novo, rode iniciar.bat
pause
