param([Parameter(Mandatory)][ValidateSet('gui','console','wechat-bridge','qq-transport','adapter','memory','embed','watchdog')][string]$Service)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
Initialize-WhaleRuntimeEnvironment
if ((Test-WhaleStopped 'stack') -or (Test-WhaleStopped $Service)) { exit 0 }

Set-Location -LiteralPath $WhaleServiceRoot
$null = New-Item -ItemType Directory -Path $WhaleServiceData -Force
switch ($Service) {
  'adapter' {
    & dsh --profile whale-agent *>> (Join-Path $WhaleServiceData 'adapter-stdout.log')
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
    & node (Join-Path $PSScriptRoot 'memory-server.js') *>> (Join-Path $WhaleServiceData 'memory-server.log')
  }
  'embed' {
    & (Join-Path $PSScriptRoot 'run-embed.bat')
  }
  'console' {
    Set-Location -LiteralPath (Join-Path $PSScriptRoot 'platform-console')
    & node (Join-Path $PSScriptRoot 'platform-console\server.mjs') >> (Join-Path $WhaleServiceData 'platform-console.log') 2>> (Join-Path $WhaleServiceData 'platform-console.err.log')
  }
  'wechat-bridge' {
    $env:WHALE_BOT_URL = 'http://127.0.0.1:8788/webhook/wechat'
    $python = $env:WHALE_PYTHON
    $bridge = Join-Path $WhaleServiceRoot 'examples\wechatauto_bridge.py'
    $log = Join-Path $WhaleServiceData 'bridge-stdout.log'
    if (-not $python) { $python = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe' }
    if (Get-Command $python -ErrorAction SilentlyContinue) {
      & $python $bridge *>> $log
    } elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
      & py.exe -3 $bridge *>> $log
    } else {
      & python $bridge *>> $log
    }
  }
  'qq-transport' {
    $root = Get-WhaleQqRoot
    Set-Location -LiteralPath $root
    & node (Join-Path $root 'src\adapter-transport.js') >> (Join-Path $root 'adapter-transport.log') 2>> (Join-Path $root 'adapter-transport.err.log')
  }
  'watchdog' {
    & (Join-Path $PSScriptRoot 'adapter-watchdog.ps1')
  }
}
exit $LASTEXITCODE
