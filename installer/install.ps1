# Instalador do Sonora (Team77 Devs · OverTakers · Cruzx7)
# Janela simples: escolhe a pasta, instala, cria atalhos e abre o app.
# Parâmetros -Silent/-Dir/-NoLaunch/-NoShortcuts/-NoRegister servem para testes e para a atualização automática.
param(
  [switch]$Silent,
  [string]$Dir = '',
  [switch]$NoLaunch,
  [switch]$NoShortcuts,
  [switch]$NoRegister,
  [switch]$Aviso   # atualização automática: mostra só uma janelinha de progresso
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.Windows.Forms.Application]::EnableVisualStyles()

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$zip = Join-Path $here 'Sonora.zip'
$version = '@VERSAO@'
$defaultDir = Join-Path $env:LOCALAPPDATA 'Programs\Sonora'
$regKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Sonora'

# Já existe um Sonora instalado? Então este instalador ATUALIZA: usa a mesma pasta e mantém
# contas, playlists e configurações (ficam em %APPDATA%\Sonora, fora da pasta do programa).
$oldVer = ''; $oldDir = ''
try {
  $reg = Get-ItemProperty $regKey -ErrorAction Stop
  $oldVer = [string]$reg.DisplayVersion; $oldDir = [string]$reg.InstallLocation
} catch {}
if (-not $oldDir -and (Test-Path (Join-Path $defaultDir 'Sonora.exe'))) { $oldDir = $defaultDir }
$isUpdate = [bool]($oldDir -and (Test-Path (Join-Path $oldDir 'Sonora.exe')))
if (-not $Dir) { $Dir = if ($isUpdate) { $oldDir } else { $defaultDir } }
function Test-Newer($a, $b) {   # $a é mais nova que $b?
  try { return ([version](($a -split '-')[0])) -gt ([version](($b -split '-')[0])) } catch { return $true }
}

# Só um instalador por vez: dois juntos trocavam a mesma pasta e o app ficava fechado no fim
$script:lock = New-Object System.Threading.Mutex($false, 'Local\SonoraInstalador')
function Enter-Install { try { return $script:lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { return $true } }

function Stop-Sonora {
  Get-Process -Name Sonora -ErrorAction SilentlyContinue | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction Stop } catch {} }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*\Sonora\*helper.mjs*' -or $_.CommandLine -like '*\Sonora\*start.js*' -or $_.CommandLine -like '*\Sonora\*server\index.js*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  Get-Process -Name yt-dlp -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*\Sonora\*' } | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction Stop } catch {} }
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*Sonora\janela*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  Start-Sleep -Milliseconds 800
}

function New-Shortcut($path, $target, $arguments, $workdir, $icon, $desc) {
  $sh = New-Object -ComObject WScript.Shell
  $s = $sh.CreateShortcut($path)
  $s.TargetPath = $target; $s.Arguments = $arguments; $s.WorkingDirectory = $workdir
  $s.IconLocation = $icon; $s.Description = $desc; $s.WindowStyle = 7
  $s.Save()
}

function Install-Sonora($target, $desktop, $startMenu, [scriptblock]$progress) {
  if (-not (Test-Path $zip)) { throw 'O pacote do Sonora não foi encontrado dentro do instalador.' }
  & $progress 2 'Fechando o Sonora, se estiver aberto…'
  Stop-Sonora
  $target = [System.IO.Path]::GetFullPath($target).TrimEnd('\')
  if ((Test-Path $target) -and -not (Test-Path (Join-Path $target 'Sonora.exe')) -and (Get-ChildItem $target -Force | Select-Object -First 1)) { throw 'Essa pasta já tem outros arquivos. Escolha uma pasta vazia.' }
  # copia tudo para uma pasta ao lado e só troca no fim: se algo falhar no meio, a versão antiga continua inteira
  $final = $target; $target = "$final.novo"; $old = "$final.antigo"
  foreach ($d in $target, $old) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } }
  New-Item -ItemType Directory -Force $target | Out-Null

  $archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $entries = @($archive.Entries)
    $total = $entries.Count
    $root = [System.IO.Path]::GetFullPath($target).TrimEnd('\') + '\'
    for ($i = 0; $i -lt $total; $i++) {
      $e = $entries[$i]
      $dest = [System.IO.Path]::GetFullPath((Join-Path $target $e.FullName))
      if (-not $dest.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { continue } # nunca grava fora da pasta
      if ($e.FullName.EndsWith('/') -or $e.Name -eq '') { New-Item -ItemType Directory -Force $dest | Out-Null; continue }
      New-Item -ItemType Directory -Force ([System.IO.Path]::GetDirectoryName($dest)) | Out-Null
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $dest, $true)
      if ($i % 60 -eq 0) { & $progress (6 + [int](84 * $i / $total)) "Copiando arquivos… ($i de $total)" }
    }
  } finally { $archive.Dispose() }

  & $progress 90 'Trocando a versão…'
  if (Get-Process -Name Sonora -ErrorAction SilentlyContinue) { $script:reopen = $true }  # a pessoa abriu o app no meio: volta no fim
  Stop-Sonora
  for ($t = 1; ; $t++) {
    try { if (Test-Path $final) { Move-Item $final $old -ErrorAction Stop }; break }
    catch { if ($t -ge 10) { Remove-Item $target -Recurse -Force -ErrorAction SilentlyContinue; throw 'Não consegui trocar os arquivos. Feche o Sonora e tente de novo.' }; Start-Sleep -Milliseconds 700 }
  }
  try { Move-Item $target $final -ErrorAction Stop } catch { if (Test-Path $old) { Move-Item $old $final }; throw }
  if (Test-Path $old) { Remove-Item $old -Recurse -Force -ErrorAction SilentlyContinue }
  $target = $final

  & $progress 92 'Criando atalhos…'
  $exe = Join-Path $target 'Sonora.exe'
  $icon = "$exe,0"
  if ($desktop) { New-Shortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sonora.lnk') $exe '' $target $icon 'Sonora - player de YouTube Music' }
  if ($startMenu) {
    $sm = Join-Path ([Environment]::GetFolderPath('Programs')) 'Sonora'
    New-Item -ItemType Directory -Force $sm | Out-Null
    New-Shortcut (Join-Path $sm 'Sonora.lnk') $exe '' $target $icon 'Sonora - player de YouTube Music'
  }

  if (-not $NoRegister) {
    & $progress 96 'Registrando no Windows…'
    New-Item -Path $regKey -Force | Out-Null
    $size = [int]((Get-ChildItem $target -Recurse -File | Measure-Object Length -Sum).Sum / 1KB)
    $props = @{
      DisplayName = 'Sonora'; DisplayVersion = $version; Publisher = 'Team77 Devs'; InstallLocation = $target
      DisplayIcon = $icon; EstimatedSize = $size; NoModify = 1; NoRepair = 1
      UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $target 'uninstall.ps1')`""
    }
    foreach ($k in $props.Keys) { Set-ItemProperty -Path $regKey -Name $k -Value $props[$k] }
    if ('@SITE@') { Set-ItemProperty -Path $regKey -Name URLInfoAbout -Value '@SITE@' }
  }
  & $progress 100 'Pronto!'
}

# ---------------- modo sem janela (testes) ----------------
if ($Silent) {
  if (-not (Enter-Install)) { return }
  $script:reopen = $false
  $say = { param($p, $m) Write-Host ("[{0,3}%] {1}" -f $p, $m) }
  if ($Aviso) {
    $w = New-Object System.Windows.Forms.Form
    $w.Text = 'Sonora'; $w.ClientSize = New-Object System.Drawing.Size(360, 92); $w.StartPosition = 'CenterScreen'; $w.FormBorderStyle = 'FixedDialog'; $w.ControlBox = $false
    $w.BackColor = [System.Drawing.Color]::FromArgb(18, 18, 22); $w.ForeColor = [System.Drawing.Color]::White; $w.Font = New-Object System.Drawing.Font('Segoe UI', 10)
    $wl = New-Object System.Windows.Forms.Label; $wl.Text = "Atualizando para a versão $version…"; $wl.SetBounds(20, 18, 320, 24); $w.Controls.Add($wl)
    $wb = New-Object System.Windows.Forms.ProgressBar; $wb.SetBounds(20, 54, 320, 10); $wb.Style = 'Continuous'; $w.Controls.Add($wb)
    $w.Show(); $w.Refresh()
    $say = { param($p, $m) $wb.Value = [Math]::Min(100, $p); [System.Windows.Forms.Application]::DoEvents() }
  }
  # dando certo ou não, o Sonora abre de novo: na falha, é a versão antiga
  try { Install-Sonora $Dir (-not $NoShortcuts) (-not $NoShortcuts) $say }
  finally {
    if ($Aviso) { $w.Close() }
    if ((-not $NoLaunch -or $script:reopen) -and (Test-Path (Join-Path $Dir 'Sonora.exe'))) { Start-Process (Join-Path $Dir 'Sonora.exe') -WorkingDirectory $Dir }
  }
  return
}

# ---------------- janela ----------------
$bg = [System.Drawing.Color]::FromArgb(18, 18, 22)
$fg = [System.Drawing.Color]::FromArgb(245, 245, 247)
$muted = [System.Drawing.Color]::FromArgb(160, 160, 172)
$accent = [System.Drawing.Color]::FromArgb(250, 45, 72)

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Instalador do Sonora'
$form.ClientSize = New-Object System.Drawing.Size(640, 430)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = $bg
$form.ForeColor = $fg
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$png = Join-Path $here 'sonora.png'
if (Test-Path $png) { $bmpIcon = New-Object System.Drawing.Bitmap($png); $form.Icon = [System.Drawing.Icon]::FromHandle($bmpIcon.GetHicon()) }

function Lbl($text, $x, $y, $w, $h, $size = 10, $bold = $false, $color = $fg) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $text; $l.Location = New-Object System.Drawing.Point($x, $y); $l.Size = New-Object System.Drawing.Size($w, $h)
  $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
  $l.Font = New-Object System.Drawing.Font('Segoe UI', $size, $style); $l.ForeColor = $color; $l.BackColor = [System.Drawing.Color]::Transparent
  $form.Controls.Add($l); return $l
}
function Btn($text, $x, $y, $w, $primary = $false) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $text; $b.Location = New-Object System.Drawing.Point($x, $y); $b.Size = New-Object System.Drawing.Size($w, 38)
  $b.FlatStyle = 'Flat'; $b.FlatAppearance.BorderSize = 0; $b.Cursor = 'Hand'
  $b.BackColor = if ($primary) { $accent } else { [System.Drawing.Color]::FromArgb(48, 48, 56) }
  $b.ForeColor = [System.Drawing.Color]::White; $b.Font = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Bold)
  $form.Controls.Add($b); return $b
}

# faixa lateral com a marca
$side = New-Object System.Windows.Forms.Panel
$side.Location = New-Object System.Drawing.Point(0, 0); $side.Size = New-Object System.Drawing.Size(190, 430)
$side.BackColor = [System.Drawing.Color]::FromArgb(28, 20, 40)
$form.Controls.Add($side)
$side.Add_Paint({
  param($s, $e)
  $r = New-Object System.Drawing.Rectangle(0, 0, $s.Width, $s.Height)
  $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush($r, [System.Drawing.Color]::FromArgb(255, 96, 121), [System.Drawing.Color]::FromArgb(120, 20, 60), 70)
  $e.Graphics.FillRectangle($br, $r)
})
if (Test-Path $png) {
  $pb = New-Object System.Windows.Forms.PictureBox
  $pb.Image = [System.Drawing.Image]::FromFile($png); $pb.SizeMode = 'Zoom'
  $pb.Location = New-Object System.Drawing.Point(47, 40); $pb.Size = New-Object System.Drawing.Size(96, 96); $pb.BackColor = [System.Drawing.Color]::Transparent
  $side.Controls.Add($pb)
}
$t = New-Object System.Windows.Forms.Label; $t.Text = 'Sonora'; $t.Font = New-Object System.Drawing.Font('Segoe UI', 20, [System.Drawing.FontStyle]::Bold); $t.ForeColor = [System.Drawing.Color]::White
$t.BackColor = [System.Drawing.Color]::Transparent; $t.Location = New-Object System.Drawing.Point(0, 146); $t.Size = New-Object System.Drawing.Size(190, 40); $t.TextAlign = 'MiddleCenter'; $side.Controls.Add($t)
$c = New-Object System.Windows.Forms.Label
$c.Text = "BETA FECHADA`r`nLiberada pelo Team OverTakers`r`ncom apoio do Team77 Devs`r`ne do Cruzx7"; $c.Font = New-Object System.Drawing.Font('Segoe UI', 9); $c.ForeColor = [System.Drawing.Color]::FromArgb(230, 230, 240)
$c.BackColor = [System.Drawing.Color]::Transparent; $c.Location = New-Object System.Drawing.Point(0, 320); $c.Size = New-Object System.Drawing.Size(190, 90); $c.TextAlign = 'MiddleCenter'; $side.Controls.Add($c)
$logo = Join-Path $here 'team77.png'
if (Test-Path $logo) {
  $lp = New-Object System.Windows.Forms.PictureBox; $lp.Image = [System.Drawing.Image]::FromFile($logo); $lp.SizeMode = 'Zoom'
  $lp.Location = New-Object System.Drawing.Point(70, 250); $lp.Size = New-Object System.Drawing.Size(50, 50); $lp.BackColor = [System.Drawing.Color]::White
  $side.Controls.Add($lp)
}

$title = Lbl 'Instalar o Sonora (beta)' 215 28 400 40 20 $true
$sub = Lbl 'Beta fechada para testes, liberada pelo Team OverTakers com apoio do Team77 Devs e do Cruzx7.' 215 72 400 44 10 $false $muted
if ($isUpdate) {
  $title.Text = 'Atualizar o Sonora'
  $oldTxt = if ($oldVer) { $oldVer } else { 'anterior' }
  if (Test-Newer $version $oldVer) { $sub.Text = "Versão instalada: $oldTxt  →  nova versão: $version`r`nSuas contas, playlists e configurações são mantidas." }
  else { $sub.Text = "Você já tem a versão $oldTxt. Este instalador tem a $version e vai reinstalar o programa.`r`nSuas contas, playlists e configurações são mantidas." }
}

$lDir = Lbl 'Pasta de instalação' 215 132 400 22 10 $true
$txt = New-Object System.Windows.Forms.TextBox
$txt.Location = New-Object System.Drawing.Point(215, 158); $txt.Size = New-Object System.Drawing.Size(320, 28); $txt.Text = $Dir
$txt.BackColor = [System.Drawing.Color]::FromArgb(36, 36, 42); $txt.ForeColor = $fg; $txt.BorderStyle = 'FixedSingle'
$form.Controls.Add($txt)
$browse = Btn '...' 545 154 70
$browse.Add_Click({ $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Escolha onde instalar o Sonora'; if ($d.ShowDialog() -eq 'OK') { $txt.Text = Join-Path $d.SelectedPath 'Sonora' } })

function Chk($text, $y, $on = $true) {
  $k = New-Object System.Windows.Forms.CheckBox
  $k.Text = $text; $k.Location = New-Object System.Drawing.Point(215, $y); $k.Size = New-Object System.Drawing.Size(400, 26); $k.Checked = $on
  $k.ForeColor = $fg; $k.BackColor = [System.Drawing.Color]::Transparent; $form.Controls.Add($k); return $k
}
$cDesk = Chk 'Criar atalho na Área de trabalho' 204
$cMenu = Chk 'Criar atalho no Menu Iniciar' 232
$cRun = Chk 'Abrir o Sonora quando terminar' 260

$note = Lbl 'O Sonora é um cliente não oficial do YouTube Music. Seus dados (conta local, playlists, favoritas) ficam só neste PC.' 215 296 400 40 9 $false $muted

$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Location = New-Object System.Drawing.Point(215, 352); $bar.Size = New-Object System.Drawing.Size(400, 8); $bar.Style = 'Continuous'; $bar.Visible = $false
$form.Controls.Add($bar)
$status = Lbl '' 215 330 400 20 9 $false $muted

$bInstall = Btn $(if ($isUpdate) { 'Atualizar' } else { 'Instalar' }) 440 378 175 $true
if ($isUpdate) { $form.Text = 'Atualizador do Sonora' }
$bCancel = Btn 'Cancelar' 215 378 110
$bCancel.Add_Click({ $form.Close() })

$bInstall.Add_Click({
  if ($bInstall.Text -eq 'Fechar') { $form.Close(); return }
  $target = $txt.Text.Trim()
  if (-not $target) { return }
  if (-not (Enter-Install)) { [void][System.Windows.Forms.MessageBox]::Show('O Sonora já está sendo atualizado. Espere terminar.', 'Instalador do Sonora'); return }
  foreach ($c in @($txt, $browse, $cDesk, $cMenu, $cRun, $bInstall, $bCancel)) { $c.Enabled = $false }
  $note.Visible = $false; $bar.Visible = $true; $status.Top = 330
  try {
    Install-Sonora $target $cDesk.Checked $cMenu.Checked { param($p, $m) $bar.Value = [Math]::Min(100, $p); $status.Text = $m; [System.Windows.Forms.Application]::DoEvents() }
    $title.Text = 'Tudo pronto!'
    $sub.Text = if ($isUpdate) { "O Sonora foi atualizado para a versão $version. Seus dados foram mantidos." } else { 'O Sonora foi instalado. Você pode abri-lo pelo atalho ou pelo Menu Iniciar. Na primeira vez, ele ajuda você a criar sua conta local.' }
    $status.Text = ''
    $bInstall.Enabled = $true; $bInstall.Text = 'Fechar'
    $bCancel.Visible = $false
    $script:launch = $cRun.Checked; $script:installedDir = $target
    $bar.Visible = $false
  } catch {
    [System.Windows.Forms.MessageBox]::Show("Não deu certo:`n`n$($_.Exception.Message)", 'Instalador do Sonora', 'OK', 'Error') | Out-Null
    foreach ($c in @($txt, $browse, $cDesk, $cMenu, $cRun, $bInstall, $bCancel)) { $c.Enabled = $true }
    $bar.Visible = $false; $note.Visible = $true; $status.Text = ''
  }
})

$script:launch = $false; $script:installedDir = ''
[void]$form.ShowDialog()
if ($script:launch -and $script:installedDir) { Start-Process (Join-Path $script:installedDir 'Sonora.exe') -WorkingDirectory $script:installedDir }
