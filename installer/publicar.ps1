# Publica uma versão do Sonora no GitHub. Os PCs com o app baixam e instalam sozinhos.
# Uso: 1) mude "version" no Cargo.toml e escreva installer\novidades.txt
#      2) powershell -ExecutionPolicy Bypass -File installer\publicar.ps1
param([switch]$SemBuild, [switch]$SoConferir)
$ErrorActionPreference = 'Stop'
$proj = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$canal = ([IO.File]::ReadAllText("$proj\installer\canal.txt")).Trim()
if ($canal -notmatch '^https://github\.com/([^/]+/[^/]+)/releases/latest/download/atualizacao\.json$') { throw 'installer\canal.txt ainda não aponta para um repositório.' }
$repo = $Matches[1]
$ver = [regex]::Match([IO.File]::ReadAllText("$proj\Cargo.toml"), '(?m)^version = "([\d.]+)"').Groups[1].Value

$env:Path += ";$env:ProgramFiles\GitHub CLI;$env:USERPROFILE\.cargo\bin"
if (git -C $proj status --porcelain) { throw 'Há mudanças sem commit. O código publicado precisa ser o mesmo do instalador.' }

if (-not $SemBuild) {
  Push-Location $proj
  $ErrorActionPreference = 'Continue'
  try {
    cargo test; if ($LASTEXITCODE) { throw 'Os testes falharam. Nada foi publicado.' }
    (Get-Item src\main.rs).LastWriteTime = Get-Date   # embute os arquivos de public\ de novo
    cargo build --release; if ($LASTEXITCODE) { throw 'O build falhou. Nada foi publicado.' }
  } finally { Pop-Location; $ErrorActionPreference = 'Stop' }
  & "$proj\installer\build.ps1"
}

# confere o que vai subir
$exe = "$proj\dist\SonoraSetup.exe"; $man = "$proj\dist\atualizacao.json"
$m = [IO.File]::ReadAllText($man) | ConvertFrom-Json
if ($m.version -ne $ver) { throw "O instalador é da versão $($m.version), mas o Cargo.toml diz $ver. Monte de novo." }
if ($m.sha256 -ne (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()) { throw 'O instalador não confere com o atualizacao.json. Monte de novo.' }
"pronto para publicar: Sonora $ver em $repo ($([math]::Round($m.size / 1MB)) MB)"
if ($SoConferir) { return }

$lista = gh release list --repo $repo --limit 100 --json tagName,isDraft
if ($LASTEXITCODE) { throw 'Não consegui falar com o GitHub.' }
$essa = @($lista | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.tagName -eq "v$ver" })
if ($essa | Where-Object { -not $_.isDraft }) { throw "A versão $ver já foi publicada. Aumente a versão no Cargo.toml." }
git -C $proj push origin HEAD:main
if ($LASTEXITCODE) { throw 'O código não subiu. Nada foi publicado.' }
# sobe como rascunho e só publica com os dois arquivos lá: ninguém vê uma versão pela metade
$sobre = '--repo', $repo, '--title', "Sonora $ver", '--notes-file', "$proj\installer\novidades.txt", '--target', (git -C $proj rev-parse HEAD)
if ($essa.Count) { gh release edit "v$ver" @sobre } else { gh release create "v$ver" @sobre --draft }
if ($LASTEXITCODE) { throw 'O GitHub não aceitou o rascunho.' }
# o instalador é grande: se a internet falhar no meio, tenta de novo
foreach ($f in $exe, $man) {
  foreach ($vez in 1..3) {
    gh release upload "v$ver" $f --repo $repo --clobber
    if (-not $LASTEXITCODE) { break }
    "$(Split-Path -Leaf $f): a tentativa $vez não subiu"
    Start-Sleep 5
  }
}
$la = (gh release view "v$ver" --repo $repo --json assets | ConvertFrom-Json).assets
foreach ($f in $exe, $man) {
  $n = Split-Path -Leaf $f
  if (($la | Where-Object { $_.name -eq $n }).size -ne (Get-Item $f).Length) { throw "$n não chegou inteiro no GitHub. O rascunho ficou lá: rode de novo com -SemBuild que ele continua." }
}
gh release edit "v$ver" --repo $repo --draft=false --latest
if ($LASTEXITCODE) { throw 'Os arquivos subiram, mas a versão ficou como rascunho.' }
"publicado: https://github.com/$repo/releases/tag/v$ver"
