#!/usr/bin/env bash
# Zero-disruption graceful raid-draining deploy script (Epic 10, #24).
# 1. Optional pre-deploy backup via deploy/backup.sh
# 2. Triggers gateway drain (POST /api/drain -> SIGUSR1 to combat_server lobby)
# 3. Waits for active 12-15m raids to finish cleanly (activeRaids == 0 or lobby exits)
# 4. Restarts container/service and verifies /healthz returns HTTP 200
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

GATEWAY_URL="${GATEWAY_URL:-http://127.0.0.1:8080}"
DRAIN_TOKEN="${DRAIN_TOKEN:-}"
DEPLOY_MODE="${DEPLOY_MODE:-compose}" # compose | systemd | cmd | none
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_ROOT/deploy/docker-compose.yml}"
SYSTEMD_SERVICE="${SYSTEMD_SERVICE:-riftide.service}"
RESTART_CMD="${RESTART_CMD:-}"
MAX_DRAIN_WAIT_S="${MAX_DRAIN_WAIT_S:-960}"
POLL_INTERVAL_S="${POLL_INTERVAL_S:-3}"
RUN_BACKUP="${RUN_BACKUP:-0}"

if [[ -z "$DRAIN_TOKEN" ]]; then
  echo "[drain-deploy] DRAIN_TOKEN is required to call POST /api/drain" >&2
  exit 2
fi

if [[ "$RUN_BACKUP" == "1" ]]; then
  "$SCRIPT_DIR/backup.sh"
fi

echo "[drain-deploy] Requesting graceful drain on ${GATEWAY_URL}/api/drain..."
drain_resp="$(curl -fsS -X POST "${GATEWAY_URL%/}/api/drain" \
  -H "Authorization: Bearer ${DRAIN_TOKEN}" \
  -H "Content-Type: application/json" || true)"
if [[ -z "$drain_resp" ]]; then
  echo "[drain-deploy] Warning: drain endpoint unreachable; continuing if service is stopped."
else
  echo "[drain-deploy] Drain response: $drain_resp"
fi

deadline=$(( $(date +%s) + MAX_DRAIN_WAIT_S ))
while true; do
  health_json="$(curl -sS --max-time 3 "${GATEWAY_URL%/}/healthz" || true)"
  if [[ -z "$health_json" ]]; then
    echo "[drain-deploy] Gateway no longer reachable; active raids drained."
    break
  fi
  read -r active_raids lobby_up < <(node -e '
    try {
      const h = JSON.parse(process.argv[1]);
      console.log(`${Number(h.activeRaids ?? 0)} ${h.lobbyUp ? 1 : 0}`);
    } catch {
      console.log("0 0");
    }
  ' "$health_json")
  if [[ "$lobby_up" == "0" ]] || [[ "$active_raids" == "0" ]]; then
    echo "[drain-deploy] Drain complete (lobbyUp=$lobby_up activeRaids=$active_raids)."
    break
  fi
  if (( $(date +%s) >= deadline )); then
    echo "[drain-deploy] Timed out after ${MAX_DRAIN_WAIT_S}s waiting for $active_raids active raids" >&2
    exit 1
  fi
  echo "[drain-deploy] Waiting for $active_raids active raid(s) to finish..."
  sleep "$POLL_INTERVAL_S"
done

case "$DEPLOY_MODE" in
  compose)
    echo "[drain-deploy] Updating Docker Compose riftide service..."
    docker compose -f "$COMPOSE_FILE" up -d --no-deps riftide
    ;;
  systemd)
    echo "[drain-deploy] Restarting systemd unit $SYSTEMD_SERVICE..."
    systemctl restart "$SYSTEMD_SERVICE"
    ;;
  cmd)
    if [[ -z "$RESTART_CMD" ]]; then
      echo "[drain-deploy] DEPLOY_MODE=cmd requires RESTART_CMD" >&2
      exit 2
    fi
    bash -c "$RESTART_CMD"
    ;;
  none)
    echo "[drain-deploy] DEPLOY_MODE=none: skipping service restart."
    exit 0
    ;;
  *)
    echo "[drain-deploy] Unknown DEPLOY_MODE: $DEPLOY_MODE" >&2
    exit 2
    ;;
esac

echo "[drain-deploy] Waiting for /healthz HTTP 200..."
health_deadline=$(( $(date +%s) + 60 ))
until curl -fsS --max-time 3 "${GATEWAY_URL%/}/healthz" >/dev/null; do
  if (( $(date +%s) >= health_deadline )); then
    echo "[drain-deploy] Service did not become healthy within 60s" >&2
    exit 1
  fi
  sleep 2
done
echo "[drain-deploy] Deploy verified healthy!"
