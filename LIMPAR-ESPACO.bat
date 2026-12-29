@echo off
rem ============================================================================
rem  ZapFlow - mostra onde o espaco do Docker esta sendo gasto e limpa o que
rem  pode ser limpo com segurança.
rem
rem  ATENCAO: este script NAO apaga volumes (onde ficam o banco do ZapFlow, a
rem  sessao do WhatsApp, o Postgres e o modelo da IA). Se voce quer mudar o
rem  Docker de disco, use MOVER-DOCKER-PARA-OUTRO-DISCO.bat.
rem ============================================================================
cd /d "%~dp0"
title ZapFlow - espaco em disco

echo.
echo  ==========================================================
echo    ZapFlow - espaco em disco
echo  ==========================================================
echo.
echo  === Espaco nas unidades ===
powershell -NoProfile -Command "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Used -ne $null} | ForEach-Object { '{0}  {1,8:N1} GB usados de {2,8:N1} GB   ({3:N0}% cheio)  livre: {4:N1} GB' -f $_.Name, ($_.Used/1GB), (($_.Used+$_.Free)/1GB), (($_.Used/($_.Used+$_.Free))*100), ($_.Free/1GB) }"
echo.
echo  === Onde o Docker esta gastando espaco ===
docker system df
echo.
echo  === Limpando o que e seguro (cache de build e imagens soltas) ===
echo     (o banco, as sessoes do WhatsApp e o modelo da IA NAO sao tocados)
docker builder prune -f
docker image prune -f
docker container prune -f
echo.
echo  === Depois da limpeza ===
docker system df
echo.
echo  ==========================================================
echo   Se o C: continuar cheio, o proximo passo e MOVER-DOCKER-
echo   PARA-OUTRO-DISCO.bat (muda o Docker para o E:).
echo  ==========================================================
echo.
pause
