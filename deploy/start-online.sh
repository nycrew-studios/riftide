#!/usr/bin/env bash
# Reproducible one-command launcher for Riftide Online (combat_server WS lobby + raid spawner + web gateway).
# Usage:
#   ./deploy/start-online.sh                         # Local HTTP/WS on :8080 (auto bot-fill, persistent ./data)
#   PORT=8443 TLS_CERT=cert.pem TLS_KEY=key.pem ./deploy/start-online.sh
#   JOIN_CODE=RIFT2026 QUEUE_WAIT_S=15 ./deploy/start-online.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$REPO_ROOT/data}"
LOBBY_PORT="${LOBBY_PORT:-27015}"
PORT="${PORT:-8080}"
SERVER_BIN="${SERVER_BIN:-$REPO_ROOT/build/net/combat_server}"
JOIN_CODE="${JOIN_CODE:-}"
QUEUE_WAIT_S="${QUEUE_WAIT_S:-8}"
DEV_MODE="${DEV_MODE:-0}"

if [[ ! -x "$SERVER_BIN" ]]; then
  echo "[riftide] Building combat_server..."
  make -C "$REPO_ROOT" net-build
fi

if [[ ! -f "$REPO_ROOT/web/dist/index.html" ]]; then
  echo "[riftide] Building web/dist..."
  (cd "$REPO_ROOT/web" && npm run build)
fi

mkdir -p "$DATA_DIR/saves" "$DATA_DIR/journal" "$DATA_DIR/raids" "$DATA_DIR/recordings" "$DATA_DIR/rosters" "$DATA_DIR/state"

LOBBY_ARGS=(
  lobby
  --transport ws
  --port "$LOBBY_PORT"
  --saves "$DATA_DIR/saves"
  --poses "$REPO_ROOT/poses"
  --queue-wait "$QUEUE_WAIT_S"
)
if [[ -n "$JOIN_CODE" ]]; then
  LOBBY_ARGS+=(--join-code "$JOIN_CODE")
fi
if [[ "$DEV_MODE" == "1" ]]; then
  LOBBY_ARGS+=(--mode developer)
fi

cleanup() {
  echo "[riftide] Shutting down..."
  kill 0 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "[riftide] Starting combat_server lobby (WebSocket) on 127.0.0.1:$LOBBY_PORT (data=$DATA_DIR)..."
(cd "$DATA_DIR" && exec "$SERVER_BIN" "${LOBBY_ARGS[@]}") &
LOBBY_PID=$!

sleep 0.4
if ! kill -0 "$LOBBY_PID" 2>/dev/null; then
  echo "[riftide] combat_server lobby failed to start" >&2
  exit 1
fi

echo "[riftide] Starting riftide-gateway on :$PORT..."
node "$REPO_ROOT/deploy/riftide-gateway.mjs" \
  --port "$PORT" \
  --lobby-port "$LOBBY_PORT" \
  --dist "$REPO_ROOT/web/dist" &
GATEWAY_PID=$!

echo "[riftide] LIVE! Share URL: http://localhost:$PORT/?server=ws://localhost:$PORT/ws/lobby"
wait "$LOBBY_PID" "$GATEWAY_PID"
