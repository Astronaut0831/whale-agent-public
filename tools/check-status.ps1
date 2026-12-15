& (Join-Path $PSScriptRoot 'manage-services.ps1') -Action status
exit $LASTEXITCODE
