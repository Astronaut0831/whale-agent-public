@echo off
setlocal
net session >nul 2>&1
if not "%errorlevel%"=="0" (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall add rule name="Whale Console 3100" dir=in action=allow protocol=TCP localport=3100
echo.
echo Whale console firewall rule created for TCP 3100.
pause
