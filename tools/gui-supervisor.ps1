# Compatibility entry: recurring GUI recovery belongs to adapter-watchdog.
& (Join-Path $PSScriptRoot 'manage-services.ps1') -Action start -Service watchdog
exit $LASTEXITCODE
