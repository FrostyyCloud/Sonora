# Desinstalador do Sonora
param([switch]$Silent, [switch]$KeepData, [switch]$NoRegister)
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName System.Windows.Forms
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$regKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Sonora'
$data = Join-Path $env:APPDATA 'Sonora'

if (-not $Silent) {
  $r = [System.Windows.Forms.MessageBox]::Show("Remover o Sonora deste computador?`n`nSuas músicas baixadas (pasta Músicas\Sonora) não serão apagadas.", 'Desinstalar o Sonora', 'YesNo', 'Question')
  if ($r -ne 'Yes') { return }
  $r2 = [System.Windows.Forms.MessageBox]::Show("Apagar também os seus dados do Sonora?`n`nIsso inclui a conta local, playlists, favoritas, histórico e letras salvas.`n`nSim = apagar tudo`nNão = manter (se instalar de novo, tudo volta)", 'Desinstalar o Sonora', 'YesNo', 'Warning')
  $KeepData = ($r2 -ne 'Yes')
}

# fecha o app
Get-Process -Name Sonora -ErrorAction SilentlyContinue | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch {} }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*\Sonora\*helper.mjs*' -or $_.CommandLine -like '*\Sonora\*start.js*' -or $_.CommandLine -like '*\Sonora\*server\index.js*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Get-Process -Name yt-dlp -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*\Sonora\*' } | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction Stop } catch {} }
Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*Sonora\janela*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Start-Sleep -Milliseconds 800

# atalhos e registro
Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sonora.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('Programs')) 'Sonora') -Recurse -Force -ErrorAction SilentlyContinue
if (-not $NoRegister) { Remove-Item $regKey -Recurse -Force -ErrorAction SilentlyContinue }
if (-not $KeepData) { Remove-Item $data -Recurse -Force -ErrorAction SilentlyContinue }

# esta pasta é a de onde este script roda: apaga logo depois que ele terminar
$cmd = "ping -n 3 127.0.0.1 >nul & rmdir /s /q `"$dir`""
Start-Process cmd.exe -ArgumentList '/c', $cmd -WindowStyle Hidden
if (-not $Silent) { [System.Windows.Forms.MessageBox]::Show('O Sonora foi removido.', 'Desinstalar o Sonora', 'OK', 'Information') | Out-Null }
