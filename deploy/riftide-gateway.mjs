#!/usr/bin/env node
/**
 * Riftide HTTPS/WSS & Static Gateway (Epic 4D, #11)
 *
 * Zero-dependency Node.js server that:
 *   1. Serves built static web client files from web/dist/
 *   2. Proxies WebSocket upgrades:
 *        - /ws/lobby        -> 127.0.0.1:<LOBBY_PORT>  (combat_server lobby --transport ws)
 *        - /ws/raid/<port>  -> 127.0.0.1:<port>        (combat_server raid --transport ws, validated in raid_ports range)
 *   3. Verifies Supabase JWTs on POST /api/auth/session, claims callsigns in Postgres,
 *      derives deterministic lobby tokens, and syncs authoritative saves/journals/raids.
 *   4. Supports direct TLS/HTTPS/WSS (--tls-cert + --tls-key) or plain HTTP/WS behind Caddy/Nginx.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveServerLobbyToken, verifySupabaseJwt } from './supabase-jwt.mjs';
import { createSupabaseStore } from './supabase-store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CALLSIGN_RE = /^[a-z0-9_-]{3,16}$/;
const MAX_AUTH_BODY_BYTES = 8 * 1024;

function parseOrigins(raw) {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBoolEnv(raw) {
  if (!raw) return false;
  const v = String(raw).trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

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
    allowedOrigins: parseOrigins(process.env.ALLOWED_ORIGINS),
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    supabaseJwtSecret: process.env.SUPABASE_JWT_SECRET || '',
    supabaseJwksUrl: process.env.SUPABASE_JWKS_URL || '',
    gameTokenSecret: process.env.GAME_TOKEN_SECRET || '',
    dataDir: process.env.DATA_DIR || '',
    enableSyncWorker: parseBoolEnv(process.env.ENABLE_SYNC_WORKER),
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
    else if (k === '--allowed-origins' && v !== undefined) { cfg.allowedOrigins = parseOrigins(v); i++; }
    else if (k === '--supabase-url' && v !== undefined) { cfg.supabaseUrl = v; i++; }
    else if (k === '--supabase-anon-key' && v !== undefined) { cfg.supabaseAnonKey = v; i++; }
    else if (k === '--supabase-service-role-key' && v !== undefined) { cfg.supabaseServiceRoleKey = v; i++; }
    else if (k === '--supabase-jwt-secret' && v !== undefined) { cfg.supabaseJwtSecret = v; i++; }
    else if (k === '--supabase-jwks-url' && v !== undefined) { cfg.supabaseJwksUrl = v; i++; }
    else if (k === '--game-token-secret' && v !== undefined) { cfg.gameTokenSecret = v; i++; }
    else if (k === '--data-dir' && v) { cfg.dataDir = path.resolve(v); i++; }
    else if (k === '--enable-sync-worker') { cfg.enableSyncWorker = true; }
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

const MAPS = ['sunken_vault', 'citadel_grounds', 'rupture_camp'];

function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host, port });
    const finish = (up) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(up);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function sendText(res, status, text, method = 'GET') {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(method === 'HEAD' ? undefined : text);
}

function resolveCorsHeaders(req, allowedOrigins) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return {};
  if (allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': allowedOrigins.length > 0 ? origin : '*',
    ...(allowedOrigins.length > 0 ? { Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
  };
}

function sendJson(res, status, obj, method = 'GET', extraHeaders = {}) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(method === 'HEAD' ? undefined : payload);
}

function readJsonBody(req, maxBytes = MAX_AUTH_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    let settled = false;

    const fail = (code) => {
      if (settled) return;
      settled = true;
      const err = new Error(code);
      err.code = code;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail('PAYLOAD_TOO_LARGE');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        const err = new Error('INVALID_JSON');
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function loadOrCreateGameTokenSecret(configuredSecret, dataDir) {
  if (configuredSecret && configuredSecret.trim()) {
    return configuredSecret.trim();
  }
  if (dataDir && String(dataDir).trim()) {
    const secretPath = path.join(path.resolve(dataDir), 'state', 'game_token_secret');
    try {
      if (fs.existsSync(secretPath)) {
        const existing = fs.readFileSync(secretPath, 'utf8').trim();
        if (existing) return existing;
      }
    } catch {
      // Fall through to generate a fresh secret.
    }
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(path.dirname(secretPath), { recursive: true });
      const tmpPath = `${secretPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, generated + '\n', { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, secretPath);
    } catch {
      // Keep in-memory secret if dataDir is not writable.
    }
    return generated;
  }
  return crypto.randomBytes(32).toString('hex');
}

function cacheControlFor(distRoot, filePath, ext) {
  if (ext === '.html') return 'no-cache';
  const relFromDist = path.relative(distRoot, filePath).split(path.sep).join('/');
  if (relFromDist.startsWith('assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

export function createGatewayServer(cfg) {
  const distRoot = path.resolve(cfg.distDir);
  const allowedOrigins = Array.isArray(cfg.allowedOrigins)
    ? cfg.allowedOrigins.map((s) => String(s).trim()).filter(Boolean)
    : parseOrigins(cfg.allowedOrigins);

  const supabaseUrl = typeof cfg.supabaseUrl === 'string' ? cfg.supabaseUrl.trim().replace(/\/+$/, '') : '';
  const supabaseAnonKey = typeof cfg.supabaseAnonKey === 'string' ? cfg.supabaseAnonKey.trim() : '';
  const supabaseServiceRoleKey =
    typeof cfg.supabaseServiceRoleKey === 'string' ? cfg.supabaseServiceRoleKey.trim() : '';
  const supabaseJwtSecret = typeof cfg.supabaseJwtSecret === 'string' ? cfg.supabaseJwtSecret.trim() : '';
  const supabaseJwksUrl =
    typeof cfg.supabaseJwksUrl === 'string' && cfg.supabaseJwksUrl.trim()
      ? cfg.supabaseJwksUrl.trim()
      : supabaseUrl
        ? `${supabaseUrl}/auth/v1/.well-known/jwks.json`
        : '';
  const dataDir = typeof cfg.dataDir === 'string' && cfg.dataDir.trim() ? path.resolve(cfg.dataDir) : '';

  const supabaseEnabled = Boolean(supabaseUrl || supabaseJwtSecret || supabaseJwksUrl);
  const activeGameTokenSecret = supabaseEnabled
    ? loadOrCreateGameTokenSecret(cfg.gameTokenSecret, dataDir)
    : '';

  const store = createSupabaseStore({
    supabaseUrl,
    serviceRoleKey: supabaseServiceRoleKey,
    dataDir,
  });

  const shouldRunSyncWorker = Boolean(
    (supabaseUrl && supabaseServiceRoleKey && dataDir) || cfg.enableSyncWorker === true
  );

  const authInfo = {
    mode: supabaseEnabled ? 'supabase' : 'local_token',
    supabaseUrl: supabaseUrl || null,
    supabaseAnonKey: supabaseAnonKey || null,
  };
  const bootAuthTag = `<script>window.__RIFTIDE_SERVER_AUTH__=${JSON.stringify(authInfo).replace(/</g, '\\u003c')};</script>`;

  const handleAuthSession = async (req, res, cors = {}) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const jwt = bearerMatch ? bearerMatch[1].trim() : '';
    if (!jwt) {
      sendJson(res, 401, { ok: false, error: 'invalid_token' }, 'POST', cors);
      return;
    }

    let claims;
    try {
      claims = await verifySupabaseJwt(jwt, {
        jwtSecret: supabaseJwtSecret || undefined,
        jwksUrl: supabaseJwksUrl || undefined,
      });
    } catch {
      sendJson(res, 401, { ok: false, error: 'invalid_token' }, 'POST', cors);
      return;
    }

    let body;
    try {
      body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
    } catch (err) {
      if (err?.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'payload_too_large' }, 'POST', cors);
        return;
      }
      sendJson(res, 400, { ok: false, error: 'invalid_json' }, 'POST', cors);
      return;
    }

    const rawCallsign = body && typeof body.callsign === 'string' ? body.callsign : '';
    const cleanCallsign = rawCallsign.trim().toLowerCase();
    if (!CALLSIGN_RE.test(cleanCallsign)) {
      sendJson(res, 400, { ok: false, error: 'invalid_callsign' }, 'POST', cors);
      return;
    }

    try {
      const claimed = await store.claimCallsign(claims.sub, cleanCallsign, claims.isAnonymous);
      const lobbyToken = deriveServerLobbyToken(claims.sub, claimed.callsign, activeGameTokenSecret);
      sendJson(res, 200, { ok: true, userId: claims.sub, callsign: claimed.callsign, isAnonymous: claims.isAnonymous, lobbyToken }, 'POST', cors);
    } catch (err) {
      if (err?.code === 'CALLSIGN_TAKEN') return sendJson(res, 409, { ok: false, error: 'callsign_taken' }, 'POST', cors);
      if (err?.code === 'INVALID_CALLSIGN') return sendJson(res, 400, { ok: false, error: 'invalid_callsign' }, 'POST', cors);
      console.error('[riftide-gateway] /api/auth/session error:', err?.message || err);
      sendJson(res, 500, { ok: false, error: 'auth_store_error' }, 'POST', cors);
    }
  };

  const serveFile = (req, res, filePath) => {
    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        sendText(res, 404, 'Not found (run `npm run build` in web/ first)', req.method);
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': cacheControlFor(distRoot, filePath, ext),
        'X-Content-Type-Options': 'nosniff',
      };
      if (ext === '.html') {
        fs.readFile(filePath, 'utf8', (readErr, rawHtml) => {
          if (readErr) {
            sendText(res, 500, 'Internal Server Error', req.method);
            return;
          }
          const html = rawHtml.includes('</head>')
            ? rawHtml.replace('</head>', `${bootAuthTag}</head>`)
            : `${bootAuthTag}${rawHtml}`;
          const buf = Buffer.from(html, 'utf8');
          res.writeHead(200, { ...headers, 'Content-Length': buf.length });
          res.end(req.method === 'HEAD' ? undefined : buf);
        });
        return;
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, headers);
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath);
      stream.on('open', () => {
        res.writeHead(200, headers);
        stream.pipe(res);
      });
      stream.on('error', () => {
        if (!res.headersSent) {
          sendText(res, 500, 'Internal Server Error', req.method);
        } else {
          res.destroy();
        }
      });
      res.on('close', () => {
        stream.destroy();
      });
    });
  };

  const requestHandler = (req, res) => {
    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendText(res, 400, 'Bad Request', req.method);
      return;
    }

    if (
      reqUrl.pathname === '/api/health' ||
      reqUrl.pathname === '/api/server-info' ||
      reqUrl.pathname === '/api/auth/session'
    ) {
      const cors = resolveCorsHeaders(req, allowedOrigins);
      if (cors === null) {
        sendJson(res, 403, { ok: false, error: 'origin_not_allowed' }, req.method);
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...cors, 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return;
      }
      if (reqUrl.pathname === '/api/auth/session') {
        void handleAuthSession(req, res, cors);
        return;
      }
      const isHealth = reqUrl.pathname === '/api/health';
      probeTcp(cfg.lobbyHost, cfg.lobbyPort, 1500).then((lobbyUp) => {
        const status = isHealth ? (lobbyUp ? 200 : 503) : 200;
        const payload = { ok: lobbyUp, lobbyUp, lobbyPath: '/ws/lobby', raidPathPrefix: '/ws/raid/', raidPorts: [cfg.raidPortMin, cfg.raidPortMax], maps: MAPS, auth: authInfo };
        sendJson(res, status, payload, req.method, cors);
      });
      return;
    }

    let relPath;
    try {
      relPath = decodeURIComponent(reqUrl.pathname);
    } catch (err) {
      if (err instanceof URIError) {
        sendText(res, 400, 'Bad Request', req.method);
        return;
      }
      throw err;
    }
    if (relPath.includes('\0')) {
      sendText(res, 400, 'Bad Request', req.method);
      return;
    }
    if (relPath === '/' || relPath === '') {
      relPath = '/index.html';
    }
    const trimmed = relPath.replace(/^\/+/, '');
    const candidate = path.resolve(distRoot, trimmed || 'index.html');
    if (candidate !== distRoot && !candidate.startsWith(distRoot + path.sep)) {
      sendText(res, 403, 'Forbidden', req.method);
      return;
    }

    fs.stat(candidate, (err, stat) => {
      if (!err && stat.isFile()) {
        serveFile(req, res, candidate);
        return;
      }
      const ext = path.extname(relPath).toLowerCase();
      if (ext === '' || relPath.toLowerCase().endsWith('.html')) {
        serveFile(req, res, path.join(distRoot, 'index.html'));
        return;
      }
      sendText(res, 404, 'Not Found', req.method);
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

  if (shouldRunSyncWorker) {
    server.on('listening', () => {
      store.startSyncLoop();
    });
    server.on('close', () => {
      store.stopSyncLoop();
    });
  }

  // Raw TCP tunnel for RFC 6455 WebSocket upgrades to combat_server lobby & raid processes
  server.on('upgrade', (req, clientSocket, head) => {
    if (allowedOrigins.length > 0) {
      const origin = req.headers.origin;
      if (!origin || !allowedOrigins.includes(origin)) {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }
    }

    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', 'http://localhost');
    } catch {
      clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      clientSocket.destroy();
      return;
    }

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

    let connected = false;
    const upstream = net.connect(targetPort, cfg.lobbyHost, () => {
      connected = true;
      upstream.setTimeout(0);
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

    upstream.setTimeout(5000);
    upstream.setNoDelay(true);
    clientSocket.setNoDelay(true);
    clientSocket.setKeepAlive(true, 15000);
    upstream.setKeepAlive(true, 15000);

    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };
    upstream.on('timeout', () => {
      if (!connected && !clientSocket.destroyed) {
        clientSocket.write('HTTP/1.1 504 Gateway Timeout\r\nConnection: close\r\n\r\n');
      }
      teardown();
    });
    upstream.on('error', () => {
      if (!connected && !clientSocket.destroyed) {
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
