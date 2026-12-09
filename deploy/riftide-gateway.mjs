#!/usr/bin/env node
/**
 * Riftide HTTPS/WSS & Static Gateway (Epic 4D, #11)
 *
 * Zero-dependency Node.js server that:
 *   1. Serves built static web client files from web/dist/
 *   2. Proxies WebSocket upgrades:
 *        - /ws/lobby        -> 127.0.0.1:<LOBBY_PORT>  (combat_server lobby --transport ws)
 *        - /ws/raid/<port>  -> 127.0.0.1:<port>        (combat_server raid --transport ws, validated in raid_ports range)
 *   3. Supports direct TLS/HTTPS/WSS (--tls-cert + --tls-key) or plain HTTP/WS behind Caddy/Nginx.
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const cfg = {
    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 8080),
    lobbyHost: process.env.LOBBY_HOST || '127.0.0.1',
    lobbyPort: Number(process.env.LOBBY_PORT || 27015),
    raidPortMin: Number(process.env.RAID_PORT_MIN || 27016),
    raidPortMax: Number(process.env.RAID_PORT_MAX || 27031),
    distDir: process.env.DIST_DIR || path.join(REPO_ROOT, 'web/dist'),
    tlsCert: process.env.TLS_CERT || '',
    tlsKey: process.env.TLS_KEY || '',
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--host' && v) { cfg.host = v; i++; }
    else if (k === '--port' && v) { cfg.port = Number(v); i++; }
    else if (k === '--lobby-host' && v) { cfg.lobbyHost = v; i++; }
    else if (k === '--lobby-port' && v) { cfg.lobbyPort = Number(v); i++; }
    else if (k === '--raid-port-min' && v) { cfg.raidPortMin = Number(v); i++; }
    else if (k === '--raid-port-max' && v) { cfg.raidPortMax = Number(v); i++; }
    else if (k === '--dist' && v) { cfg.distDir = path.resolve(v); i++; }
    else if (k === '--tls-cert' && v) { cfg.tlsCert = v; i++; }
    else if (k === '--tls-key' && v) { cfg.tlsKey = v; i++; }
  }
  return cfg;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.ico': 'image/x-icon',
};

export function createGatewayServer(cfg) {
  const distRoot = path.resolve(cfg.distDir);

  const requestHandler = (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname === '/api/health' || reqUrl.pathname === '/api/server-info') {
      const payload = JSON.stringify({
        ok: true,
        lobbyPath: '/ws/lobby',
        raidPathPrefix: '/ws/raid/',
        raidPorts: [cfg.raidPortMin, cfg.raidPortMax],
        maps: ['sunken_vault', 'citadel_grounds', 'rupture_camp'],
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(payload);
      return;
    }

    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/' || relPath === '') {
      relPath = '/index.html';
    }
    const candidate = path.resolve(distRoot, '.' + relPath);
    if (!candidate.startsWith(distRoot)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(candidate, (err, stat) => {
      const target = !err && stat.isFile() ? candidate : path.join(distRoot, 'index.html');
      fs.readFile(target, (readErr, data) => {
        if (readErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found (run `npm run build` in web/ first)');
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
        });
        res.end(data);
      });
    });
  };

  const useTls = Boolean(cfg.tlsCert && cfg.tlsKey);
  const server = useTls
    ? https.createServer(
        {
          cert: fs.readFileSync(cfg.tlsCert),
          key: fs.readFileSync(cfg.tlsKey),
        },
        requestHandler
      )
    : http.createServer(requestHandler);

  // Raw TCP tunnel for RFC 6455 WebSocket upgrades to combat_server lobby & raid processes
  server.on('upgrade', (req, clientSocket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    let targetPort = 0;

    if (reqUrl.pathname === '/ws/lobby' || reqUrl.pathname === '/ws/lobby/') {
      targetPort = cfg.lobbyPort;
    } else {
      const m = reqUrl.pathname.match(/^\/ws\/raid\/(\d+)$/);
      if (m) {
        const p = Number(m[1]);
        if (Number.isInteger(p) && p >= cfg.raidPortMin && p <= cfg.raidPortMax) {
          targetPort = p;
        }
      }
    }

    if (!targetPort) {
      clientSocket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const upstream = net.connect(targetPort, cfg.lobbyHost, () => {
      // Forward the original HTTP Upgrade request verbatim to combat_server WsTransport
      let rawReq = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        rawReq += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      }
      rawReq += '\r\n';
      upstream.write(rawReq);
      if (head && head.length > 0) {
        upstream.write(head);
      }
      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);
    });

    upstream.setNoDelay(true);
    clientSocket.setNoDelay(true);

    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };
    upstream.on('error', () => {
      if (!clientSocket.destroyed) {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      }
      teardown();
    });
    clientSocket.on('error', teardown);
    upstream.on('close', teardown);
    clientSocket.on('close', teardown);
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const cfg = parseArgs(process.argv);
  const server = createGatewayServer(cfg);
  const proto = cfg.tlsCert && cfg.tlsKey ? 'https' : 'http';
  const wsProto = cfg.tlsCert && cfg.tlsKey ? 'wss' : 'ws';
  server.listen(cfg.port, cfg.host, () => {
    console.log(
      `[riftide-gateway] listening on ${proto}://${cfg.host}:${cfg.port} ` +
        `(lobby=${wsProto}://.../ws/lobby -> ${cfg.lobbyHost}:${cfg.lobbyPort}, ` +
        `raids=${wsProto}://.../ws/raid/${cfg.raidPortMin}-${cfg.raidPortMax}, dist=${cfg.distDir})`
    );
  });
}
