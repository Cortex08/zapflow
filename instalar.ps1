# ZapFlow - instalador de um clique para Windows 10/11.
# Faz tudo sozinho: liga a virtualizacao (WSL2), instala o Docker Desktop sem perguntas,
# continua sozinho depois de reiniciar, baixa e liga o ZapFlow + Evolution + IA (Ollama),
# baixa o modelo da IA, cria o atalho na Area de Trabalho e deixa tudo ligando com o Windows.
param([switch]$Continuacao, [string]$Usuario = '')

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
Set-Location -LiteralPath $PSScriptRoot
$Pasta = $PSScriptRoot
$Log = Join-Path $Pasta 'instalar.log'
try { Start-Transcript -Path $Log -Append | Out-Null } catch {}

function Titulo($t) { Write-Host ''; Write-Host "  $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "    OK  $t" -ForegroundColor Green }
function Info($t) { Write-Host "    ..  $t" }
function Aviso($t) { Write-Host "    !!  $t" -ForegroundColor Yellow }
function Parar($t) {
  Write-Host ''; Write-Host "  [X] $t" -ForegroundColor Red
  Write-Host "      Detalhes no arquivo instalar.log, nesta pasta." -ForegroundColor DarkGray
  try { Stop-Transcript | Out-Null } catch {}
  Read-Host '  Aperte ENTER para fechar' | Out-Null; exit 1
}

# ---------- 0) administrador ----------
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  $u = "$env:USERDOMAIN\$env:USERNAME"
  $argsElev = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Usuario `"$u`""
  if ($Continuacao) { $argsElev += ' -Continuacao' }
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList $argsElev | Out-Null } catch { Parar 'Preciso de permissao de administrador. Clique em SIM na janela do Windows.' }
  exit 0
}
if (-not $Usuario) { $Usuario = "$env:USERDOMAIN\$env:USERNAME" }

Clear-Host
Write-Host ''
Write-Host '  ==========================================================' -ForegroundColor Green
Write-Host '     ZapFlow - instalacao automatica' -ForegroundColor Green
Write-Host '     Pode deixar rodando. Na primeira vez demora (downloads).' -ForegroundColor Green
Write-Host '  ==========================================================' -ForegroundColor Green

# ---------- 1) o computador aguenta? ----------
Titulo '[1/8] Verificando o computador'
$build = [Environment]::OSVersion.Version.Build
if ($build -lt 19041) { Parar "Windows desatualizado (versao $build). Atualize o Windows 10/11 pelo Windows Update e rode de novo." }
Ok "Windows compativel (versao $build)"
$cs = Get-CimInstance Win32_ComputerSystem
$ram = [math]::Round($cs.TotalPhysicalMemory / 1GB)
if ($ram -lt 8) { Aviso "Pouca memoria ($ram GB). Vai funcionar, mas a IA fica lenta. Ideal: 16 GB." } else { Ok "Memoria: $ram GB" }
$drive = (Get-Item -LiteralPath $Pasta).PSDrive.Name
$livre = [math]::Round((Get-PSDrive $drive).Free / 1GB)
$livreC = [math]::Round((Get-PSDrive C).Free / 1GB)
if ($livreC -lt 25) { Aviso "Pouco espaco livre no disco C: ($livreC GB). O Docker e a IA precisam de uns 25 GB." } else { Ok "Espaco livre: $livreC GB no C:" }
$virt = $false
try { $virt = [bool]((Get-CimInstance Win32_Processor | Select-Object -First 1).VirtualizationFirmwareEnabled) } catch {}
if (-not $virt -and -not $cs.HypervisorPresent) {
  Aviso 'A virtualizacao parece DESLIGADA na BIOS. Se o Docker nao abrir, entre na BIOS'
  Aviso '(F2/DEL ao ligar o PC) e ative "Intel VT-x" ou "AMD SVM", salve e rode de novo.'
} else { Ok 'Virtualizacao ativa' }
$gpu = $false
if (Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue) { $global:LASTEXITCODE = 1; $null = & nvidia-smi.exe -L 2>$null; if ($LASTEXITCODE -eq 0) { $gpu = $true } }
if ($gpu) { Ok 'Placa de video NVIDIA encontrada: a IA vai usar a GPU (bem mais rapida)' } else { Info 'Sem placa NVIDIA: a IA vai rodar no processador (mais lenta, mas funciona)' }

# ---------- 2) WSL2 ----------
Titulo '[2/8] Ligando recursos do Windows (WSL2)'
$reiniciar = $false
foreach ($f in 'Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform') {
  $st = (Get-WindowsOptionalFeature -Online -FeatureName $f -ErrorAction SilentlyContinue).State
  if ("$st" -ne 'Enabled') {
    Info "Ativando $f ..."
    $r = Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart -ErrorAction SilentlyContinue
    if (-not $r) { $null = & dism.exe /online /enable-feature "/featurename:$f" /all /norestart }
    $reiniciar = $true
  }
}
if (-not $reiniciar) { Ok 'WSL2 ja estava ligado' }
$null = & wsl.exe --update 2>$null
$null = & wsl.exe --set-default-version 2 2>$null

# ---------- 3) Docker Desktop ----------
Titulo '[3/8] Docker Desktop'
$dockerExe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
$dockerBin = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin'
function DockerCli { $d = Join-Path $dockerBin 'docker.exe'; if (Test-Path $d) { return $d }; return 'docker.exe' }
function DockerOk { $global:LASTEXITCODE = 1; $null = & (DockerCli) info 2>$null; return ($LASTEXITCODE -eq 0) }
if (-not (Test-Path $dockerExe)) {
  Info 'Instalando o Docker Desktop (uns 600 MB, sem perguntas)...'
  $instalou = $false
  if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
    & winget.exe install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements --silent --override 'install --quiet --accept-license --backend=wsl-2'
    $instalou = Test-Path $dockerExe
  }
  if (-not $instalou) {
    Info 'Baixando o instalador direto do site do Docker...'
    $inst = Join-Path $env:TEMP 'DockerDesktopInstaller.exe'
    & curl.exe -L --retry 3 -o $inst 'https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe'
    if (-not (Test-Path $inst)) { Parar 'Nao consegui baixar o Docker. Confira a internet e rode de novo.' }
    Start-Process -FilePath $inst -ArgumentList 'install', '--quiet', '--accept-license', '--backend=wsl-2' -Wait
    $instalou = Test-Path $dockerExe
  }
  if (-not $instalou) { Parar 'A instalacao do Docker falhou. Rode de novo; se repetir, instale pelo site docker.com e rode este instalador.' }
  Ok 'Docker Desktop instalado'
  $reiniciar = $true
} else { Ok 'Docker Desktop ja instalado' }
$null = & net.exe localgroup docker-users "$Usuario" /add 2>$null

# ---------- reiniciar (continua sozinho depois) ----------
if ($reiniciar -and -not $Continuacao) {
  $bat = Join-Path $Pasta 'INSTALAR-ZAPFLOW.bat'
  New-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' -Force | Out-Null
  Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' -Name 'ZapFlowInstalar' -Value "cmd.exe /c `"`"$bat`" continuar`""
  Write-Host ''
  Write-Host '  ==========================================================' -ForegroundColor Yellow
  Write-Host '   O Windows precisa REINICIAR para ligar a virtualizacao.' -ForegroundColor Yellow
  Write-Host '   Depois de reiniciar e entrar no Windows, a instalacao' -ForegroundColor Yellow
  Write-Host '   CONTINUA SOZINHA (clique em SIM quando o Windows pedir).' -ForegroundColor Yellow
  Write-Host '  ==========================================================' -ForegroundColor Yellow
  $r = Read-Host '  Reiniciar agora? (S/N)'
  try { Stop-Transcript | Out-Null } catch {}
  if ($r -notmatch '^[nN]') { Restart-Computer -Force }
  exit 0
}

# ---------- 4) ligar o Docker ----------
Titulo '[4/8] Ligando o Docker'
if ($env:Path -notlike "*$dockerBin*") { $env:Path = "$dockerBin;$env:Path" }
# liga junto com o Windows
New-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Force | Out-Null
Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'Docker Desktop' -Value "`"$dockerExe`""
if (-not (DockerOk)) {
  Info 'Abrindo o Docker Desktop (a primeira vez demora alguns minutos)...'
  Start-Process explorer.exe -ArgumentList "`"$dockerExe`""   # abre como usuario normal
  $ok = $false
  for ($i = 1; $i -le 90; $i++) {
    Start-Sleep -Seconds 4
    if (DockerOk) { $ok = $true; break }
    if ($i % 10 -eq 0) { Info "ainda esperando o Docker... ($([int]($i * 4 / 60)) min)" }
  }
  if (-not $ok) { Parar 'O Docker nao ligou em 6 minutos. Abra o "Docker Desktop" pelo menu Iniciar, espere ficar verde ("Engine running") e rode este instalador de novo.' }
}
Ok 'Docker ligado'
$docker = DockerCli

# ---------- 5) senhas e configuracao ----------
Titulo '[5/8] Configurando'
function Aleatorio([int]$n) { $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
$envFile = Join-Path $Pasta '.env'
if (-not (Test-Path $envFile)) {
  if (-not (Test-Path (Join-Path $Pasta '.env.example'))) { Parar 'Falta o arquivo .env.example. Extraia o .zip INTEIRO numa pasta e rode de novo.' }
  $t = Get-Content (Join-Path $Pasta '.env.example') -Raw
  $t = $t -replace '(?m)^EVOLUTION_API_KEY=.*$', ('EVOLUTION_API_KEY=' + (Aleatorio 24))
  $t = $t -replace '(?m)^POSTGRES_PASSWORD=.*$', ('POSTGRES_PASSWORD=' + (Aleatorio 16))
  $t = $t -replace '(?m)^IG_API_KEY=.*$', ('IG_API_KEY=' + (Aleatorio 16))
  $t = $t -replace '(?m)^ADMIN_PASS=.*$', ('ADMIN_PASS=' + (Aleatorio 5))
  [IO.File]::WriteAllText($envFile, $t, (New-Object Text.UTF8Encoding $false))
  Ok 'Senhas criadas'
} else { Ok 'Configuracao existente mantida' }
$tokFile = Join-Path $Pasta 'crm_token.txt'
if (Test-Path $tokFile) {
  $tok = (Get-Content $tokFile -Raw).Trim()
  $t = Get-Content $envFile -Raw
  if ($t -match '(?m)^CRM_TOKEN=\s*$' -or $t -notmatch '(?m)^CRM_TOKEN=') {
    if ($t -match '(?m)^CRM_TOKEN=') { $t = $t -replace '(?m)^CRM_TOKEN=.*$', "CRM_TOKEN=$tok" } else { $t = $t.TrimEnd() + "`r`nCRM_TOKEN=$tok`r`n" }
    [IO.File]::WriteAllText($envFile, $t, (New-Object Text.UTF8Encoding $false))
    Ok 'Token do CRM configurado (a IA ja conecta nos imoveis)'
  }
}
function LerEnv($k, $padrao) { $m = Select-String -Path $envFile -Pattern "^$k=(.*)$" | Select-Object -First 1; if ($m) { $v = $m.Matches[0].Groups[1].Value.Trim(); if ($v) { return $v } }; return $padrao }
$porta = LerEnv 'APP_PORT' '3000'
# A placa existir no Windows nao garante que ela funcione DENTRO do Docker.
# Testa de verdade antes de escolher modelo e imagens, senao baixa varios GB a toa.
if ($gpu) {
  $imgTeste = (& $docker images -q redis:7-alpine) ; if (-not $imgTeste) { $imgTeste = 'alpine' } else { $imgTeste = 'redis:7-alpine' }
  & $docker run --rm --gpus all $imgTeste true *> $null
  if ($LASTEXITCODE -ne 0) { Aviso 'A GPU nao funciona dentro do Docker nesta maquina: seguindo em CPU (evita baixar imagens -gpu a toa).'; $gpu = $false }
  else { Ok 'GPU respondendo dentro do Docker' }
}
$modelo = LerEnv 'OLLAMA_MODEL' 'qwen2.5:7b'
if (-not $gpu -and $ram -lt 12 -and $modelo -eq 'qwen2.5:7b') {
  $modelo = 'qwen2.5:3b'
  (Get-Content $envFile -Raw) -replace '(?m)^OLLAMA_MODEL=.*$', 'OLLAMA_MODEL=qwen2.5:3b' | ForEach-Object { [IO.File]::WriteAllText($envFile, $_, (New-Object Text.UTF8Encoding $false)) }
  Aviso 'Pouca memoria e sem placa de video: usando o modelo menor (qwen2.5:3b).'
}

# ---------- 6) subir tudo ----------
Titulo '[6/8] Baixando e ligando o ZapFlow (primeira vez: 5 a 15 minutos)'
foreach ($c in 'zapflow', 'zapflow_ig', 'zapflow_msn', 'zapflow_ollama', 'zapflow_whisper', 'zapflow_tunnel', 'evolution_api', 'evolution_redis', 'evolution_postgres') { $null = & $docker rm -f $c 2>$null }
$arquivos = @('-f', 'docker-compose.yml')
if ($gpu) { $arquivos += @('-f', 'docker-compose.gpu.yml') }
& $docker compose @arquivos up -d --build
if ($LASTEXITCODE -ne 0 -and $gpu) {
  Aviso 'Nao deu para usar a GPU dentro do Docker. Tentando sem a GPU...'
  $gpu = $false; $arquivos = @('-f', 'docker-compose.yml')
  & $docker compose @arquivos up -d --build
}
if ($LASTEXITCODE -ne 0) { Parar 'Erro ao ligar o ZapFlow (veja as mensagens acima). Rode o instalador de novo; se repetir, mande o instalar.log.' }
# Messenger (canal nao oficial): opcional. Se falhar, o resto continua funcionando.
& $docker compose -f docker-compose.yml -f docker-compose.msn.yml up -d --build msn 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) { Ok 'Servico do Messenger no ar.' } else { Aviso 'O servico do Messenger nao subiu (opcional). O resto do ZapFlow continua funcionando.' }
if ($gpu) { Set-Content -Path (Join-Path $Pasta '.gpu') -Value '1' } else { Remove-Item -Path (Join-Path $Pasta '.gpu') -ErrorAction SilentlyContinue }
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://localhost:$porta/api/health"; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
  Start-Sleep -Seconds 3
}
if ($ok) { Ok "ZapFlow no ar em http://localhost:$porta" } else { Aviso 'O painel ainda esta iniciando; ele abre em instantes.' }

# ---------- 7) modelo da IA ----------
Titulo "[7/8] Baixando a IA ($modelo) - so na primeira vez, alguns GB"
$lista = & $docker exec zapflow_ollama ollama list 2>$null
if (-not ($lista -match [regex]::Escape($modelo))) {
  $global:LASTEXITCODE = 0
  & $docker exec zapflow_ollama ollama pull $modelo
  if ($LASTEXITCODE -ne 0) { Aviso 'Nao consegui baixar a IA agora. Da para baixar depois em Atendente IA > Configurar > Baixar modelo.' } else { Ok 'IA pronta' }
} else { Ok 'IA ja estava baixada' }

# ---------- 8) atalho e acesso ----------
Titulo '[8/8] Criando o atalho na Area de Trabalho'
$desk = [Environment]::GetFolderPath('Desktop')
try {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut((Join-Path $desk 'ZapFlow.lnk'))
  $lnk.TargetPath = Join-Path $Pasta 'abrir.bat'
  $lnk.WorkingDirectory = $Pasta
  $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,13"
  $lnk.WindowStyle = 7
  $lnk.Description = 'Abrir o ZapFlow'
  $lnk.Save()
  Ok 'Atalho "ZapFlow" criado na Area de Trabalho'
} catch { Aviso 'Nao consegui criar o atalho (use o abrir.bat desta pasta).' }
$usuarioPainel = LerEnv 'ADMIN_USER' 'admin'
$senhaPainel = LerEnv 'ADMIN_PASS' '(veja o arquivo .env)'
$acesso = "ZapFlow`r`n`r`nEndereco: http://localhost:$porta`r`nUsuario:  $usuarioPainel`r`nSenha:    $senhaPainel`r`n`r`nPara abrir: clique duas vezes no atalho ZapFlow da Area de Trabalho.`r`nTudo liga sozinho quando o computador e ligado.`r`nPasta do sistema: $Pasta`r`n"
[IO.File]::WriteAllText((Join-Path $desk 'ZapFlow - ACESSO.txt'), $acesso, (New-Object Text.UTF8Encoding $true))
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce' -Name 'ZapFlowInstalar' -ErrorAction SilentlyContinue

Write-Host ''
Write-Host '  ==========================================================' -ForegroundColor Green
Write-Host '     PRONTO! O ZapFlow esta instalado.' -ForegroundColor Green
Write-Host ''
Write-Host "     Endereco : http://localhost:$porta"
Write-Host "     Usuario  : $usuarioPainel"
Write-Host "     Senha    : $senhaPainel"
Write-Host ''
Write-Host '     O usuario e a senha tambem estao no arquivo'
Write-Host '     "ZapFlow - ACESSO.txt" na Area de Trabalho.'
Write-Host '     Para abrir depois: atalho "ZapFlow" na Area de Trabalho.'
Write-Host '  ==========================================================' -ForegroundColor Green
Start-Process "http://localhost:$porta"
try { Stop-Transcript | Out-Null } catch {}
Read-Host '  Aperte ENTER para fechar esta janela' | Out-Null
