# Multi-stage Dockerfile for Riftide Authoritative Server + Web Gateway (Epic 4D, #11)
FROM ubuntu:24.04 AS server-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake ninja-build ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY combat_core ./combat_core
COPY netcode ./netcode
COPY poses ./poses
RUN cmake -S netcode -B build/net -G Ninja -DCMAKE_BUILD_TYPE=Release -DCOMBAT_NET_TESTS=OFF && \
    cmake --build build/net --target combat_server

FROM node:22-bookworm-slim AS web-build
WORKDIR /src
COPY poses ./poses
COPY web ./web
RUN cd web && npm ci --no-audit --no-fund && npx tsx tools/pack_poses.ts && npx tsx tools/compile_map.ts && npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=server-build /src/build/net/combat_server /app/build/net/combat_server
COPY --from=web-build /src/web/dist /app/web/dist
COPY poses /app/poses
COPY web/public/maps /app/web/public/maps
COPY deploy/riftide-gateway.mjs deploy/start-online.sh /app/deploy/
RUN chmod +x /app/deploy/start-online.sh && mkdir -p /data
ENV DATA_DIR=/data PORT=8080 LOBBY_PORT=27015
EXPOSE 8080
VOLUME ["/data"]
CMD ["/app/deploy/start-online.sh"]
