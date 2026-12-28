# Windows PowerShell 零侵入 CDP 启动脚本（扩展位）
param(
  [int]$Port = $(if ($env:AGY_CDP_PORT) { [int]$env:AGY_CDP_PORT } else { 9223 }),
  [string]$AppPath = $env:AGY_APP_PATH,
  [switch]$WithDaemon
)

$ErrorActionPreference = "Stop"

if (-not $AppPath) {
  $candidates = @(
    Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"
    Join-Path $env:ProgramFiles "Antigravity\Antigravity.exe"
  )
  $AppPath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (-not $AppPath -or -not (Test-Path $AppPath)) {
  Write-Error "[launch-agy-cdp] 未找到 Antigravity.exe，请通过 -AppPath 指定安装路径。"
  exit 1
}

$running = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue
if ($running) {
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 1 | Out-Null
    Write-Host "[launch-agy-cdp] 端口 127.0.0.1:$Port 已就绪。"
  } catch {
    Write-Error "[launch-agy-cdp] Antigravity 已在运行但未开启端口 $Port。请先完全退出已有实例后再运行本脚本。"
    exit 1
  }
} else {
  Write-Host "[launch-agy-cdp] 正在启动 $AppPath (127.0.0.1:$Port)…"
  Start-Process -FilePath $AppPath -ArgumentList "--remote-debugging-port=$Port", "--remote-debugging-address=127.0.0.1"
}

if ($WithDaemon) {
  $repoRoot = Split-Path -Parent $PSScriptRoot
  & node (Join-Path $repoRoot "src\cli.mjs") start --port $Port
} else {
  Write-Host "下一步: 运行 'node src/cli.mjs start --port $Port' 启动 // 多选推荐器。"
}
