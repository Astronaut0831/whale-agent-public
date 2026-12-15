# Reload memory-server after code edits.
# GUI is intentionally NOT restarted here. It is supervised by adapter-watchdog:
# 3080 down -> shared lifecycle -> GUI comes back without manual start.
# ASCII-only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\reload-code.ps1 -Memory
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\reload-code.ps1 -Memory -Watch

param(
  [switch]$Memory,
  [switch]$Watch,
  [switch]$Quiet
)

$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $root 'data\reload-code.log'

function Write-Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -LiteralPath $log -Value $line -Encoding UTF8
  if (-not $Quiet) { Write-Output $msg }
}

function Restart-Memory {
  $manager = Join-Path $PSScriptRoot 'manage-services.ps1'
  $result = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $manager -Action restart -Service memory
  $code = $LASTEXITCODE
  Write-Log ("memory lifecycle: " + ($result -join ' '))
  return $code
}

function Get-Signature {
  $latest = [datetime]'2000-01-01'
  $count = 0
  foreach ($p in @('plugins', 'src')) {
    $dir = Join-Path $root $p
    if (Test-Path $dir) {
      Get-ChildItem $dir -Recurse -File -Include '*.js', '*.mjs', '*.json', '*.yml', '*.yaml' -ErrorAction SilentlyContinue | ForEach-Object {
        $count++
        if ($_.LastWriteTime -gt $latest) { $latest = $_.LastWriteTime }
      }
    }
  }
  $ms = Join-Path $root 'tools\memory-server.js'
  if (Test-Path $ms) {
    $count++
    $t = (Get-Item $ms).LastWriteTime
    if ($t -gt $latest) { $latest = $t }
  }
  return ('{0}|{1}' -f $latest.Ticks, $count)
}

if (-not $Watch) {
  $result = @(Restart-Memory)
  $result | Select-Object -SkipLast 1
  exit $result[-1]
}

Write-Log 'watch: start memory-only'
$last = Get-Signature
while ($true) {
  Start-Sleep -Seconds 3
  $now = Get-Signature
  if ($now -ne $last) {
    Write-Log 'watch: code change detected'
    Start-Sleep -Seconds 2
    $last = Get-Signature
    Restart-Memory | Select-Object -SkipLast 1
  }
}
