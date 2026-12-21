param(
  [Parameter(Mandatory)][ValidateSet('start-stack','stop-stack','start','stop','restart','status')][string]$Action,
  [ValidateSet('gui','console','wechat-bridge','qq-transport','adapter','memory','embed','watchdog')][string]$Service,
  [switch]$Automatic,
  [switch]$IncludeWeChat
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
Initialize-WhaleRuntimeEnvironment

try {
  $commandArgs = $PSBoundParameters
  $result = Invoke-WhaleLifecycleLock {
    Invoke-WhaleLifecycleCommand @commandArgs
  }
  $result | ConvertTo-Json -Depth 6 -Compress
  if (-not $result.ok) { exit 1 }
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
