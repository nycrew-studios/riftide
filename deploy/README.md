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

Persistent saves (`saves/`), append-only journals (`journal/`), raid logs (`raids/`), market state (`state/`), and deterministic raid recordings (`recordings/`) live in the `riftide_data` volume (`/data`).
