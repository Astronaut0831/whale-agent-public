Start-Sleep -Seconds 20
& (Join-Path $PSScriptRoot 'manage-services.ps1') -Action restart -Service wechat-bridge
exit $LASTEXITCODE
