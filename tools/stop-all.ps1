param([switch]$IncludeWeChat)
$manager = Join-Path $PSScriptRoot 'manage-services.ps1'
$argsForManager = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $manager, '-Action', 'stop-stack')
if ($IncludeWeChat) { $argsForManager += '-IncludeWeChat' }
& powershell.exe @argsForManager
exit $LASTEXITCODE
