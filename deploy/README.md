# Riftide Online Server Deployment & Operations (Epic 10, #24)

Run an authoritative Riftide cluster (`combat_server lobby --los-culling` + dynamically spawned `combat_server raid --los-culling` processes + static `web/dist` + `/api/*` telemetry/health/drain behind Caddy Auto-TLS).

## Quick Local / LAN Start

```bash
make net-build wasm poses map
cd web && npm run build && cd ..
chmod +x deploy/start-online.sh deploy/drain-deploy.sh deploy/backup.sh deploy/load-soak.mjs
./deploy/start-online.sh
```

Then open:
- `http://localhost:8080/` or `http://localhost:8080/?server=ws://localhost:8080/ws/lobby`

**Playtest default (2026-12-10): `LOS_CULLING=0`** in `start-online.sh`, Docker, and systemd. Every client gets full snapshots and hash-checked lockstep, so there are no culling desyncs, but a modified client can see everyone (a wallhack is accepted while playtesting). Set `LOS_CULLING=1` before any public or competitive run so non-teammate enemies outside `World::line_clear()`, `~14m` hearing radius, and Vision Flares plus unopened chests / unsearched corpse inventories are redacted server-side (`docs/gdd.md` §8.3).

With culling on, the raid host also runs every in-raid bot's brain itself and streams the bots' inputs (no client runs a brain on a world it only partly sees), stamps each spawn with the slot it took, and sends a per-peer **view hash** in place of the state hash, so a client that drifts asks for a snapshot at once instead of waiting for the 1 s culled resync.

## Production HTTPS/WSS (Docker Compose + Caddy Auto-TLS)

```bash
RIFTIDE_DOMAIN=play.yourdomain.com \
DRAIN_TOKEN="$(openssl rand -hex 32)" \
HEALTH_ALERT_WEBHOOK_URL=https://hooks.example.com/riftide \
  docker compose -f deploy/docker-compose.yml up -d --build
```

- **Gateway Health (`/healthz` and `/api/health`):** Returns JSON `{ ok, draining, lobbyUp, activeRaids, uptimeSec, rssMb, version, ... }`. Returns HTTP `200` when the lobby TCP port is reachable and not draining, or HTTP `503` otherwise. Emits `health_failed` / `health_recovered` webhooks when `HEALTH_ALERT_WEBHOOK_URL` is configured.
- **CORS & Origin Enforcement:** Set `ALLOWED_ORIGINS=https://play.yourdomain.com` (or `--allowed-origins`) to restrict both HTTP `/api/*` CORS and WebSocket `Upgrade` `Origin` headers.
- **Caddy Auto-TLS:** `deploy/Caddyfile` routes `/healthz`, `/ws/lobby*`, `/ws/raid/*` (streaming with disabled idle proxy timeouts), `/api/*`, and static SPA assets on ports `80`/`443` (`443/udp` for HTTP/3).

## Bare-Metal Hardened Systemd Deployment

1. Build or unpack a CI release artifact (`.github/workflows/deploy.yml`) into `/opt/riftide` (contains matched `build/net/combat_server`, `web/dist`, `web/public/maps`, `poses`, `deploy/`, `supabase/migrations/`).
2. Install the unit and data directory:
   ```bash
   sudo install -D -m 0644 deploy/systemd/riftide.service /etc/systemd/system/riftide.service
   sudo mkdir -p /var/lib/riftide /etc/riftide
   sudo systemctl daemon-reload && sudo systemctl enable --now riftide
   ```
3. Run Caddy on bare metal with `RIFTIDE_DOMAIN=play.yourdomain.com RIFTIDE_UPSTREAM=127.0.0.1:8080 caddy run --config deploy/Caddyfile`.

## Graceful Raid-Draining & Zero-Disruption Deploys

- `combat_server lobby` traps `SIGUSR1`: stops launching new raids (`{"refused":"server_draining"}`), keeps `reissue()` alive for disconnects in active raids, writes live status to `$DATA_DIR/state/lobby_status.json`, and exits `0` automatically once active `12–15m` raids reach `0`.
- `POST /api/drain` (authenticated with constant-time `Authorization: Bearer $DRAIN_TOKEN`; returns `503` if `DRAIN_TOKEN` is unset) marks `/healthz` draining (`503`) and sends `SIGUSR1` to the lobby process.
- Automated deploy helper:
  ```bash
  DRAIN_TOKEN=... DEPLOY_MODE=compose RUN_BACKUP=1 ./deploy/drain-deploy.sh
  ```

## Automated Backups & Retention

```bash
./deploy/backup.sh --data-dir /data --backup-dir /backups --retention-days 14 --max-backups 30
```

- Archives `/data` (`saves/`, `journal/`, `raids/`, `state/`, `telemetry/`, `recordings/`) into timestamped `.tar.gz`.
- When `DATABASE_URL` or `PGHOST` is set, runs `pg_dump --format=custom --no-owner --no-privileges`.
- Writes a `.sha256` manifest, optionally uploads to `S3_BUCKET`, and prunes old snapshots by age and count.

## Beta Telemetry, Player Feedback & Supabase Persistence

1. Apply migrations `supabase/migrations/20261209000001_riftide_auth_and_economy.sql` through `20261209000003_raid_telemetry_and_feedback.sql`.
2. Gateway endpoints backed by `deploy/telemetry-store.mjs`:
   - `POST /api/telemetry/client` — ingests client FPS bucket histograms (`lt30`, `f30_45`, `f45_55`, `f55_60`, `gt60`), `wsDisconnects`, `wsRejoins`, and queue/class context, writing `$DATA_DIR/telemetry/client-*.jsonl` and invoking `ingest_raid_telemetry`.
   - `POST /api/feedback` — accepts bug/balance/performance reports from `web/src/ui/feedbackModal.ts`, writing `$DATA_DIR/telemetry/feedback-*.jsonl` and invoking `submit_player_feedback`.

## Macro-Raid Concurrency Load Soak

```bash
cmake --build build/net --target combat_multi_soak -j"$(nproc)"
./build/net/combat_multi_soak --raids 10 --ticks 600 --los-culling
node deploy/load-soak.mjs --raids 10 --ticks 600
```

Runs 10 concurrent 12–15 player raids (`135` raiders across Solos & Trios + dungeon monsters = `800+` active actors) with server-side LOS culling active and verifies 60 Hz `p95 < 16.67ms`, zero packet leaks, and gateway telemetry ingestion throughput.
