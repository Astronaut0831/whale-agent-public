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
  $result = Invoke-WhaleLifecycleLock {
    if ($Action -eq 'status') {
      $processes = @(Get-WhaleProcessTable)
      $states = foreach ($name in $WhaleServices) {
        $state = Get-WhaleServiceState $name $processes
        @{
          service = $name; running = $state.running; listening = $state.listening; stopFlag = $state.stopFlag
          verifiedPids = @($state.owned | ForEach-Object ProcessId)
        }
      }
      return @{ ok = $true; stackStopped = (Test-WhaleStopped 'stack'); services = @($states) }
    }
    if ($Action -eq 'stop-stack') {
      Set-WhaleStopped 'stack' $true
      $stops = foreach ($name in @('watchdog', $WhaleLegacySupervisor, 'console', 'wechat-bridge', 'qq-transport', 'gui', 'adapter', 'memory', 'embed')) {
        try { Stop-WhaleService $name } catch { @{ service = $name; outcome = 'error'; reason = $_.Exception.Message } }
      }
      if ($IncludeWeChat) {
        try {
          Get-Process -Name Weixin -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction Stop
        } catch {
          $stops += @{ service = 'wechat-client'; outcome = 'error'; reason = $_.Exception.Message }
        }
      }
      return @{ ok = -not @($stops | Where-Object { $_.outcome -ne 'stopped' }).Count; services = @($stops) }
    }
    if ($Action -eq 'start-stack') {
      if ($Automatic -and (Test-WhaleStopped 'stack')) { return @{ ok = $true; outcome = 'paused' } }
      if (-not $Automatic) { Set-WhaleStopped 'stack' $false }
      $wechat = if ($env:WHALE_WECHAT_EXE) { $env:WHALE_WECHAT_EXE } else { 'D:\Program Files\Tencent\Weixin\Weixin.exe' }
      if (-not (Get-Process -Name Weixin -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $wechat)) {
        Start-Process -FilePath $wechat -ErrorAction Stop
      }
      # The watchdog is the recurring recovery owner. A launcher performs a single pass.
      $services = foreach ($name in $WhaleAutoServices + 'watchdog') {
        try { Start-WhaleService $name } catch { @{ service = $name; outcome = 'error'; reason = $_.Exception.Message } }
      }
      return @{ ok = -not @($services | Where-Object outcome -eq 'error').Count; services = @($services) }
    }
    if (-not $Service) { throw 'Service is required' }
    if ($Action -eq 'stop') {
      if (Get-WhaleIntentFile $Service) { Set-WhaleStopped $Service $true }
      else { throw 'Single-service stop is supported for bridges; use stop-stack for other services' }
      $serviceResult = Stop-WhaleService $Service
      return @{ ok = $serviceResult.outcome -eq 'stopped'; result = $serviceResult; stopFlag = $true }
    }
    if ((Test-WhaleStopped 'stack') -or ($Action -eq 'restart' -and (Test-WhaleStopped $Service))) {
      return @{ ok = $false; outcome = 'paused'; error = 'service recovery is paused' }
    }
    if ($Action -eq 'restart') {
      $serviceResult = Stop-WhaleService $Service
      if ($serviceResult.outcome -ne 'stopped') { return @{ ok = $false; result = $serviceResult } }
    } elseif (Get-WhaleIntentFile $Service) {
      Set-WhaleStopped $Service $false
    }
    $serviceResult = Start-WhaleService $Service
    return @{ ok = $serviceResult.outcome -in @('started', 'alreadyRunning'); result = $serviceResult }
  }
  $result | ConvertTo-Json -Depth 6 -Compress
  if (-not $result.ok) { exit 1 }
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
