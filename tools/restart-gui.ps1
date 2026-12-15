param([int]$DelaySeconds = 15)
if ($DelaySeconds -gt 0) { Start-Sleep -Seconds $DelaySeconds }
& (Join-Path $PSScriptRoot 'manage-services.ps1') -Action restart -Service gui
exit $LASTEXITCODE
