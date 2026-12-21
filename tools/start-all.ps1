param([switch]$Quiet, [switch]$Automatic)
# Scheduled invocations can reconcile only while recovery is enabled.
$manager = Join-Path $PSScriptRoot 'manage-services.ps1'
$argsForManager = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $manager, '-Action', 'start-stack')
if ($Automatic) { $argsForManager += '-Automatic' }
# Retain the existing bounded diagnostic rotation on explicit starts.
if (-not $Automatic) {
  $null = & node (Join-Path $PSScriptRoot 'prune-logs.js') --apply 2>&1
}
$run = & powershell.exe @argsForManager
$code = $LASTEXITCODE
if (-not $Quiet -or $code -ne 0) { $run }
if ($code -ne 0) { exit $code }
exit 0
