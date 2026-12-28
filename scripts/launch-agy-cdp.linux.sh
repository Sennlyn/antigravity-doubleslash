#!/usr/bin/env bash
set -euo pipefail

# Linux 零侵入 CDP 启动脚本（扩展位）
PORT="${AGY_CDP_PORT:-9223}"
APP_BIN="${AGY_APP_PATH:-$(command -v antigravity || true)}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -z "$APP_BIN" ]]; then
  echo "[launch-agy-cdp] 未找到 antigravity 可执行文件，请通过 AGY_APP_PATH 指定路径。" >&2
  exit 1
fi

if curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1; then
  echo "[launch-agy-cdp] 端口 127.0.0.1:${PORT} 已就绪。"
else
  if pgrep -x "antigravity" >/dev/null 2>&1; then
    echo "[launch-agy-cdp] Antigravity 已在运行但未监听 ${PORT}，请先完全退出所有已有实例。" >&2
    exit 1
  fi
  nohup "$APP_BIN" --remote-debugging-port="${PORT}" --remote-debugging-address=127.0.0.1 >/dev/null 2>&1 &
  echo "[launch-agy-cdp] 已在后台启动 ${APP_BIN} (127.0.0.1:${PORT})。"
fi

echo "下一步: 运行 'node ${REPO_ROOT}/src/cli.mjs start --port ${PORT}' 启动 // 多选推荐器。"
