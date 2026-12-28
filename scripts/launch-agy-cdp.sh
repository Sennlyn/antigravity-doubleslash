#!/usr/bin/env bash
set -euo pipefail

# Antigravity macOS 零侵入 CDP 启动脚本
# 保持 /Applications/Antigravity.app 原封不动，仅通过启动参数在 127.0.0.1 开启本地调试端口。

PORT="${AGY_CDP_PORT:-9223}"
APP_PATH="${AGY_APP_PATH:-}"
RESTART_IF_RUNNING=0
AUTO_START_DAEMON=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

usage() {
  cat <<EOF
用法: ./scripts/launch-agy-cdp.sh [选项]

选项:
  -p, --port <port>     指定本地 CDP 端口 (默认: ${PORT}，仅绑定 127.0.0.1)
      --app <path>      指定 Antigravity.app 路径 (默认自动探测 /Applications 或 ~/Applications)
      --restart         若检测到 Antigravity 已在运行且未开启该端口，先请求优雅退出再重启
      --with-daemon     启动客户端后立即在前台启动 // 多选推荐器守护进程
  -h, --help            显示帮助信息
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -p|--port)
      PORT="$2"
      shift 2
      ;;
    --port=*)
      PORT="${1#*=}"
      shift
      ;;
    --app)
      APP_PATH="$2"
      shift 2
      ;;
    --app=*)
      APP_PATH="${1#*=}"
      shift
      ;;
    --restart)
      RESTART_IF_RUNNING=1
      shift
      ;;
    --with-daemon)
      AUTO_START_DAEMON=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[launch-agy-cdp] 未知参数: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "[launch-agy-cdp] 错误: 无效端口号 '${PORT}'。" >&2
  exit 1
fi

if [[ -z "$APP_PATH" ]]; then
  if [[ -d "/Applications/Antigravity.app" ]]; then
    APP_PATH="/Applications/Antigravity.app"
  elif [[ -d "${HOME}/Applications/Antigravity.app" ]]; then
    APP_PATH="${HOME}/Applications/Antigravity.app"
  else
    echo "[launch-agy-cdp] 未在 /Applications 或 ~/Applications 找到 Antigravity.app，请通过 --app 指定路径。" >&2
    exit 1
  fi
fi

if [[ ! -d "$APP_PATH" ]]; then
  echo "[launch-agy-cdp] 错误: 应用路径不存在: ${APP_PATH}" >&2
  exit 1
fi

check_cdp_ready() {
  curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1
}

if check_cdp_ready; then
  echo "[launch-agy-cdp] 端口 127.0.0.1:${PORT} 已就绪，直接复用现有调试端点。"
else
  if pgrep -f "${APP_PATH}/Contents/MacOS/Antigravity" >/dev/null 2>&1; then
    if [[ "$RESTART_IF_RUNNING" -eq 1 ]]; then
      echo "[launch-agy-cdp] 检测到已有 Antigravity 实例运行且未监听 ${PORT}，正在请求优雅退出…"
      osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
      for _ in {1..20}; do
        if ! pgrep -f "${APP_PATH}/Contents/MacOS/Antigravity" >/dev/null 2>&1; then
          break
        fi
        sleep 0.5
      done
    fi

    if pgrep -f "${APP_PATH}/Contents/MacOS/Antigravity" >/dev/null 2>&1; then
      echo "[launch-agy-cdp] 注意: Antigravity 当前已在运行，但未开启端口 ${PORT}。" >&2
      echo "  Electron 单实例锁会忽略新传入的启动参数。请先按 Cmd+Q 完全退出 Antigravity（或附带 --restart 参数重跑本脚本）。" >&2
      exit 1
    fi
  fi

  echo "[launch-agy-cdp] 正在启动 ${APP_PATH} (127.0.0.1:${PORT})…"
  open -a "$APP_PATH" --args \
    "--remote-debugging-port=${PORT}" \
    "--remote-debugging-address=127.0.0.1"

  echo "[launch-agy-cdp] 等待本地 CDP 端口就绪…"
  READY=0
  for _ in {1..30}; do
    if check_cdp_ready; then
      READY=1
      break
    fi
    sleep 0.5
  done

  if [[ "$READY" -ne 1 ]]; then
    echo "[launch-agy-cdp] 警告: 超时未检测到 127.0.0.1:${PORT} 响应，请运行 'node src/cli.mjs doctor --port ${PORT}' 排查。" >&2
    exit 1
  fi
  echo "[launch-agy-cdp] Antigravity CDP 已就绪 (127.0.0.1:${PORT})。"
fi

if [[ "$AUTO_START_DAEMON" -eq 1 ]]; then
  exec node "${REPO_ROOT}/src/cli.mjs" start --port "${PORT}"
else
  echo "下一步: 运行 'node src/cli.mjs start --port ${PORT}' 启动 // 多选推荐器。"
fi
