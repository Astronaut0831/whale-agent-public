# Shared lifecycle policy. Dot-source this file without starting any process.
. (Join-Path $PSScriptRoot 'runtime-services.ps1')
$WhaleServiceRoot = Split-Path -Parent $PSScriptRoot
$WhaleServiceData = Join-Path $WhaleServiceRoot 'data'
$WhaleHostScript = Join-Path $PSScriptRoot 'run-managed-service.ps1'
$WhalePorts = @{ gui = 3080; console = 3100; adapter = 8788; memory = 8791; embed = 8790 }
$WhaleServices = @('gui', 'console', 'wechat-bridge', 'qq-transport', 'adapter', 'memory', 'embed', 'watchdog')
$WhaleAutoServices = @('adapter', 'memory', 'embed', 'gui', 'wechat-bridge', 'qq-transport', 'console')
$WhaleLegacySupervisor = 'legacy-gui-supervisor'

function Get-WhaleQqRoot {
  if ($env:QQ_BRIDGE_ROOT) { return $env:QQ_BRIDGE_ROOT }
  $workspace = Split-Path (Split-Path $WhaleServiceRoot -Parent) -Parent
  return Join-Path $workspace 'research\qq-bridge'
}

function Invoke-WhaleLifecycleLock([scriptblock]$Task) {
  $mutex = New-Object System.Threading.Mutex($false, 'Global\WhaleServiceLifecycle')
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

function Get-WhaleListener([int]$Port) {
  # IPGlobalProperties avoids treating access-denied from NetTCPConnection as a free port.
  return [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
    Where-Object Port -eq $Port | Select-Object -First 1)
}

function Get-WhaleServiceProcesses([string]$Service, [object[]]$Processes) {
  $hostPattern = [regex]::Escape($WhaleHostScript) + '"?\s+-Service\s+' + [regex]::Escape($Service) + '(?:\s|$)'
  $rootPattern = [regex]::Escape($WhaleServiceRoot + '\')
  $qqPattern = if ($Service -eq 'qq-transport') { [regex]::Escape((Join-Path (Get-WhaleQqRoot) 'src\adapter-transport.js')) } else { '' }
  $matchesForService = @($Processes | Where-Object {
    if ($_.ProcessId -eq $PID -or -not $_.CommandLine) { return $false }
    $line = $_.CommandLine
    $name = $_.Name
    if ($name -match '^(powershell|pwsh)\.exe$' -and $line -match $hostPattern) { return $true }
    switch ($Service) {
      'watchdog' { $name -match '^powershell\.exe$' -and $line -match ($rootPattern + 'tools\\adapter-watchdog\.ps1') }
      'legacy-gui-supervisor' { $name -match '^powershell\.exe$' -and $line -match ($rootPattern + 'tools\\gui-supervisor\.ps1') }
      'adapter' { $name -match '^(cmd|node)\.exe$' -and $line -match '(?:\bdsh(?:\.cmd)?\b|[\\/]dsh[\\/]lib[\\/]bin\.js)"?\s+--profile\s+whale-agent(?:\s|$)' }
      'gui' { $name -match '^(cmd|node)\.exe$' -and $line -match '(?:\bdsh(?:\.cmd)?\b|[\\/]dsh[\\/]lib[\\/]bin\.js)"?\s+--profile\s+web\s+--port\s+3080(?:\s|$)' }
      'wechat-bridge' { ($name -match '^python(?:w)?\.exe$' -and $line -match ($rootPattern + 'examples\\wechatauto_bridge\.py')) -or ($name -eq 'cmd.exe' -and $line -match ($rootPattern + 'tools\\run-bridge\.bat')) }
      'qq-transport' { $name -match '^(cmd|node)\.exe$' -and ($line -match $qqPattern -or ($line -match [regex]::Escape((Get-WhaleQqRoot)) -and $line -match 'adapter-transport\.js')) }
      'memory' { $name -match '^(cmd|node)\.exe$' -and $line -match ($rootPattern + 'tools\\memory-server\.js|tools[\\/]memory-server\.js.*' + $rootPattern + 'data\\memory-server\.log') }
      'embed' { $name -match '^(cmd|python|py)\.exe$' -and $line -match ($rootPattern + '(?:tools\\run-embed\.bat|examples\\embed_server\.py)') }
      'console' { $name -match '^(cmd|node)\.exe$' -and $line -match ($rootPattern + 'tools\\platform-console\\server\.mjs') }
      default { $false }
    }
  })
  # Legacy relative commands can hold a socket or use a desktop even when their
  # checkout is unknown. They block duplicate starts, but are never kill targets.
  $legacyPattern = switch ($Service) {
    'wechat-bridge' { '^python(?:w)?\.exe$|(?:^|\s)"?examples[\\/]wechatauto_bridge\.py(?:"|\s|$)' }
    'qq-transport' { '^node\.exe$|(?:^|\s)"?src[\\/]adapter-transport\.js(?:"|\s|$)' }
    'memory' { '^node\.exe$|(?:^|\s)"?tools[\\/]memory-server\.js(?:"|\s|$)' }
    'embed' { '^python(?:w)?\.exe$|(?:^|\s)"?examples[\\/]embed_server\.py(?:"|\s|$)' }
    default { '' }
  }
  $unowned = @()
  if ($legacyPattern) {
    $namePattern, $linePattern = $legacyPattern -split '\|', 2
    $unowned = @($Processes | Where-Object {
      $_.Name -match $namePattern -and $_.CommandLine -match $linePattern -and
        $_.ProcessId -notin $matchesForService.ProcessId -and $_.ParentProcessId -notin $matchesForService.ProcessId
    })
  }
  return [pscustomobject]@{ Owned = $matchesForService; Unowned = $unowned }
}

function Get-WhaleServiceState([string]$Service, [object[]]$Processes) {
  $found = Get-WhaleServiceProcesses $Service $Processes
  $listening = $WhalePorts.ContainsKey($Service) -and (Get-WhaleListener $WhalePorts[$Service])
  [pscustomobject]@{
    service = $Service
    running = [bool]($found.Owned.Count -or $found.Unowned.Count -or $listening)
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

function Start-WhaleService([string]$Service) {
  if ((Test-WhaleStopped 'stack') -or (Test-WhaleStopped $Service)) { return @{ service = $Service; outcome = 'paused' } }
  $state = Get-WhaleServiceState $Service @(Get-WhaleProcessTable)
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

function Stop-WhaleProcessTree([object]$Process) {
  $processId = [int]$Process.ProcessId
  $current = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction Stop
  if (-not $current) { return }
  if ($current.CreationDate -ne $Process.CreationDate -or $current.CommandLine -ne $Process.CommandLine) {
    throw "Process identity changed for PID $processId"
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
    Stop-WhaleProcessTree $process
  }
  $after = Get-WhaleServiceState $Service @(Get-WhaleProcessTable)
  if ($after.running) {
    return @{ service = $Service; outcome = 'remaining'; reason = 'listener or process still present; ownership may be unknown' }
  }
  return @{ service = $Service; outcome = 'stopped' }
}

function Invoke-WhaleRecovery {
  if (Test-WhaleStopped 'stack') { return }
  $request = Join-Path $WhaleServiceData 'gui-reload-request'
  $pending = Join-Path $WhaleServiceData 'gui-reload-pending'
  $done = Join-Path $WhaleServiceData 'gui-reload-done'
  $requestFiles = @()
  if (Test-Path -LiteralPath $request) { $requestFiles += $request }
  if ((Test-Path -LiteralPath $pending) -and (Test-Path -LiteralPath $done)) { $requestFiles += $pending, $done }
  if ($requestFiles.Count) {
    $stopped = Stop-WhaleService 'gui'
    if ($stopped.outcome -eq 'stopped') {
      $started = Start-WhaleService 'gui'
      if ($started.outcome -eq 'started') { Remove-Item -LiteralPath $requestFiles -Force -ErrorAction Stop }
      $started
    } else {
      $stopped
      return
    }
  }
  foreach ($service in $WhaleAutoServices) { Start-WhaleService $service }
}
