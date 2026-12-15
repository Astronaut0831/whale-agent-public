@echo off
setlocal
set "CONSOLE_HOST=0.0.0.0"
if not exist "%~dp0tools\platform-console\dist\index.html" (
  call npm --prefix "%~dp0tools\platform-console" run build
  if errorlevel 1 exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\manage-services.ps1" -Action start -Service console
exit /b %ERRORLEVEL%
