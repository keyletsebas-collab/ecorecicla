param(
  [switch]$BumpVersion,
  [string]$DisplayVersion = ""
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
Set-Location $root

$projects = @(
  @{ Name = "Reciminsa Central"; Csproj = "ReciminsaApp\ReciminsaApp.csproj"; Out = "dist-android\central"; Apk = "com.companyname.reciminsaapp-Signed.apk" },
  @{ Name = "Reciminsa Ops";     Csproj = "v.js\apps\ReciminsaOps\ReciminsaOps.csproj"; Out = "dist-android\ops"; Apk = "com.reciminsa.ops-Signed.apk" },
  @{ Name = "Reciminsa Field";   Csproj = "v.js\apps\ReciminsaField\ReciminsaField.csproj"; Out = "dist-android\field"; Apk = "com.reciminsa.field-Signed.apk" }
)

if ($BumpVersion -or $DisplayVersion) {
  foreach ($p in $projects) {
    $xml = Get-Content -Raw -Path $p.Csproj
    if ($BumpVersion) {
      $xml = [regex]::Replace($xml, '<ApplicationVersion>(\d+)</ApplicationVersion>', {
        param($m)
        $next = [int]$m.Groups[1].Value + 1
        Write-Host "[$($p.Name)] ApplicationVersion -> $next"
        "<ApplicationVersion>$next</ApplicationVersion>"
      })
    }
    if ($DisplayVersion) {
      $xml = [regex]::Replace($xml, '<ApplicationDisplayVersion>[^<]+</ApplicationDisplayVersion>', "<ApplicationDisplayVersion>$DisplayVersion</ApplicationDisplayVersion>")
      Write-Host "[$($p.Name)] ApplicationDisplayVersion -> $DisplayVersion"
    }
    [System.IO.File]::WriteAllText((Resolve-Path $p.Csproj), $xml, [System.Text.UTF8Encoding]::new($false))
  }
}

Write-Host "`n=== 1. Sincronizando activos web (Central, Ops y Field) ==="
node build.js
if ($LASTEXITCODE -ne 0) { throw "build.js fallo" }

# Sincronizar Ops -> v.js/apps/ReciminsaOps/wwwroot (preservando hybridwebview.js)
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
      $target = Join-Path $opsDst $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
      Copy-Item $_.FullName $target -Force
    }
  }
}

# Sincronizar Field -> v.js/apps/ReciminsaField/wwwroot (preservando hybridwebview.js)
$fieldDst = "v.js\apps\ReciminsaField\wwwroot"
Get-ChildItem -Recurse -File "v.js\reciminsa-field" | Where-Object { $_.FullName -notmatch 'android-native|capacitor\.config\.json' } | ForEach-Object {
  $rel = $_.FullName.Substring((Resolve-Path "v.js\reciminsa-field").Path.Length + 1)
  $target = Join-Path $fieldDst $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
  Copy-Item $_.FullName $target -Force
}

Write-Host "`n=== 2. Compilando los 3 APKs Android (Release firmado) ==="
foreach ($p in $projects) {
  Write-Host "`n>>> Compilando $($p.Name)..."
  dotnet publish $p.Csproj -f net10.0-android -c Release -p:AndroidPackageFormat=apk -o $p.Out
  if ($LASTEXITCODE -ne 0) { throw "Fallo compilando $($p.Name)" }
}

Write-Host "`n=== 3. Resumen de APKs generados ==="
foreach ($p in $projects) {
  $apkPath = Join-Path $p.Out $p.Apk
  $item = Get-Item $apkPath
  Write-Host ("{0,-18} | {1,6:N2} MB | {2} | {3}" -f $p.Name, ($item.Length / 1MB), $item.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss"), $item.FullName)
}
