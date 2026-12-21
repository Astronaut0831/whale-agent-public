param([Parameter(Mandatory)][ValidateSet('gui','console','wechat-bridge','qq-transport','adapter','memory','embed','watchdog')][string]$Service)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
Initialize-WhaleRuntimeEnvironment
if ((Test-WhaleStopped 'stack') -or (Test-WhaleStopped $Service)) { exit 0 }

Set-Location -LiteralPath $WhaleServiceRoot
$null = New-Item -ItemType Directory -Path $WhaleServiceData -Force
# Preserve native log bytes and keep ordinary stderr out of PowerShell's
# terminating-error pipeline. Pass variable paths through quoted env values.
function Invoke-WhaleWorker($Program, $Arguments, $Log, $ErrorLog) {
  $env:WHALE_WORKER_EXE = $Program
  $env:WHALE_WORKER_LOG = $Log
  $env:WHALE_WORKER_ERR = $ErrorLog
  $redirect = if ($ErrorLog) { '2>> "%WHALE_WORKER_ERR%"' } else { '2>&1' }
  $command = '""%WHALE_WORKER_EXE%" ' + $Arguments + ' >> "%WHALE_WORKER_LOG%" ' + $redirect + '"'
  & cmd.exe /d /v:off /s /c $command
  exit $LASTEXITCODE
}

switch ($Service) {
  'adapter' {
    Invoke-WhaleWorker dsh.cmd '--profile whale-agent' (Join-Path $WhaleServiceData 'adapter-stdout.log')
  }
  'gui' {
    $log = Join-Path $env:LOCALAPPDATA 'dsh\web.log'
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $log) -Force
    Set-Location -LiteralPath (Split-Path -Parent $WhaleServiceRoot)
    # cmd redirection preserves DSH's log encoding for the existing GUI token readers.
    $command = 'dsh --profile web --port 3080 --no-open > "' + $log + '" 2>&1'
    & cmd.exe /d /c $command
  }
  'memory' {
    $env:MEMORY_WORKERS = '1'
    $env:WHALE_WORKER_SCRIPT = Join-Path $PSScriptRoot 'memory-server.js'
    Invoke-WhaleWorker node '"%WHALE_WORKER_SCRIPT%"'  (Join-Path $WhaleServiceData 'memory-server.log')
  }
  'embed' {
    & (Join-Path $PSScriptRoot 'run-embed.bat')
  }
  'console' {
    Set-Location -LiteralPath (Join-Path $PSScriptRoot 'platform-console')
    $env:WHALE_WORKER_SCRIPT = Join-Path $PSScriptRoot 'platform-console\server.mjs'
    Invoke-WhaleWorker node '"%WHALE_WORKER_SCRIPT%"'  (Join-Path $WhaleServiceData 'platform-console.log') (Join-Path $WhaleServiceData 'platform-console.err.log')
  }
  'wechat-bridge' {
    $env:WHALE_BOT_URL = 'http://127.0.0.1:8788/webhook/wechat'
    $python = $env:WHALE_PYTHON
    $env:WHALE_WORKER_SCRIPT = Join-Path $WhaleServiceRoot 'examples\wechatauto_bridge.py'
    $log = Join-Path $WhaleServiceData 'bridge-stdout.log'
    if (-not $python) { $python = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe' }
    if (Get-Command $python -ErrorAction SilentlyContinue) {
      Invoke-WhaleWorker $python '"%WHALE_WORKER_SCRIPT%"' $log
    } elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
      Invoke-WhaleWorker py.exe '-3 "%WHALE_WORKER_SCRIPT%"' $log
    } else {
      Invoke-WhaleWorker python '"%WHALE_WORKER_SCRIPT%"' $log
    }
  }
  'qq-transport' {
    $root = Get-WhaleQqRoot
    Set-Location -LiteralPath $root
    $env:WHALE_WORKER_SCRIPT = Join-Path $root 'src\adapter-transport.js'
    Invoke-WhaleWorker node '"%WHALE_WORKER_SCRIPT%"'  (Join-Path $root 'adapter-transport.log') (Join-Path $root 'adapter-transport.err.log')
  }
  'watchdog' {
    & (Join-Path $PSScriptRoot 'adapter-watchdog.ps1')
  }
}
exit $LASTEXITCODE
