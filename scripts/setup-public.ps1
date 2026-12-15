param(
  [switch]$SkipInstall,
  [switch]$SkipConsole
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Say([string]$m) { Write-Host "[setup] $m" }
Say "repository: $root"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js not found. Install Node.js 22+ first.' }
$ver = (& node -v).Trim()
if ($ver -match '^v(\d+)') {
  $major = [int]$Matches[1]
  if ($major -lt 22) { throw "Node.js 22+ required; found $ver" }
}
Say "node $ver"

$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if (-not $dsh) {
  Write-Host '[setup] WARNING: dsh command not found. Install DSH 0.3.x before starting the stack.' -ForegroundColor Yellow
} else {
  Say "dsh found: $(& dsh --version 2>$null)"
}

if (-not $SkipInstall) {
  Say 'installing root dependencies...'
  & npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
}

if (-not $SkipConsole) {
  $console = Join-Path $root 'tools\platform-console'
  if (Test-Path (Join-Path $console 'package.json')) {
    Say 'installing console dependencies...'
    & npm ci --prefix $console
    if ($LASTEXITCODE -ne 0) { throw 'console npm ci failed' }
    Say 'building console...'
    & npm run build --prefix $console
    if ($LASTEXITCODE -ne 0) { throw 'console build failed' }
  }
}

$cfg = Join-Path $root 'config.json'
if (-not (Test-Path -LiteralPath $cfg)) {
  Copy-Item -LiteralPath (Join-Path $root 'config.example.json') -Destination $cfg
  Say 'created config.json from config.example.json'
} else {
  Say 'config.json already exists (left untouched)'
}
New-Item -ItemType Directory -Force -Path (Join-Path $root 'data') | Out-Null

$envNames = 'WHALE_DEEPSEEK_API_KEY','WHALE_WECHAT_INBOUND_TOKEN'
foreach ($n in $envNames) {
  $v = [Environment]::GetEnvironmentVariable($n, 'Process')
  if (-not $v) { $v = [Environment]::GetEnvironmentVariable($n, 'User') }
  if ($v) { Say "${n}: set" } else { Write-Host "[setup] WARNING: $n is not set (set it in Windows User environment)." -ForegroundColor Yellow }
}

$profiles = 'web','whale-agent','whale-headless','whale-headless-task'
$profileRoot = Join-Path $env:USERPROFILE '.dsh\profiles'
$missing = @()
foreach ($p in $profiles) {
  if (-not (Test-Path (Join-Path $profileRoot "$p\cordis.patch.yml"))) { $missing += $p; Say "missing profile: $p" }
}
if ($missing.Count -gt 0) {
  Write-Host '[setup] WARNING: create the missing profiles using docs/PROFILES.md before npm start.' -ForegroundColor Yellow
}

Say 'done. Next:'
Write-Host '  1. edit config.json (persona.master.wxids, wechat.listen)'
Write-Host '  2. set WHALE_DEEPSEEK_API_KEY and WHALE_WECHAT_INBOUND_TOKEN'
Write-Host '  3. create profiles exactly as docs/PROFILES.md'
Write-Host '  4. npm start'
Write-Host '  5. npm run doctor'
Write-Host '  6. open http://127.0.0.1:3100'
if ($missing.Count -gt 0) { exit 2 }
