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
BIND_HOST="${BIND_HOST:-127.0.0.1}"
PORT="${PORT:-8080}"
SERVER_BIN="${SERVER_BIN:-$REPO_ROOT/build/net/combat_server}"
JOIN_CODE="${JOIN_CODE:-}"
QUEUE_WAIT_S="${QUEUE_WAIT_S:-8}"
DEV_MODE="${DEV_MODE:-0}"
# Off during playtests (2026-12-10): full snapshots, hash-checked lockstep. Set LOS_CULLING=1 to redact again.
LOS_CULLING="${LOS_CULLING:-0}"

if [[ ! -x "$SERVER_BIN" ]]; then
  echo "[riftide] Building combat_server..."
  make -C "$REPO_ROOT" net-build
fi

if [[ ! -f "$REPO_ROOT/web/dist/index.html" ]]; then
  echo "[riftide] Building web/dist..."
  (cd "$REPO_ROOT/web" && npm run build)
fi

mkdir -p "$DATA_DIR/saves" "$DATA_DIR/journal" "$DATA_DIR/raids" "$DATA_DIR/recordings" "$DATA_DIR/rosters" "$DATA_DIR/state" "$DATA_DIR/telemetry"

LOBBY_ARGS=(
  lobby
  --transport ws
  --port "$LOBBY_PORT"
  --saves "$DATA_DIR/saves"
  --poses "$REPO_ROOT/poses"
  --queue-wait "$QUEUE_WAIT_S"
  --bind "$BIND_HOST"
)
if [[ "$LOS_CULLING" == "1" ]]; then
  LOBBY_ARGS+=(--los-culling)
fi
if [[ -n "$JOIN_CODE" ]]; then
  LOBBY_ARGS+=(--join-code "$JOIN_CODE")
fi
if [[ "$DEV_MODE" == "1" ]]; then
  LOBBY_ARGS+=(--mode developer)
fi

LOBBY_PID=""
GATEWAY_PID=""
STOPPING=0

cleanup() {
  trap - EXIT INT TERM USR1
  echo "[riftide] Shutting down..."
  rm -f "$DATA_DIR/state/lobby.pid"
  if [[ -n "$GATEWAY_PID" || -n "$LOBBY_PID" ]]; then
    kill -TERM ${GATEWAY_PID:+"$GATEWAY_PID"} ${LOBBY_PID:+"$LOBBY_PID"} 2>/dev/null || true
    wait ${GATEWAY_PID:+"$GATEWAY_PID"} ${LOBBY_PID:+"$LOBBY_PID"} 2>/dev/null || true
  fi
}

on_signal() {
  STOPPING=1
  cleanup
  exit 0
}

on_drain() {
  if [[ -n "$LOBBY_PID" ]] && kill -0 "$LOBBY_PID" 2>/dev/null; then
    echo "[riftide] Forwarding SIGUSR1 drain signal to combat_server lobby (pid=$LOBBY_PID)..."
    kill -USR1 "$LOBBY_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT
trap on_signal INT TERM
trap on_drain USR1

echo "[riftide] Starting combat_server lobby (WebSocket, los_culling=$LOS_CULLING) on $BIND_HOST:$LOBBY_PORT (data=$DATA_DIR)..."
(cd "$DATA_DIR" && exec "$SERVER_BIN" "${LOBBY_ARGS[@]}") &
LOBBY_PID=$!
echo "$LOBBY_PID" > "$DATA_DIR/state/lobby.pid"

sleep 0.4
if ! kill -0 "$LOBBY_PID" 2>/dev/null; then
  echo "[riftide] combat_server lobby failed to start" >&2
  exit 1
fi

GATEWAY_LOBBY_HOST="127.0.0.1"
if [[ "$BIND_HOST" != "0.0.0.0" && "$BIND_HOST" != "::" ]]; then
  GATEWAY_LOBBY_HOST="$BIND_HOST"
fi

echo "[riftide] Starting riftide-gateway on :$PORT..."
node "$REPO_ROOT/deploy/riftide-gateway.mjs" \
  --port "$PORT" \
  --lobby-host "$GATEWAY_LOBBY_HOST" \
  --lobby-port "$LOBBY_PORT" \
  --lobby-pid "$LOBBY_PID" \
  --data-dir "$DATA_DIR" \
  --dist "$REPO_ROOT/web/dist" &
GATEWAY_PID=$!

echo "[riftide] LIVE! Share URL: http://localhost:$PORT/?server=ws://localhost:$PORT/ws/lobby"
while true; do
  if ! kill -0 "$LOBBY_PID" 2>/dev/null; then
    wait "$LOBBY_PID" || rc=$?
    exit "${rc:-0}"
  fi
  if ! kill -0 "$GATEWAY_PID" 2>/dev/null; then
    wait "$GATEWAY_PID" || rc=$?
    exit "${rc:-1}"
  fi
  sleep 1
done
