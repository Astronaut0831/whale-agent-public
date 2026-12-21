# No live mutex, process enumeration, launches or network.
$ErrorActionPreference = 'Stop'
foreach ($file in 'manage-services.ps1','p4-healthcheck.ps1','adapter-watchdog.ps1','run-managed-service.ps1') {
  $errors = $null
  $null = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $file), [ref]$null, [ref]$errors)
  if ($errors) { throw $errors[0] }
}
. (Join-Path $PSScriptRoot 'service-lifecycle.ps1')
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('whale-ops-' + [guid]::NewGuid().ToString('N'))
$WhaleServiceRoot = $fixture
$WhaleServiceData = Join-Path $fixture 'data'
$WhaleHostScript = Join-Path $fixture 'tools\run-managed-service.ps1'
$env:QQ_BRIDGE_ROOT = Join-Path $fixture 'qq'
$env:DEEPSEEK_API_KEY = 'fixture'
$script:table = @()
$script:nextId = 500000
$script:stops = @()
function Assert-Policy($Condition, $Message) { if (-not $Condition) { throw $Message } }
$savedHost = $env:CONSOLE_HOST
try {
  $env:CONSOLE_HOST = ''
  Assert-Policy (-not (Test-WhaleListenerAddress console '100.80.0.1')) 'private proxy is not the console'
  foreach ($address in '127.0.0.1','0.0.0.0','::') {
    Assert-Policy (Test-WhaleListenerAddress console $address) 'local bind collision'
  }
  Assert-Policy (Test-WhaleListenerAddress adapter '100.80.0.1') 'other services unchanged'
  $env:CONSOLE_HOST = '0.0.0.0'
  Assert-Policy (Test-WhaleListenerAddress console '100.80.0.1') 'custom bind remains conservative'
} finally { $env:CONSOLE_HOST = $savedHost }
function Get-WhaleProcessTable { $script:table }
function Get-WhaleListener($Port) { $script:busyPort -eq $Port }
function Start-WhaleDesktop {}
function New-FakeProcess($Name, $Line, $Parent = 0) {
  $script:nextId++
  [pscustomobject]@{ Name=$Name; CommandLine=$Line; ProcessId=$script:nextId; ParentProcessId=$Parent; CreationDate=$script:nextId }
}
function Start-WhaleManagedProcess($Service) {
  $item = New-FakeProcess 'powershell.exe' ('powershell.exe -File "' + $WhaleHostScript + '" -Service ' + $Service)
  $script:table += $item
  $item.ProcessId
}
function Stop-WhaleProcess($Process, $Tree) {
  if ($script:checkPause) { Assert-Policy (Test-WhaleStopped 'stack') 'stop before pause' }
  $script:stops += @{ line=$Process.CommandLine; tree=$Tree }
  $script:table = @($script:table | Where-Object ProcessId -ne $Process.ProcessId)
}
try {
  foreach ($rel in 'qq\src\adapter-transport.js','tools\platform-console\dist\index.html') {
    $null = New-Item -Type File -Path (Join-Path $fixture $rel) -Force
  }
  $first = Invoke-WhaleLifecycleCommand start-stack -Automatic
  Assert-Policy ($first.ok -and $table.Count -eq 1 -and $first.services[0].service -eq 'watchdog') 'scheduler owns only watchdog'
  $null = Invoke-WhaleRecovery
  $second = Invoke-WhaleLifecycleCommand start-stack
  Assert-Policy ($second.ok -and $table.Count -eq 8 -and $nextId -eq 500008) 'duplicate service'
  $bridge = (Get-WhaleServiceProcesses 'wechat-bridge' $table).Owned[0]
  $py = New-FakeProcess 'py.exe' 'py -3' $bridge.ProcessId
  $child = New-FakeProcess 'python.exe' 'python examples\wechatauto_bridge.py' $py.ProcessId
  $state = Get-WhaleServiceState 'wechat-bridge' ($table + $child + $py)
  Assert-Policy ($child.ProcessId -in $state.verifiedPids -and !$state.unowned.Count) 'missing grandchild'
  $child.CreationDate = 1
  $state = Get-WhaleServiceState 'wechat-bridge' ($table + $child + $py)
  Assert-Policy ($state.unowned.Count -eq 1) 'recycled parent PID'
  foreach ($role in 'wechat-bridge','qq-transport') {
    Assert-Policy (Invoke-WhaleLifecycleCommand stop $role).ok 'bridge stop'
    Assert-Policy (!(Invoke-WhaleLifecycleCommand restart $role).ok) 'restart bypassed pause'
  }
  $null = Invoke-WhaleRecovery
  Assert-Policy ($table.Count -eq 6) 'watchdog revived paused bridge'
  $script:table += New-FakeProcess 'powershell.exe' "powershell -File $fixture\tools\gui-supervisor.ps1"
  Assert-Policy (Invoke-WhaleLifecycleCommand status).legacyGuiSupervisor 'legacy supervisor not visible'
  $null = New-Item -Type File -Path (Join-Path $WhaleServiceData 'gui-reload-request')
  $null = Invoke-WhaleRecovery
  Assert-Policy (@(Get-WhaleGuiRequests).Count -eq 1) 'old supervisor conflict'
  $script:stops = @()
  $script:checkPause = $true
  $stop = Invoke-WhaleLifecycleCommand stop-stack
  Assert-Policy ($stop.ok -and !$table.Count -and $stops[0].line -match 'watchdog' -and $stops[1].line -match 'gui-supervisor' -and !$stops[0].tree -and !$stops[1].tree) 'supervisor shutdown order'
  $script:checkPause = $false
  $null = Invoke-WhaleRecovery
  $scheduled = Invoke-WhaleLifecycleCommand start-stack -Automatic
  Assert-Policy ($scheduled.outcome -eq 'paused' -and !$table.Count -and !(Invoke-WhaleLifecycleCommand start 'wechat-bridge').ok) 'global pause bypass'
  $null = Invoke-WhaleLifecycleCommand start-stack
  Assert-Policy ($table.Count -eq 6 -and !(Test-WhaleStopped 'stack') -and !@(Get-WhaleGuiRequests).Count) 'resume lost stop intent or GUI request'
  Assert-Policy ((Invoke-WhaleLifecycleCommand start 'wechat-bridge').ok -and (Test-WhaleStopped 'qq-transport')) 'cross-platform resume'
  $null = Invoke-WhaleLifecycleCommand stop-stack
  $real = New-FakeProcess 'node.exe' ('"C:\Program Files\node.exe" "' + $fixture + '\tools\platform-console\server.mjs"')
  $other = New-FakeProcess 'node.exe' ('node C:\other\inspect.js "' + $fixture + '\tools\platform-console\server.mjs"')
  $echo = New-FakeProcess 'cmd.exe' 'cmd.exe /c echo dsh --profile web --port 3080'
  Assert-Policy ((Get-WhaleServiceProcesses console @($real,$other)).Owned.Count -eq 1) 'script argument identity'
  Assert-Policy (!(Get-WhaleServiceProcesses gui @($echo)).Owned.Count) 'echo was classified as GUI'
  $real.CreationDate = [datetime]::UtcNow
  $expectedStart = ([datetimeoffset]$real.CreationDate).ToUnixTimeMilliseconds()
  Assert-Policy ((Get-WhaleServiceState console @($real)).startedAt -eq $expectedStart) 'creation timestamp'
  $legacy = New-FakeProcess 'cmd.exe' 'cmd.exe /d /c dsh --profile web --port 3080 --no-open'
  $agent = New-FakeProcess 'node.exe' 'node "C:\npm\node_modules\dsh\lib\bin.js" --profile whale-agent'
  Assert-Policy ((Get-WhaleServiceProcesses gui @($legacy,$agent)).Owned.Count -eq 1) 'legacy GUI'
  $shorthand = New-FakeProcess 'node.exe' 'node "C:\npm\node_modules\dsh\lib\bin.js" web'
  Assert-Policy ((Get-WhaleServiceProcesses gui @($shorthand)).Owned.Count -eq 1) 'shorthand GUI'
  Assert-Policy ((Get-WhaleServiceProcesses adapter @($legacy,$agent)).Owned.Count -eq 1) 'legacy adapter'
  $script:busyPort = 3080
  $script:table += New-FakeProcess 'node.exe' 'node src\adapter-transport.js'
  $script:table += New-FakeProcess 'powershell.exe' 'powershell -File C:\other\tools\run-managed-service.ps1 -Service console'
  $script:stops = @()
  $stop = Invoke-WhaleLifecycleCommand stop-stack
  Assert-Policy (!$stop.ok -and !$stops.Count -and @($stop.services | Where-Object outcome -eq remaining).Count -eq 2) 'unsafe takeover'
  Set-WhaleStopped stack $false
  Assert-Policy ((Start-WhaleService gui).outcome -eq 'occupied') 'accepted unknown listener'
  Assert-Policy (!(Invoke-WhaleLifecycleCommand start 'qq-transport').ok -and (Test-WhaleStopped 'qq-transport')) 'unknown process cleared pause'
  # Two separate runspaces contend on a private mutex and a shared fake PID file.
  $source = Join-Path $PSScriptRoot 'service-lifecycle.ps1'
  $race = {
    param($Source, $Fixture)
    $ErrorActionPreference = 'Stop'
    . $Source
    $WhaleLifecycleMutex = Split-Path $Fixture -Leaf
    $WhaleServiceData = $Fixture
    $record = Join-Path $Fixture 'launch.txt'
    function Get-WhaleProcessTable {
      if (Test-Path -LiteralPath $record) {
        [pscustomobject]@{ Name='powershell.exe'; CommandLine="powershell -File $WhaleHostScript -Service watchdog"; ProcessId=500000 }
      }
    }
    function Start-WhaleManagedProcess($Service) {
      Start-Sleep -Milliseconds 200
      Add-Content -LiteralPath $record -Value $Service
      500000
    }
    Invoke-WhaleLifecycleLock { Start-WhaleService watchdog }
  }
  $jobs = foreach ($n in 1,2) {
    $ps = [PowerShell]::Create()
    $null = $ps.AddScript($race).AddArgument($source).AddArgument($fixture)
    @{ shell = $ps; handle = $ps.BeginInvoke() }
  }
  foreach ($job in $jobs) {
    try { $null = $job.shell.EndInvoke($job.handle) } finally { $job.shell.Dispose() }
  }
  Assert-Policy (@(Get-Content (Join-Path $fixture 'launch.txt')).Count -eq 1) 'concurrent duplicate'
  Write-Output 'Lifecycle isolation checks passed'
} finally {
  $resolved = (Resolve-Path -LiteralPath $fixture).Path
  if ($resolved -eq $fixture -and (Split-Path $resolved -Leaf) -match '^whale-ops-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
