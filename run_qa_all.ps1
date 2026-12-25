param(
  [switch]$Headed,
  [switch]$SkipBuild,
  [switch]$SkipRender,
  [switch]$KeepArtifacts
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoRoot

$nodeArgs = @('test-automation/run-full-qa.js')
if ($Headed)        { $nodeArgs += '--headed' }
if ($SkipBuild)     { $nodeArgs += '--skip-build' }
if ($SkipRender)    { $nodeArgs += '--skip-render' }
if ($KeepArtifacts) { $nodeArgs += '--keep-artifacts' }

& node @nodeArgs
exit $LASTEXITCODE
