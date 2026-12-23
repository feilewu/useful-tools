#!/usr/bin/env bash
set -euo pipefail
umask 077

# 通用环境变量；可在 systemd unit 或 shell 中覆盖。
HOME="${HOME:-$(getent passwd "$(id -un)" | cut -d: -f6)}"
export HOME

DSH_HOME="${DSH_HOME:-$HOME/.dsh-native}"
STATE_DIR="${DSH_STATE_DIR:-$HOME/.local/state/dsh-native}"
WORK_DIR="${DSH_WORK_DIR:-$HOME/dsh-native-workspace}"
HELPER_DIR="${DSH_HELPER_DIR:-$HOME/dsh-native-helper}"
DSH_PROFILE="${DSH_PROFILE:-web}"
DSH_HOST="${DSH_HOST:-127.0.0.1}"
DSH_PORT="${DSH_PORT:-3179}"
PROXY_HOST="${PROXY_HOST:-127.0.0.1}"
PROXY_PORT="${PROXY_PORT:-3180}"
DSH_PUBLIC_URL="${DSH_PUBLIC_URL:-https://dsh.example.com}"
DSH_TRUSTED_HOST="${DSH_TRUSTED_HOST:-dsh.example.com}"
DSH_VERSION="${DSH_VERSION:-0.3.0-rc.4}"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
DSH_BIN="${DSH_BIN:-$(command -v dsh || true)}"

if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "[dsh-native] NODE_BIN 不可执行: ${NODE_BIN:-<empty>}" >&2
  exit 1
fi
if [ -z "$DSH_BIN" ] || [ ! -x "$DSH_BIN" ]; then
  echo "[dsh-native] DSH_BIN 不可执行: ${DSH_BIN:-<empty>}" >&2
  exit 1
fi

export HOME
export DSH_HOME
export PATH="$(dirname "$NODE_BIN"):$PATH"
export DSH_PORT PROXY_PORT PROXY_HOST DSH_VERSION

LOG_FILE="$STATE_DIR/dsh-web.log"
TOKEN_FILE="$STATE_DIR/launch-token"

mkdir -p "$STATE_DIR" "$WORK_DIR"
cd "$WORK_DIR"

DSH_PID=""
HELPER_PID=""

cleanup() {
  trap - TERM INT EXIT
  if [ -n "${HELPER_PID:-}" ] && kill -0 "$HELPER_PID" 2>/dev/null; then
    kill "$HELPER_PID" 2>/dev/null || true
    wait "$HELPER_PID" 2>/dev/null || true
  fi
  if [ -n "${DSH_PID:-}" ] && kill -0 "$DSH_PID" 2>/dev/null; then
    kill "$DSH_PID" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$DSH_PID" 2>/dev/null || break
      sleep 0.2
    done
    if kill -0 "$DSH_PID" 2>/dev/null; then
      kill -9 "$DSH_PID" 2>/dev/null || true
    fi
    wait "$DSH_PID" 2>/dev/null || true
  fi
}
trap cleanup TERM INT EXIT

# 每次启动截断日志并清除旧 token 文件，避免旧会话凭据残留。
: > "$LOG_FILE"
chmod 600 "$LOG_FILE"
rm -f "$TOKEN_FILE"

echo "[dsh-native] starting dsh web at $(date -Is)" >> "$LOG_FILE"

"$NODE_BIN" "$DSH_BIN" --profile "$DSH_PROFILE" \
  --host "$DSH_HOST" \
  --port "$DSH_PORT" \
  --no-open \
  --public-url "$DSH_PUBLIC_URL" \
  --trusted-host "$DSH_TRUSTED_HOST" \
  >> "$LOG_FILE" 2>&1 &
DSH_PID=$!

# 等待 DSH 端口就绪并捕获 launch token（最多约 60 秒）。
READY=0
for _ in $(seq 1 120); do
  if ! kill -0 "$DSH_PID" 2>/dev/null; then
    echo "[dsh-native] dsh web exited during startup" >> "$LOG_FILE"
    wait "$DSH_PID" || true
    exit 1
  fi
  PORT_OK=0
  if (exec 3<>"/dev/tcp/$DSH_HOST/$DSH_PORT") 2>/dev/null; then
    PORT_OK=1
  fi
  TOKEN_OK=0
  if grep -Eq 'token[=:][A-Za-z0-9._~-]{16,}' "$LOG_FILE" 2>/dev/null; then
    TOKEN_OK=1
  fi
  if [ "$PORT_OK" = 1 ] && [ "$TOKEN_OK" = 1 ]; then
    READY=1
    break
  fi
  sleep 0.5
done

if [ "$READY" != 1 ]; then
  echo "[dsh-native] warning: dsh may not be ready yet; starting helper anyway" >> "$LOG_FILE"
fi

export DSH_WEB_LOG="$LOG_FILE"
export DSH_TOKEN_FILE_AUTO="$TOKEN_FILE"

echo "[dsh-native] starting native helper at $(date -Is)" >> "$LOG_FILE"
"$NODE_BIN" "$HELPER_DIR/index.js" >> "$LOG_FILE" 2>&1 &
HELPER_PID=$!

while kill -0 "$DSH_PID" 2>/dev/null && kill -0 "$HELPER_PID" 2>/dev/null; do
  sleep 2
done

echo "[dsh-native] one of the child processes exited; shutting down" >> "$LOG_FILE"
exit 1
