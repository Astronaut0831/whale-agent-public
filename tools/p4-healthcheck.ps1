$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
Initialize-WhaleRuntimeEnvironment
$profilesRoot = Join-Path $env:USERPROFILE '.dsh\profiles'
$profile = Join-Path $profilesRoot 'web\cordis.patch.yml'
$checks = @()

function Add-Check($name, $ok, $detail) {
  $script:checks += [pscustomobject]@{ name = $name; ok = [bool]$ok; detail = [string]$detail }
}

try {
  $snapshot = Invoke-WhaleLifecycleLock { Invoke-WhaleLifecycleCommand -Action status }
  Add-Check 'stack-enabled' (-not $snapshot.stackStopped) "paused=$($snapshot.stackStopped)"
  Add-Check 'single-gui-owner' (-not $snapshot.legacyGuiSupervisor) "legacy=$($snapshot.legacyGuiSupervisor)"
  foreach ($entry in $snapshot.services) {
    $name = $entry.service
    if ($name -eq 'qq-transport' -and -not $entry.running -and -not $entry.stopFlag -and
        -not (Test-Path -LiteralPath (Join-Path (Get-WhaleQqRoot) 'srcdapter-transport.js'))) { continue }
    $verified = $entry.verifiedPids.Count -gt 0 -and -not $entry.unverified
    $ok = $verified -and (-not $WhalePorts.ContainsKey($name) -or $entry.listening)
    if ($entry.stopFlag) { $ok = -not $entry.running }
    Add-Check $name $ok "verified=$verified listening=$($entry.listening) paused=$($entry.stopFlag)"
  }
} catch {
  Add-Check 'lifecycle' $false $_.Exception.Message
}
$WhaleConsoleHealthUrl = "http://127.0.0.1:$($WhalePorts.console)/api/health"
Add-Check 'adapter-health' (Test-WhaleHttpHealth $WhaleAdapterHealthUrl -TimeoutSec 5) $WhaleAdapterHealthUrl
Add-Check 'console-health' (Test-WhaleHttpHealth $WhaleConsoleHealthUrl -TimeoutSec 5) $WhaleConsoleHealthUrl

$profileText = Get-Content -LiteralPath $profile -Raw -Encoding UTF8
Add-Check 'no-fixed-session-plugin' (-not ($profileText -match 'whale-fixed-session')) ''
Add-Check 'no-gui-input-plugin' (-not ($profileText -match 'whale-gui-input')) ''

$runtimePath = Join-Path $root 'data\runtime.json'
$runtimeTarget = ''
try { $runtimeTarget = [string]((Get-Content -LiteralPath $runtimePath -Raw -Encoding UTF8 | ConvertFrom-Json).guiSessionId) } catch { $runtimeTarget = '' }
Add-Check 'runtime-target' ([bool]$runtimeTarget) $(if ($runtimeTarget) { 'guiSessionId present' } else { 'missing data/runtime.json target' })

$sessionRoot = if ($env:WHALE_SESSION_DIR) { $env:WHALE_SESSION_DIR } else { Join-Path $env:USERPROFILE '.dsh\sessions\--D-dsh-workspace-chat--' }
$activeSession = ''
if (-not (Test-Path -LiteralPath $sessionRoot)) {
  Add-Check 'runtime-target-active' $true "skipped: session dir not found ($sessionRoot)"
} else {
  try {
    $activeSession = Get-ChildItem -LiteralPath $sessionRoot -Directory -ErrorAction SilentlyContinue |
      ForEach-Object {
        $f = Join-Path $_.FullName 'session.v4.jsonl.zstd'
        if (Test-Path -LiteralPath $f) { [pscustomobject]@{ Name = $_.Name; Mtime = (Get-Item -LiteralPath $f).LastWriteTime } }
      } |
      Sort-Object Mtime -Descending |
      Select-Object -First 1 -ExpandProperty Name
  } catch { $activeSession = '' }
  $targetSessionFile = Join-Path $sessionRoot (Join-Path $runtimeTarget 'session.v4.jsonl.zstd')
  $targetExists = [bool]($runtimeTarget -and (Test-Path -LiteralPath $targetSessionFile))
  Add-Check 'runtime-target-active' $targetExists "target=$runtimeTarget exists=$targetExists newest=$activeSession"
}

$headlessProfile = Join-Path $profilesRoot 'whale-headless\cordis.patch.yml'
$taskProfile = Join-Path $profilesRoot 'whale-headless-task\cordis.patch.yml'
$headlessText = Get-Content -LiteralPath $headlessProfile -Raw -Encoding UTF8
$taskText = Get-Content -LiteralPath $taskProfile -Raw -Encoding UTF8
Add-Check 'headless-fs-disabled' ($headlessText -match '(?s)- id: tool-fs\r?\n  disabled: true') ''
Add-Check 'task-fs-not-disabled' ($taskText -notmatch '(?s)- id: tool-fs\r?\n  disabled: true') ''
Add-Check 'headless-system-context' ($headlessText -match 'whale-system-context') ''
Add-Check 'task-system-context' ($taskText -match 'whale-system-context') ''

$task = & schtasks.exe /Query /TN 'WhaleBotMaintenance' /FO LIST 2>&1
Add-Check 'maintenance-task' (($task -join "`n") -match 'Ready|就绪') (($task | Select-String -Pattern 'Status|Next Run').Line -join '; ')

$backupTask = & schtasks.exe /Query /TN 'WhaleMemoryBackup' /FO LIST 2>&1
Add-Check 'memory-backup-task' (($backupTask -join "`n") -match 'Ready|就绪') (($backupTask | Select-String -Pattern 'Status|Next Run').Line -join '; ')

$result = [pscustomobject]@{
  at = (Get-Date).ToString('s')
  ok = -not ($checks | Where-Object { -not $_.ok })
  checks = $checks
}
$out = Join-Path $root 'data\p4-healthcheck.json'
$result | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $out -Encoding UTF8
$result | ConvertTo-Json -Depth 4
if (-not $result.ok) { exit 1 }
exit 0
