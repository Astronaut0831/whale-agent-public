$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
Initialize-WhaleRuntimeEnvironment
$log = Join-Path $WhaleServiceData 'adapter-watchdog.log'
$mutex = New-Object System.Threading.Mutex($false, 'Global\WhaleAdapterWatchdog')
$ownsMutex = $false
try {
  try { $ownsMutex = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
  if (-not $ownsMutex) { exit 0 }
  $initial = $true
  while (-not (Test-WhaleStopped 'stack')) {
    try {
      $recovery = @(Invoke-WhaleLifecycleLock {
        if ($initial -and -not (Test-WhaleStopped 'stack')) {
          try { Start-WhaleDesktop } catch { @{ service = 'wechat-client'; outcome = 'error'; reason = $_.Exception.Message } }
        }
        Invoke-WhaleRecovery
      })
      $initial = $false
      foreach ($result in $recovery | Where-Object { $_.outcome -in @('started', 'remaining', 'error', 'occupied', 'legacySupervisor') }) {
        Add-Content -LiteralPath $log -Encoding UTF8 -Value ("[{0}] {1} {2} {3}" -f (Get-Date -Format s), $result.service, $result.outcome, $result.reason)
      }
    } catch {
      Add-Content -LiteralPath $log -Encoding UTF8 -Value ("[{0}] recovery error: {1}" -f (Get-Date -Format s), $_.Exception.Message)
    }
    Start-Sleep -Seconds 60
  }
} finally {
  if ($ownsMutex) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
