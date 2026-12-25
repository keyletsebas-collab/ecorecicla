param(
  [ValidateSet("all", "central", "ops")]
  [string]$Target = "all"
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "[BUILD] COMPILADOR LINUX POP!_OS (.deb amd64) DESDE WINDOWS" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not (Test-Path "node_modules\@electron\packager") -or -not (Test-Path "node_modules\electron")) {
  Write-Host "Instalando dependencias Electron..." -ForegroundColor Yellow
  npm install --no-audit --no-fund --omit=optional
  if ($LASTEXITCODE -ne 0) { throw "npm install fallo" }
}

node scripts\build-linux-deb.js $Target
if ($LASTEXITCODE -ne 0) { throw "build-linux-deb.js fallo" }
