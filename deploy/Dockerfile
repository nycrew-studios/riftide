# Multi-stage Dockerfile for Riftide Authoritative Server + WASM + Web Gateway (Epic 10, #24)
FROM ubuntu:24.04 AS server-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake ninja-build ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY combat_core ./combat_core
COPY netcode ./netcode
COPY poses ./poses
RUN cmake -S netcode -B build/net -G Ninja -DCMAKE_BUILD_TYPE=Release -DCOMBAT_NET_TESTS=OFF && \
    cmake --build build/net --target combat_server combat_multi_soak -j"$(nproc)"

FROM ubuntu:24.04 AS wasm-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake ninja-build python3 git xz-utils ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/emscripten-core/emsdk.git /opt/emsdk && \
    /opt/emsdk/emsdk install 7.0.3 && \
    /opt/emsdk/emsdk activate 7.0.3
WORKDIR /src
COPY combat_core ./combat_core
COPY netcode ./netcode
COPY wasm ./wasm
RUN bash -c 'source /opt/emsdk/emsdk_env.sh && emcmake cmake -S wasm -B build/wasm -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build build/wasm -j"$(nproc)"'

FROM node:22-bookworm-slim AS web-build
WORKDIR /src
COPY poses ./poses
COPY web ./web
COPY --from=wasm-build /src/build/wasm/combat_core.js /src/build/wasm/combat_core.wasm /src/web/public/wasm/
RUN cd web && npm ci --no-audit --no-fund && npx tsx tools/pack_poses.ts && npx tsx tools/compile_map.ts && npm run build

FROM node:22-bookworm-slim AS runtime
ARG RIFTIDE_VERSION=dev
WORKDIR /app
COPY --from=server-build /src/build/net/combat_server /app/build/net/combat_server
COPY --from=server-build /src/build/net/combat_multi_soak /app/build/net/combat_multi_soak
COPY --from=web-build /src/web/dist /app/web/dist
COPY poses /app/poses
COPY --from=web-build /src/web/public/maps /app/web/public/maps
COPY deploy/phase1-contract.mjs deploy/riftide-gateway.mjs deploy/telemetry-store.mjs \
     deploy/supabase-jwt.mjs deploy/supabase-store.mjs deploy/start-online.sh \
     deploy/drain-deploy.sh deploy/backup.sh /app/deploy/
RUN chmod +x /app/deploy/start-online.sh /app/deploy/drain-deploy.sh /app/deploy/backup.sh && \
    mkdir -p /data && chown -R node:node /app /data
USER node
ENV DATA_DIR=/data PORT=8080 LOBBY_PORT=27015 BIND_HOST=127.0.0.1 LOS_CULLING=1 RIFTIDE_VERSION=${RIFTIDE_VERSION}
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["/app/deploy/start-online.sh"]
