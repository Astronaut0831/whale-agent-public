# Shared lifecycle policy. Dot-source this file without starting any process.
. (Join-Path $PSScriptRoot 'runtime-services.ps1')
$WhaleLifecycleMutex = 'Global\WhaleServiceLifecycle'
$WhaleServiceRoot = Split-Path -Parent $PSScriptRoot
$WhaleServiceData = Join-Path $WhaleServiceRoot 'data'
$WhaleHostScript = Join-Path $PSScriptRoot 'run-managed-service.ps1'
$WhalePorts = @{ gui = 3080; console = 3100; adapter = 8788; memory = 8791; embed = 8790 }
if ($env:CONSOLE_PORT -match '^[0-9]{1,5}$' -and [int]$env:CONSOLE_PORT -gt 0 -and [int]$env:CONSOLE_PORT -le 65535) {
  $WhalePorts.console = [int]$env:CONSOLE_PORT
}
$WhaleServices = @('gui', 'console', 'wechat-bridge', 'qq-transport', 'adapter', 'memory', 'embed', 'watchdog')
$WhaleAutoServices = @('adapter', 'memory', 'embed', 'gui', 'wechat-bridge', 'qq-transport', 'console')
$WhaleLegacySupervisor = 'legacy-gui-supervisor'

function Get-WhaleQqRoot {
  if ($env:QQ_BRIDGE_ROOT) { return $env:QQ_BRIDGE_ROOT }
  $workspace = Split-Path (Split-Path $WhaleServiceRoot -Parent) -Parent
  return Join-Path $workspace 'research\qq-bridge'
}

function Invoke-WhaleLifecycleLock([scriptblock]$Task) {
  $mutex = New-Object System.Threading.Mutex($false, $WhaleLifecycleMutex)
  $locked = $false
  try {
    try { $locked = $mutex.WaitOne(20000) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'service lifecycle is busy' }
    & $Task
  } finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
  }
}

function Get-WhaleIntentFile([string]$Service) {
  switch ($Service) {
    'stack' { Join-Path $WhaleServiceData 'stack-stop.flag' }
    'wechat-bridge' { Join-Path $WhaleServiceData 'bridge-stop.flag' }
    'qq-transport' { Join-Path $WhaleServiceData 'qq-stop.flag' }
    default { }
  }
}

function Test-WhaleStopped([string]$Service) {
  $file = Get-WhaleIntentFile $Service
  return [bool]($file -and (Test-Path -LiteralPath $file))
}

function Set-WhaleStopped([string]$Service, [bool]$Stopped) {
  $file = Get-WhaleIntentFile $Service
  if (-not $file) { throw "No stop marker for $Service" }
  if ($Stopped) {
    $null = New-Item -ItemType Directory -Path $WhaleServiceData -Force -ErrorAction Stop
    Set-Content -LiteralPath $file -Value ([DateTimeOffset]::UtcNow.ToString('o')) -Encoding ASCII -ErrorAction Stop
  } elseif (Test-Path -LiteralPath $file) {
    Remove-Item -LiteralPath $file -Force -ErrorAction Stop
  }
}

function Get-WhaleProcessTable {
  Get-CimInstance Win32_Process -ErrorAction Stop
}

function Test-WhaleListenerAddress([string]$Service, [string]$Address) {
  # Tailscale Serve can listen on the same port on its own interface.
  # For custom bind addresses keep the conservative port-wide check.
  if ($Service -ne 'console' -or ($env:CONSOLE_HOST -and $env:CONSOLE_HOST -ne '127.0.0.1')) { return $true }
  return $Address -in @('127.0.0.1', '0.0.0.0', '::', '::ffff:127.0.0.1')
}

function Get-WhaleListener([int]$Port, [string]$Service = '') {
  # IPGlobalProperties avoids treating access-denied from NetTCPConnection as a free port.
  return [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
    Where-Object { $_.Port -eq $Port -and (Test-WhaleListenerAddress $Service $_.Address.ToString()) } | Select-Object -First 1)
}

function Get-WhaleServiceProcesses([string]$Service, [object[]]$Processes) {
  $hostPattern = '(?i)\s-File\s+"?' + [regex]::Escape($WhaleHostScript) + '"?\s+-Service\s+' + [regex]::Escape($Service) + '(?:\s|$)'
  $rootPattern = [regex]::Escape($WhaleServiceRoot + '\')
  $qqPattern = if ($Service -eq 'qq-transport') { [regex]::Escape((Join-Path (Get-WhaleQqRoot) 'src\adapter-transport.js')) } else { '' }
  # A compatibility batch launcher may itself be waiting for this CLI.
  $caller = $Processes | Where-Object ProcessId -eq $PID | Select-Object -First 1
  $matchesForService = @($Processes | Where-Object {
    if ($_.ProcessId -eq $PID -or ($caller -and $_.ProcessId -eq $caller.ParentProcessId -and $_.Name -eq 'cmd.exe') -or -not $_.CommandLine) { return $false }
    $line = $_.CommandLine
    $name = $_.Name
    # Compare the executable's script argument, not arbitrary arguments or
    # inline code that merely mentions a service path.
    if ($name -match '^(powershell|pwsh)\.exe$') {
      if ($line -match '\s-(?:c|command|encodedcommand)\s') { return $false }
      if ($line -match $hostPattern) { return $true }
      $file = '\s-File\s+"?' + $rootPattern + 'tools\\'
      if ($Service -eq 'watchdog') { return $line -match ($file + 'adapter-watchdog\.ps1"?(?:\s|$)') }
      if ($Service -eq $WhaleLegacySupervisor) { return $line -match ($file + 'gui-supervisor\.ps1"?(?:\s|$)') }
      return $false
    }
    $end = '"?(?:\s|$)'
    if ($name -eq 'cmd.exe') {
      if ($line -notmatch '^(?:"[^"]+"|\S+)\s+(?:/(?:d|s|v:off)\s+)*/c\s+"{0,2}(.+)$') { return $false }
      $line = $Matches[1]
      if ($Service -eq 'wechat-bridge') { return $line -match ('^' + $rootPattern + 'tools\\run-bridge\.bat' + $end) }
      if ($Service -eq 'embed') { return $line -match ('^' + $rootPattern + 'tools\\run-embed\.bat' + $end) }
      if ($line -match '^(?:[a-z]:[\\/][^"]*?[\\/])?node(?:\.exe)?"?\s+"?(.+)$') {
        $line = $Matches[1]
        if ($Service -eq 'memory' -and $line -match ('^tools[\\/]memory-server\.js\s+.*' + $rootPattern + 'data\\memory-server\.log' + $end)) { return $true }
        $name = 'node.exe'
      }
    } elseif ($name -match '^(node|pythonw?|py)\.exe$') {
      $line = $line -replace '^(?:"[^"]+"|\S+)\s+(?:-[\w.-]+\s+)*"?', ''
    } else { return $false }

    $dsh = if ($name -eq 'cmd.exe') { '^(?:[a-z]:[\\/][^"]*?[\\/])?dsh(?:\.cmd)?' }
           else { '^[a-z]:[\\/][^"]*?[\\/]dsh[\\/]lib[\\/]bin\.js' }
    switch ($Service) {
      'adapter' { $name -in @('node.exe','cmd.exe') -and $line -match ($dsh + '"?\s+--profile\s+whale-agent(?:\s|$)') }
      'gui' { $name -in @('node.exe','cmd.exe') -and $line -match ($dsh + '"?\s+(?:--profile\s+web(?:\s+--port\s+3080)?|web)(?:\s|$)') }
      'wechat-bridge' { $name -match '^pythonw?\.exe$' -and $line -match ('^' + $rootPattern + 'examples\\wechatauto_bridge\.py' + $end) }
      'qq-transport' { $name -eq 'node.exe' -and $line -match ('^' + $qqPattern + $end) }
      'memory' { $name -eq 'node.exe' -and $line -match ('^' + $rootPattern + 'tools\\memory-server\.js' + $end) }
      'embed' { $name -match '^(python|py)\.exe$' -and $line -match ('^' + $rootPattern + 'examples\\embed_server\.py' + $end) }
      'console' { $name -eq 'node.exe' -and $line -match ('^' + $rootPattern + 'tools\\platform-console\\server\.mjs' + $end) }
      default { $false }
    }
  })
  # A launcher (e.g. py.exe) may sit between the host and the ready PID.
  # Do not attribute children of a recycled PID to a newly created host.
  $verified = @{}
  foreach ($item in $matchesForService) { $verified[$item.ProcessId] = $item }
  if ($verified.Count -and $Service -notin @('watchdog', $WhaleLegacySupervisor)) {
    do {
      $count = $verified.Count
      foreach ($item in $Processes) {
        $parent = $verified[$item.ParentProcessId]
        if ($parent -and $item.CreationDate -ge $parent.CreationDate) { $verified[$item.ProcessId] = $item }
      }
    } while ($verified.Count -gt $count)
  }
  # Legacy relative commands can hold a socket or use a desktop even when their
  # checkout is unknown. They block duplicate starts, but are never kill targets.
  $legacyPattern = switch ($Service) {
    'wechat-bridge' { '^python(?:w)?\.exe$|(?:^|\s)"?(?:\.[\\/])?examples[\\/]wechatauto_bridge\.py(?:"|\s|$)' }
    'qq-transport' { '^node\.exe$|(?:^|\s)"?(?:\.[\\/])?src[\\/]adapter-transport\.js(?:"|\s|$)' }
    'memory' { '^node\.exe$|(?:^|\s)"?(?:\.[\\/])?tools[\\/]memory-server\.js(?:"|\s|$)' }
    'embed' { '^python(?:w)?\.exe$|(?:^|\s)"?(?:\.[\\/])?examples[\\/]embed_server\.py(?:"|\s|$)' }
    default { '' }
  }
  $unowned = @()
  if ($legacyPattern) {
    $namePattern, $linePattern = $legacyPattern -split '\|', 2
    $unowned = @($Processes | Where-Object {
      $_.Name -match $namePattern -and $_.CommandLine -match $linePattern -and
        -not $verified.ContainsKey($_.ProcessId)
    })
  }
  return [pscustomobject]@{ VerifiedPids = @($verified.Keys); Owned = $matchesForService; Unowned = $unowned }
}

function Get-WhaleServiceState([string]$Service, [object[]]$Processes) {
  $found = Get-WhaleServiceProcesses $Service $Processes
  $listening = $WhalePorts.ContainsKey($Service) -and (Get-WhaleListener $WhalePorts[$Service] $Service)
  $startedAt = $null
  if ($found.Owned.Count) {
    $created = ($found.Owned | Sort-Object CreationDate -Descending | Select-Object -First 1).CreationDate
    if ($created -is [datetime]) { $startedAt = ([datetimeoffset]$created).ToUnixTimeMilliseconds() }
  }
  [pscustomobject]@{
    service = $Service
    running = [bool]($found.Owned.Count -or $found.Unowned.Count -or $listening)
    startedAt = $startedAt
    verifiedPids = $found.VerifiedPids
    owned = $found.Owned
    unowned = $found.Unowned
    listening = $listening
    stopFlag = (Test-WhaleStopped 'stack') -or (Test-WhaleStopped $Service)
  }
}

function Start-WhaleManagedProcess([string]$Service) {
  $params = "-NoProfile -ExecutionPolicy Bypass -File `"$WhaleHostScript`" -Service $Service"
  $process = Start-Process -FilePath 'powershell.exe' -ArgumentList $params -WorkingDirectory $WhaleServiceRoot -WindowStyle Hidden -PassThru -ErrorAction Stop
  return $process.Id
}

function Start-WhaleService([string]$Service, [object[]]$Processes) {
  if ((Test-WhaleStopped 'stack') -or (Test-WhaleStopped $Service)) { return @{ service = $Service; outcome = 'paused' } }
  if (-not $PSBoundParameters.ContainsKey('Processes')) { $Processes = @(Get-WhaleProcessTable) }
  $state = Get-WhaleServiceState $Service $Processes
  if ($state.unowned.Count -or ($state.listening -and -not $state.owned.Count)) {
    return @{ service = $Service; outcome = 'occupied'; reason = 'unverified process or listener' }
  }
  if ($state.running) { return @{ service = $Service; outcome = 'alreadyRunning' } }
  if ($Service -eq 'console' -and -not (Test-Path -LiteralPath (Join-Path $WhaleServiceRoot 'tools\platform-console\dist\index.html'))) {
    return @{ service = $Service; outcome = 'unavailable'; reason = 'console build missing' }
  }
  if ($Service -eq 'qq-transport' -and -not (Test-Path -LiteralPath (Join-Path (Get-WhaleQqRoot) 'src\adapter-transport.js'))) {
    return @{ service = $Service; outcome = 'unavailable'; reason = 'external QQ transport missing' }
  }
  if ($Service -eq 'adapter' -and -not $env:DEEPSEEK_API_KEY) {
    return @{ service = $Service; outcome = 'unavailable'; reason = 'adapter provider environment missing' }
  }
  return @{ service = $Service; outcome = 'started'; pid = (Start-WhaleManagedProcess $Service) }
}

function Stop-WhaleProcess([object]$Process, [bool]$Tree) {
  $processId = [int]$Process.ProcessId
  $current = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction Stop
  if (-not $current) { return }
  if ($current.CreationDate -ne $Process.CreationDate -or $current.CommandLine -ne $Process.CommandLine) {
    throw "Process identity changed for PID $processId"
  }
  if (-not $Tree) {
    Stop-Process -Id $processId -Force -ErrorAction Stop
    return
  }
  $null = & taskkill.exe /PID $processId /T /F 2>&1
  if ($LASTEXITCODE -ne 0 -and (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
    throw "Could not stop PID $processId"
  }
}

function Stop-WhaleService([string]$Service) {
  $before = Get-WhaleServiceState $Service @(Get-WhaleProcessTable)
  # Managed PowerShell hosts and legacy cmd wrappers precede their children.
  foreach ($process in @($before.owned | Sort-Object CreationDate)) {
    # Supervisors can be parents of unrelated service trees.
    Stop-WhaleProcess $process ($Service -notin @('watchdog', $WhaleLegacySupervisor))
  }
  $after = Get-WhaleServiceState $Service @(Get-WhaleProcessTable)
  if ($after.running) {
    return @{ service = $Service; outcome = 'remaining'; reason = 'listener or process still present; ownership may be unknown' }
  }
  return @{ service = $Service; outcome = 'stopped' }
}

function Invoke-WhaleRecovery {
  if (Test-WhaleStopped 'stack') { return }
  $processes = @(Get-WhaleProcessTable)
  $legacyGui = (Get-WhaleServiceProcesses $WhaleLegacySupervisor $processes).Owned.Count
  foreach ($role in $WhaleAutoServices) {
    try {
      if ($role -eq 'gui') {
        if ($legacyGui) {
          @{ service = $role; outcome = 'legacySupervisor' }
          continue
        }
        $files = @(Get-WhaleGuiRequests)
        if ($files.Count) {
          $stop = Stop-WhaleService 'gui'
          if ($stop.outcome -ne 'stopped') { $stop; continue }
          $start = Start-WhaleService 'gui'
          if ($start.outcome -eq 'started') { Remove-Item -LiteralPath $files -Force -ErrorAction Stop }
          $start
          continue
        }
      }
      Start-WhaleService $role $processes
    } catch {
      @{ service = $role; outcome = 'error'; reason = $_.Exception.Message }
    }
  }
}

function Get-WhaleGuiRequests {
  $request = Join-Path $WhaleServiceData 'gui-reload-request'
  $pending = Join-Path $WhaleServiceData 'gui-reload-pending'
  $done = Join-Path $WhaleServiceData 'gui-reload-done'
  if (Test-Path -LiteralPath $request) { $request }
  if ((Test-Path -LiteralPath $pending) -and (Test-Path -LiteralPath $done)) { $pending; $done }
}

function Start-WhaleDesktop {
  if (Test-WhaleStopped 'wechat-bridge') { return }
  $wechat = if ($env:WHALE_WECHAT_EXE) { $env:WHALE_WECHAT_EXE } else { 'D:\Program Files\Tencent\Weixin\Weixin.exe' }
  if (-not (Get-Process -Name Weixin -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $wechat)) {
    Start-Process -FilePath $wechat -ErrorAction Stop
  }
}

function Invoke-WhaleLifecycleCommand {
  param([string]$Action, [string]$Service, [switch]$Automatic, [switch]$IncludeWeChat)
  if ($Automatic -and $Action -ne 'start-stack') { throw 'Automatic requires start-stack' }
  if ($Action -eq 'status') {
    $processes = @(Get-WhaleProcessTable)
    $states = foreach ($name in $WhaleServices) {
      $state = Get-WhaleServiceState $name $processes
      @{
        service = $name; running = $state.running; listening = $state.listening; stopFlag = $state.stopFlag
        startedAt = $state.startedAt; verifiedPids = $state.verifiedPids; unverified = [bool]($state.unowned.Count -or ($state.listening -and -not $state.owned.Count))
      }
    }
    $legacy = Get-WhaleServiceProcesses $WhaleLegacySupervisor $processes
    return @{ ok = $true; stackStopped = (Test-WhaleStopped 'stack'); legacyGuiSupervisor = [bool]$legacy.Owned.Count; services = @($states) }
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
    # Scheduled maintenance repairs only the watchdog. It never resumes a stopped stack.
    $services = @(
      if (-not $Automatic) {
        try { Start-WhaleDesktop } catch { @{ service = 'wechat-client'; outcome = 'error'; reason = $_.Exception.Message } }
        Invoke-WhaleRecovery
      }
      Start-WhaleService 'watchdog'
    )
    return @{ ok = -not @($services | Where-Object { $_.outcome -in @('error','occupied') -or ($_.service -eq 'adapter' -and $_.outcome -eq 'unavailable') }).Count; services = @($services) }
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
    $current = Get-WhaleServiceState $Service @(Get-WhaleProcessTable)
    if ($current.unowned.Count) { return @{ ok = $false; outcome = 'occupied'; error = 'unverified bridge process' } }
    Set-WhaleStopped $Service $false
  }
  $serviceResult = Start-WhaleService $Service
  return @{ ok = $serviceResult.outcome -in @('started', 'alreadyRunning'); result = $serviceResult }
}
