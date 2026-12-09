# Riftide Online Server Deployment (Epic 4D)

Run a live authoritative Riftide server (`combat_server lobby` + dynamically spawned `combat_server raid` processes + static `web/dist` behind HTTPS/WSS) with persistent saves, journals, and automatic bot-fill.

## Quick Local / LAN Start

```bash
make net-build wasm poses map
cd web && npm run build && cd ..
chmod +x deploy/start-online.sh
./deploy/start-online.sh
```

Then open:
- `http://localhost:8080/` (click **Online Squad** and connect to `ws://localhost:8080/ws/lobby`), or
- `http://localhost:8080/?server=ws://localhost:8080/ws/lobby`

Friends on your LAN or tunnel open the same URL, pick a callsign & class (`Swordmaster`, `Ranger`, `Mage`), invite each other into a squad, ready up, and raid together. Short queues automatically fill remaining teams with deterministic `combat_core` bot squads (`QUEUE_WAIT_S=8` by default via `combat_server lobby --queue-wait`, overriding `poses/net.json` -> `lobby.queue_wait_s`).

## Direct TLS (Self-Signed or Custom Certs)

```bash
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 365 -nodes -subj "/CN=localhost"
PORT=8443 TLS_CERT=./cert.pem TLS_KEY=./key.pem ./deploy/start-online.sh
```

## Production HTTPS/WSS (Docker Compose + Caddy Auto-TLS)

```bash
RIFTIDE_DOMAIN=play.yourdomain.com RIFTIDE_JOIN_CODE=OPTIONALCODE \
  docker compose -f deploy/docker-compose.yml up -d --build
```

- `deploy/Dockerfile` builds `combat_server`, `combat_core.js` / `combat_core.wasm` (Emscripten `7.0.3`), packed poses/maps, and `web/dist` in multi-stage builds and runs as non-root `node`.
- `riftide` exposes port `8080` only on the internal Compose network (`expose: "8080"`), binds `combat_server` to `BIND_HOST=127.0.0.1` behind `riftide-gateway.mjs`, and health-checks `/api/health` (returns `200` when the lobby TCP port is reachable, `503` otherwise; `/api/server-info` always returns `200` with `lobbyUp`).
- `caddy` waits for `riftide` (`condition: service_healthy`), serves ports `80`/`443` with automatic TLS, and proxies `/ws/lobby*`, `/ws/raid/*`, `/api/*`, and static assets to `{$RIFTIDE_UPSTREAM:riftide:8080}` (override `RIFTIDE_UPSTREAM=127.0.0.1:8080` when running Caddy on bare metal).
- Optionally set `ALLOWED_ORIGINS=https://play.yourdomain.com` (or `--allowed-origins`) on `riftide-gateway.mjs` to restrict WebSocket `Origin` headers.

Persistent saves (`saves/`), append-only journals (`journal/`), raid logs (`raids/`), market state (`state/`), and deterministic raid recordings (`recordings/`) live in the `riftide_data` volume (`/data`).

## Optional Supabase Auth & Authoritative Postgres Persistence

When Supabase environment variables are configured, `riftide-gateway.mjs` switches `/api/server-info` (`auth.mode = "supabase"`) to Supabase Auth + Postgres persistence while keeping `combat_server` authoritative over all gameplay, economy, and combat:

1. Apply `supabase/migrations/20261209000001_riftide_auth_and_economy.sql` to your Supabase project (or run `supabase db push` using `supabase/config.toml`).
2. Set the optional environment variables on the gateway / Compose environment:
   - `SUPABASE_URL`: Project URL (e.g. `https://<ref>.supabase.co`)
   - `SUPABASE_ANON_KEY`: Public anon key exposed via `/api/server-info` (`auth.supabaseAnonKey`)
   - `SUPABASE_SERVICE_ROLE_KEY`: Server-only key used by `deploy/supabase-store.mjs` to invoke `claim_callsign_for_user`, `sync_authoritative_save`, `ingest_raid_result`, and `economy_ledger` inserts
   - `SUPABASE_JWT_SECRET`: Optional HS256 JWT secret (asymmetric `ES256`/`RS256` tokens are verified automatically via `${SUPABASE_URL}/auth/v1/.well-known/jwks.json` or `SUPABASE_JWKS_URL`)
   - `GAME_TOKEN_SECRET`: Secret used to derive deterministic `combat_server` lobby bearer tokens (`POST /api/auth/session`). If omitted, the gateway persists a generated 32-byte hex secret at `$DATA_DIR/state/game_token_secret`.

Clients authenticate with Supabase Auth, then call `POST /api/auth/session` with `Authorization: Bearer <supabase_jwt>` and `{ "callsign": "<name>" }` to claim their callsign and receive a `lobbyToken` for `/ws/lobby`.
