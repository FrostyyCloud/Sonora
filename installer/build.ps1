# Monta o instalador do Sonora em Rust (SonoraSetup.exe) com o IExpress do Windows.
# Pasta do app: Sonora.exe (Rust + Tauri) + ffmpeg.exe + node\node.exe + helper\ (youtubei.js) + yt-dlp\ (busca o som pela conta).
# Uso:  powershell -ExecutionPolicy Bypass -File installer\build.ps1   (depois de: cargo build --release)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$proj = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # sonora-rs\
$ver = [regex]::Match([IO.File]::ReadAllText((Join-Path $proj 'Cargo.toml')), '(?m)^version = "([\d.]+)"').Groups[1].Value
$site = ([IO.File]::ReadAllText((Join-Path $proj 'installer\canal.txt'))).Trim() -replace '/releases/.*$', ''
$novidades = [IO.File]::ReadAllText((Join-Path $proj 'installer\novidades.txt'), [Text.Encoding]::UTF8).Trim()
$ico = Join-Path $proj 'icons\icon.ico'
$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $proj 'target' }
$exeRel = Join-Path $targetDir 'release\sonora.exe'
if (-not (Test-Path $exeRel)) { throw "Falta $exeRel (rode: cargo build --release)." }

$work = Join-Path $env:TEMP 'sonora-rs-build'
$stage = Join-Path $work 'app'
$setup = Join-Path $work 'setup'
$out = Join-Path $proj 'dist'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force $stage, $setup, $out | Out-Null

# ---------- app ----------
Copy-Item $exeRel (Join-Path $stage 'Sonora.exe')
Copy-Item (Join-Path $proj 'ffmpeg.exe') $stage
New-Item -ItemType Directory -Force (Join-Path $stage 'node') | Out-Null
$node = (Get-Command node).Source
Copy-Item $node (Join-Path $stage 'node\node.exe')
$helper = Join-Path $stage 'helper'
New-Item -ItemType Directory -Force $helper | Out-Null
foreach ($f in 'helper.mjs', 'yt.js', 'nodefetch.js', 'login.js', 'config.js', 'logger.js', 'package.json') { Copy-Item (Join-Path $proj "helper\$f") $helper }
Copy-Item (Join-Path $proj 'helper\node_modules') (Join-Path $helper 'node_modules') -Recurse
Copy-Item (Join-Path $proj 'installer\uninstall.ps1') $stage
# yt-dlp oficial, sem mudança nenhuma: yt-dlp_win.zip do GitHub deles, conferido pelo SHA2-256SUMS e aberto em yt-dlp\ com a versão em versao.txt
$yt = Join-Path $proj 'yt-dlp'
$ytVer = if (Test-Path (Join-Path $yt 'versao.txt')) { ([IO.File]::ReadAllText((Join-Path $yt 'versao.txt'))).Trim() } else { '' }
if (-not $ytVer -or -not (Test-Path (Join-Path $yt 'yt-dlp.exe'))) { throw 'Falta a pasta yt-dlp\ com yt-dlp.exe e versao.txt.' }
Copy-Item $yt (Join-Path $stage 'yt-dlp') -Recurse
$lic = "yt-dlp $ytVer`r`nPrograma livre, feito pela equipe do yt-dlp. O Sonora leva o pacote oficial do Windows, sem mudar nada.`r`nLicença deste pacote: GPL versão 3 ou posterior (texto em LICENSE.txt, na pasta do Sonora).`r`nPeças de outros autores: _internal\THIRD_PARTY_LICENSES.txt`r`nCódigo-fonte: https://github.com/yt-dlp/yt-dlp/tree/$ytVer`r`n"
[IO.File]::WriteAllText((Join-Path $stage 'yt-dlp\LICENCA.txt'), $lic, (New-Object System.Text.UTF8Encoding $true))
Copy-Item (Join-Path $proj 'LICENSE') (Join-Path $stage 'LICENSE.txt')
Copy-Item $ico (Join-Path $stage 'sonora.ico')
"app montado: $([math]::Round((Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)) MB"

# ---------- zip ----------
$zip = Join-Path $setup 'Sonora.zip'
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
"zip: $([math]::Round((Get-Item $zip).Length / 1MB)) MB"

# ---------- IExpress ----------
$utf8bom = New-Object System.Text.UTF8Encoding $true
[IO.File]::WriteAllText((Join-Path $setup 'install.ps1'), [IO.File]::ReadAllText((Join-Path $proj 'installer\install.ps1'), [Text.Encoding]::UTF8).Replace('@VERSAO@', $ver).Replace('@SITE@', $site), $utf8bom)
Copy-Item $ico (Join-Path $setup 'sonora.ico')
Copy-Item (Join-Path $proj 'icons\icon.png') (Join-Path $setup 'sonora.png')
Copy-Item (Join-Path $proj 'public\credits\team77.png') $setup
$run = @'
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\install.ps1""", 0, True
'@
[IO.File]::WriteAllText((Join-Path $setup 'run.vbs'), $run, [Text.Encoding]::ASCII)

$exe = Join-Path $out 'SonoraSetup.exe'
if (Test-Path $exe) { Remove-Item $exe -Force }
$sed = @"
[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=0
HideExtractAnimation=1
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=%InstallPrompt%
DisplayLicense=%DisplayLicense%
FinishMessage=%FinishMessage%
TargetName=%TargetName%
FriendlyName=%FriendlyName%
AppLaunched=%AppLaunched%
PostInstallCmd=%PostInstallCmd%
AdminQuietInstCmd=%AdminQuietInstCmd%
UserQuietInstCmd=%UserQuietInstCmd%
SourceFiles=SourceFiles
[Strings]
InstallPrompt=
DisplayLicense=
FinishMessage=
TargetName=$exe
FriendlyName=Instalador do Sonora
AppLaunched=wscript.exe run.vbs
PostInstallCmd=<None>
AdminQuietInstCmd=
UserQuietInstCmd=
FILE0="Sonora.zip"
FILE1="install.ps1"
FILE2="sonora.ico"
FILE3="team77.png"
FILE4="run.vbs"
FILE5="sonora.png"
[SourceFiles]
SourceFiles0=$setup\
[SourceFiles0]
%FILE0%=
%FILE1%=
%FILE2%=
%FILE3%=
%FILE4%=
%FILE5%=
"@
$sedPath = Join-Path $work 'sonora.sed'
[IO.File]::WriteAllText($sedPath, $sed, [Text.Encoding]::Default)
$p = Start-Process "$env:WINDIR\System32\iexpress.exe" -ArgumentList '/N', '/Q', $sedPath -Wait -PassThru
if (-not (Test-Path $exe)) { throw "O IExpress não gerou o instalador (código $($p.ExitCode))." }
"instalador: $exe  ($([math]::Round((Get-Item $exe).Length / 1MB)) MB)"

# manifesto da atualização automática
$manifest = [ordered]@{ version = $ver; file = 'SonoraSetup.exe'; size = (Get-Item $exe).Length; sha256 = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower(); date = (Get-Date -Format 'yyyy-MM-dd'); notes = $novidades }
[IO.File]::WriteAllText((Join-Path $out 'atualizacao.json'), ($manifest | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
"manifesto: $(Join-Path $out 'atualizacao.json')"
