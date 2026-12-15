@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage-services.ps1" -Action start -Service wechat-bridge
exit /b %ERRORLEVEL%
