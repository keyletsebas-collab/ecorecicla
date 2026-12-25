param(
  [ValidateSet("all", "central", "ops")]
  [string]$Target = "all",
  [switch]$CopyToDesktop
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
Set-Location $root

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "[BUILD] COMPILADOR WINDOWS (.NET 10 MAUI + INNO SETUP 6)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Sincronizar recursos web (Central + Ops preservando hybridwebview.js)
Write-Host "`n[1/4] Sincronizando recursos web..." -ForegroundColor Yellow
node build.js
if ($LASTEXITCODE -ne 0) { throw "node build.js fallo" }

$opsDst = "v.js\apps\ReciminsaOps\wwwroot"
foreach ($f in @('index.html','service-worker.js','manifest.json','favicon.png','icon-192.png','icon-512.png','logo-white-lines.png','logo-no-white-lines.png')) {
  $src = Join-Path "v.js" $f
  if (Test-Path $src) { Copy-Item $src (Join-Path $opsDst $f) -Force }
}
foreach ($d in @('js','css','soporte-it')) {
  $srcDir = Join-Path "v.js" $d
  if (Test-Path $srcDir) {
    Get-ChildItem -Recurse -File $srcDir | ForEach-Object {
      $rel = $_.FullName.Substring((Resolve-Path "v.js").Path.Length + 1)
      $dst = Join-Path $opsDst $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
      Copy-Item $_.FullName $dst -Force
    }
  }
}

# 2. Localizar Inno Setup 6 (ISCC.exe)
Write-Host "`n[2/4] Buscando compilador Inno Setup (ISCC.exe)..." -ForegroundColor Yellow
$isccPath = $null
if (Get-Command iscc -ErrorAction SilentlyContinue) {
  $isccPath = (Get-Command iscc).Source
} else {
  $candidates = @(
    "${env:LOCALAPPDATA}\Programs\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles}\Inno Setup 6\ISCC.exe",
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe"
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { $isccPath = $c; break }
  }
}
if (-not $isccPath) {
  throw "No se encontro Inno Setup 6 (ISCC.exe). Instalalo con: winget install --id JRSoftware.InnoSetup -e"
}
Write-Host "[OK] ISCC encontrado: $isccPath" -ForegroundColor Green

New-Item -ItemType Directory -Force -Path (Join-Path $root "dist-windows") | Out-Null

$targetFx = "net10.0-windows10.0.19041.0"
$apps = @()
if ($Target -eq "all" -or $Target -eq "central") {
  $apps += @{
    Name = "Reciminsa Central"
    Csproj = "ReciminsaApp\ReciminsaApp.csproj"
    Iss = "InnoSetupScript_MAUI.iss"
    SetupOut = "dist-windows\Reciminsa-Central-v1.18.0-Setup.exe"
    DesktopName = "Instalar_Reciminsa_Central_Windows.exe"
  }
}
if ($Target -eq "all" -or $Target -eq "ops") {
  $apps += @{
    Name = "Reciminsa Ops"
    Csproj = "v.js\apps\ReciminsaOps\ReciminsaOps.csproj"
    Iss = "InnoSetupScript_Ops.iss"
    SetupOut = "dist-windows\Reciminsa-Ops-v1.18.0-Setup.exe"
    DesktopName = "Instalar_Reciminsa_Ops_Windows.exe"
  }
}

# 3. Publicar Win32 desempaquetado (self-contained win-x64) y compilar instalador Inno Setup
Write-Host "`n[3/4] Publicando binarios Windows (.NET MAUI) y generando instaladores..." -ForegroundColor Yellow
foreach ($app in $apps) {
  Write-Host "`n>>> Publicando $($app.Name) ($targetFx / win-x64)..." -ForegroundColor Cyan
  dotnet publish $app.Csproj -f $targetFx -c Release -p:TargetFrameworks=$targetFx -r win-x64 --self-contained true -p:WindowsPackageType=None -p:WindowsAppSDKSelfContained=true -p:PublishSingleFile=false
  if ($LASTEXITCODE -ne 0) { throw "Error en dotnet publish de $($app.Name)" }

  Write-Host ">>> Compilando instalador Inno Setup: $($app.Iss)..." -ForegroundColor Cyan
  & $isccPath (Join-Path $root $app.Iss)
  if ($LASTEXITCODE -ne 0) { throw "Error en ISCC para $($app.Name)" }

  if (-not (Test-Path $app.SetupOut)) {
    throw "No se encontro el instalador esperado: $($app.SetupOut)"
  }
}

# 4. Resumen y copia opcional al Escritorio
Write-Host "`n[4/4] Resumen de instaladores Windows generados:" -ForegroundColor Green
foreach ($app in $apps) {
  $item = Get-Item $app.SetupOut
  Write-Host ("{0,-20} | {1,7:N2} MB | {2} | {3}" -f $app.Name, ($item.Length / 1MB), $item.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss"), $item.FullName)
  if ($CopyToDesktop) {
    $desk = Join-Path $env:USERPROFILE "Desktop\instaladores rcapp"
    New-Item -ItemType Directory -Force -Path $desk | Out-Null
    Copy-Item $item.FullName (Join-Path $desk $app.DesktopName) -Force
  }
}
