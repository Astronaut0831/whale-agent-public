# Shared Windows runtime contract. Sourcing this file does not start services.
$WhaleAdapterHealthUrl = 'http://127.0.0.1:8788/healthz'
$WhaleConsoleHealthUrl = 'http://127.0.0.1:3100/api/health'

function Test-WhaleHttpHealth([string]$Url, [int]$TimeoutSec = 3) {
  try {
    $response = Invoke-WebRequest $Url -UseBasicParsing -TimeoutSec $TimeoutSec -ErrorAction Stop
    return ($response.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Initialize-WhaleRuntimeEnvironment {
  $names = @(
    'WHALE_CFFF_API_KEY',
    'WHALE_DEEPSEEK_API_KEY',
    'WHALE_CONFLICT_JUDGE_API_KEY',
    'WHALE_VISION_API_KEY',
    'WHALE_WECHAT_INBOUND_TOKEN',
    'WHALE_DOUYIN_INBOUND_TOKEN',
    'DEEPSEEK_API_KEY',
    'QQ_BRIDGE_ROOT'
  )
  foreach ($name in $names) {
    if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
      $value = [Environment]::GetEnvironmentVariable($name, 'User')
      if ($value) { Set-Item -Path ("Env:" + $name) -Value $value }
    }
  }
  if ($env:WHALE_DEEPSEEK_API_KEY) {
    $env:DEEPSEEK_API_KEY = $env:WHALE_DEEPSEEK_API_KEY
  }
}
