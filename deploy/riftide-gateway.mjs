#!/usr/bin/env node
/**
 * Riftide HTTPS/WSS, Health, Drain, Telemetry & Static Gateway (Epic 10, #24)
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
import {
  createHealthMonitor,
  createRateLimiter,
  createTelemetryStore,
  readLobbyStatus,
  validateClientTelemetry,
  validateFeedbackPayload,
} from './telemetry-store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CALLSIGN_RE = /^[a-z0-9_-]{3,16}$/;
const MAX_AUTH_BODY_BYTES = 8 * 1024;
const MAX_TELEMETRY_BODY_BYTES = 16 * 1024;
const MAX_URL_LENGTH = 2048;

const parseOrigins = (raw) => (!raw ? [] : String(raw).split(',').map((s) => s.trim()).filter(Boolean));
const parseBoolEnv = (raw) => ['1', 'true', 'yes'].includes(String(raw || '').trim().toLowerCase());

function parseArgs(argv) {
  const cfg = {
    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT || 8080),
    lobbyHost: process.env.LOBBY_HOST || '127.0.0.1',
    lobbyPort: Number(process.env.LOBBY_PORT || 27015),
    lobbyPid: Number(process.env.LOBBY_PID || 0) || 0,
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
    drainToken: process.env.DRAIN_TOKEN || '',
    healthAlertWebhookUrl: process.env.HEALTH_ALERT_WEBHOOK_URL || '',
    healthCheckIntervalMs: Number(process.env.HEALTH_CHECK_INTERVAL_MS || 15000),
    version: process.env.RIFTIDE_VERSION || 'dev',
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--host' && v) { cfg.host = v; i++; }
    else if (k === '--port' && v) { cfg.port = Number(v); i++; }
    else if (k === '--lobby-host' && v) { cfg.lobbyHost = v; i++; }
    else if (k === '--lobby-port' && v) { cfg.lobbyPort = Number(v); i++; }
    else if (k === '--lobby-pid' && v) { cfg.lobbyPid = Number(v) || 0; i++; }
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
    else if (k === '--drain-token' && v !== undefined) { cfg.drainToken = v; i++; }
    else if (k === '--health-alert-webhook' && v !== undefined) { cfg.healthAlertWebhookUrl = v; i++; }
    else if (k === '--health-check-interval-ms' && v) { cfg.healthCheckIntervalMs = Number(v); i++; }
    else if (k === '--version' && v) { cfg.version = v; i++; }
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
const MAPS = ['sunken_vault', 'citadel_grounds', 'citadel_grounds_2', 'rupture_camp', 'rupture_valley', 'rupture_reaches', 'obsidian_citadel', 'summoners_rift'];

function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host, port });
    const finish = (up) => { if (!settled) { settled = true; socket.destroy(); resolve(up); } };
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

function readJsonBody(req, maxBytes) {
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
      if (total > maxBytes) { fail('PAYLOAD_TOO_LARGE'); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { fail('INVALID_JSON'); }
    });
    req.on('error', (err) => { if (!settled) { settled = true; reject(err); } });
  });
}

async function parseJsonOrError(req, res, maxBytes, cors) {
  try {
    return await readJsonBody(req, maxBytes);
  } catch (err) {
    sendJson(res, err?.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
      ok: false,
      error: err?.code === 'PAYLOAD_TOO_LARGE' ? 'payload_too_large' : 'invalid_json',
    }, req.method, cors);
    return null;
  }
}

function constantTimeTokenMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function loadOrCreateGameTokenSecret(configuredSecret, dataDir) {
  if (configuredSecret && configuredSecret.trim()) return configuredSecret.trim();
  if (dataDir && String(dataDir).trim()) {
    const secretPath = path.join(path.resolve(dataDir), 'state', 'game_token_secret');
    try {
      if (fs.existsSync(secretPath)) {
        const existing = fs.readFileSync(secretPath, 'utf8').trim();
        if (existing) return existing;
      }
    } catch { /* generate fresh */ }
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(path.dirname(secretPath), { recursive: true });
      const tmpPath = `${secretPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, generated + '\n', { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, secretPath);
    } catch { /* keep in-memory secret */ }
    return generated;
  }
  return crypto.randomBytes(32).toString('hex');
}

function resolveLobbyPid(configuredPid, dataDir, lobbyStatus) {
  if (Number.isInteger(configuredPid) && configuredPid > 1) return configuredPid;
  if (lobbyStatus?.pid > 1) return lobbyStatus.pid;
  if (dataDir) {
    try {
      const pid = Number(fs.readFileSync(path.join(dataDir, 'state', 'lobby.pid'), 'utf8').trim());
      if (Number.isInteger(pid) && pid > 1) return pid;
    } catch { /* ignore */ }
  }
  return 0;
}

function cacheControlFor(distRoot, filePath, ext) {
  if (ext === '.html') return 'no-cache';
  const relFromDist = path.relative(distRoot, filePath).split(path.sep).join('/');
  return relFromDist.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
}

export function createGatewayServer(cfg) {
  const distRoot = path.resolve(cfg.distDir);
  const allowedOrigins = Array.isArray(cfg.allowedOrigins)
    ? cfg.allowedOrigins.map((s) => String(s).trim()).filter(Boolean)
    : parseOrigins(cfg.allowedOrigins);

  const supabaseUrl = typeof cfg.supabaseUrl === 'string' ? cfg.supabaseUrl.trim().replace(/\/+$/, '') : '';
  const supabaseAnonKey = typeof cfg.supabaseAnonKey === 'string' ? cfg.supabaseAnonKey.trim() : '';
  const supabaseServiceRoleKey = typeof cfg.supabaseServiceRoleKey === 'string' ? cfg.supabaseServiceRoleKey.trim() : '';
  const supabaseJwtSecret = typeof cfg.supabaseJwtSecret === 'string' ? cfg.supabaseJwtSecret.trim() : '';
  const supabaseJwksUrl =
    typeof cfg.supabaseJwksUrl === 'string' && cfg.supabaseJwksUrl.trim()
      ? cfg.supabaseJwksUrl.trim()
      : supabaseUrl ? `${supabaseUrl}/auth/v1/.well-known/jwks.json` : '';
  const dataDir = typeof cfg.dataDir === 'string' && cfg.dataDir.trim() ? path.resolve(cfg.dataDir) : '';
  const drainToken = typeof cfg.drainToken === 'string' ? cfg.drainToken.trim() : '';
  const appVersion = typeof cfg.version === 'string' && cfg.version.trim() ? cfg.version.trim() : 'dev';

  const supabaseEnabled = Boolean(supabaseUrl || supabaseJwtSecret || supabaseJwksUrl);
  const activeGameTokenSecret = supabaseEnabled ? loadOrCreateGameTokenSecret(cfg.gameTokenSecret, dataDir) : '';
  const store = createSupabaseStore({ supabaseUrl, serviceRoleKey: supabaseServiceRoleKey, dataDir });
  const telemetryStore = createTelemetryStore({
    dataDir,
    supabaseUrl,
    serviceRoleKey: supabaseServiceRoleKey,
    fetchImpl: cfg.fetchImpl,
  });
  const healthMonitor = createHealthMonitor({
    webhookUrl: cfg.healthAlertWebhookUrl || '',
    cooldownMs: cfg.healthAlertCooldownMs ?? 60_000,
    fetchImpl: cfg.fetchImpl,
    version: appVersion,
  });
  const rateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: cfg.telemetryRateLimitPerMin ?? 120 });

  let gatewayDraining = false;
  const activeRaidPorts = new Map();
  const startedAtMs = Date.now();

  const authInfo = {
    mode: supabaseEnabled ? 'supabase' : 'local_token',
    supabaseUrl: supabaseUrl || null,
    supabaseAnonKey: supabaseAnonKey || null,
  };
  const bootAuthTag = `<script>window.__RIFTIDE_SERVER_AUTH__=${JSON.stringify(authInfo).replace(/</g, '\\u003c')};</script>`;

  const getActiveRaids = (lobbyStatus) => {
    if (typeof cfg.getActiveRaids === 'function') return Math.max(0, Number(cfg.getActiveRaids()) || 0);
    return Math.max(lobbyStatus ? lobbyStatus.activeRaids : 0, activeRaidPorts.size);
  };

  const buildHealthPayload = async () => {
    const lobbyStatus = readLobbyStatus(dataDir);
    const lobbyUp = await probeTcp(cfg.lobbyHost, cfg.lobbyPort, 1500);
    const activeRaids = getActiveRaids(lobbyStatus);
    const draining = gatewayDraining || Boolean(lobbyStatus?.draining);
    return {
      ok: Boolean(lobbyUp && !draining),
      draining,
      lobbyUp,
      activeRaids,
      uptimeSec: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
      rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100,
      version: appVersion,
      lobbyPath: '/ws/lobby',
      raidPathPrefix: '/ws/raid/',
      raidPorts: [cfg.raidPortMin, cfg.raidPortMax],
      maps: MAPS,
      auth: authInfo,
    };
  };

  const extractBearer = (req) => {
    const h = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
    const m = h.match(/^Bearer\s+(.+)$/i);
    return m ? m[1].trim() : '';
  };

  const handleAuthSession = async (req, res, cors) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
    const jwt = extractBearer(req);
    if (!jwt) return sendJson(res, 401, { ok: false, error: 'invalid_token' }, 'POST', cors);
    let claims;
    try {
      claims = await verifySupabaseJwt(jwt, { jwtSecret: supabaseJwtSecret || undefined, jwksUrl: supabaseJwksUrl || undefined });
    } catch {
      return sendJson(res, 401, { ok: false, error: 'invalid_token' }, 'POST', cors);
    }
    const body = await parseJsonOrError(req, res, MAX_AUTH_BODY_BYTES, cors);
    if (!body) return;
    const cleanCallsign = (typeof body.callsign === 'string' ? body.callsign : '').trim().toLowerCase();
    if (!CALLSIGN_RE.test(cleanCallsign)) return sendJson(res, 400, { ok: false, error: 'invalid_callsign' }, 'POST', cors);
    try {
      const claimed = await store.claimCallsign(claims.sub, cleanCallsign, claims.isAnonymous);
      const lobbyToken = deriveServerLobbyToken(claims.sub, claimed.callsign, activeGameTokenSecret);
      sendJson(res, 200, { ok: true, userId: claims.sub, callsign: claimed.callsign, isAnonymous: claims.isAnonymous, lobbyToken }, 'POST', cors);
    } catch (err) {
      if (err?.code === 'CALLSIGN_TAKEN') return sendJson(res, 409, { ok: false, error: 'callsign_taken' }, 'POST', cors);
      if (err?.code === 'INVALID_CALLSIGN') return sendJson(res, 400, { ok: false, error: 'invalid_callsign' }, 'POST', cors);
      sendJson(res, 500, { ok: false, error: 'auth_store_error' }, 'POST', cors);
    }
  };

  const handleDrain = async (req, res, cors) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
    if (!drainToken) return sendJson(res, 503, { ok: false, error: 'drain_not_configured' }, 'POST', cors);
    if (!constantTimeTokenMatch(extractBearer(req), drainToken)) {
      return sendJson(res, 401, { ok: false, error: 'unauthorized' }, 'POST', cors);
    }
    gatewayDraining = true;
    const lobbyStatus = readLobbyStatus(dataDir);
    const pid = resolveLobbyPid(cfg.lobbyPid, dataDir, lobbyStatus);
    let signaledLobby = false;
    if (pid > 1) {
      try { process.kill(pid, 'SIGUSR1'); signaledLobby = true; } catch { signaledLobby = false; }
    }
    if (typeof cfg.onDrain === 'function') await cfg.onDrain();
    sendJson(res, 200, { ok: true, draining: true, activeRaids: getActiveRaids(lobbyStatus), signaledLobby }, 'POST', cors);
  };

  const handleTelemetry = async (req, res, cors) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
    const clientIp = req.socket?.remoteAddress || 'unknown';
    if (!rateLimiter.allow(`tel:${clientIp}`).allowed) return sendJson(res, 429, { ok: false, error: 'rate_limited' }, 'POST', cors);
    const body = await parseJsonOrError(req, res, MAX_TELEMETRY_BODY_BYTES, cors);
    if (!body) return;
    const validated = validateClientTelemetry(body);
    if (!validated.ok) return sendJson(res, 400, { ok: false, error: validated.error }, 'POST', cors);
    await telemetryStore.recordClientTelemetry(validated.record);
    sendJson(res, 202, { ok: true, accepted: true }, 'POST', cors);
  };

  const handleFeedback = async (req, res, cors) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
    const clientIp = req.socket?.remoteAddress || 'unknown';
    if (!rateLimiter.allow(`fb:${clientIp}`).allowed) return sendJson(res, 429, { ok: false, error: 'rate_limited' }, 'POST', cors);
    let accountId = null;
    const jwt = extractBearer(req);
    if (jwt && supabaseEnabled) {
      try {
        const claims = await verifySupabaseJwt(jwt, { jwtSecret: supabaseJwtSecret || undefined, jwksUrl: supabaseJwksUrl || undefined });
        accountId = claims.sub;
      } catch {
        return sendJson(res, 401, { ok: false, error: 'invalid_token' }, 'POST', cors);
      }
    }
    const body = await parseJsonOrError(req, res, MAX_TELEMETRY_BODY_BYTES, cors);
    if (!body) return;
    const validated = validateFeedbackPayload(body);
    if (!validated.ok) return sendJson(res, 400, { ok: false, error: validated.error }, 'POST', cors);
    const saved = await telemetryStore.recordFeedback(validated.record, accountId);
    sendJson(res, 201, { ok: true, id: saved.id }, 'POST', cors);
  };

  const serveFile = (req, res, filePath) => {
    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) return sendText(res, 404, 'Not found (run `npm run build` in web/ first)', req.method);
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': cacheControlFor(distRoot, filePath, ext),
        'X-Content-Type-Options': 'nosniff',
      };
      if (ext === '.html') {
        fs.readFile(filePath, 'utf8', (readErr, rawHtml) => {
          if (readErr) return sendText(res, 500, 'Internal Server Error', req.method);
          const html = rawHtml.includes('</head>') ? rawHtml.replace('</head>', `${bootAuthTag}</head>`) : `${bootAuthTag}${rawHtml}`;
          const buf = Buffer.from(html, 'utf8');
          res.writeHead(200, { ...headers, 'Content-Length': buf.length });
          res.end(req.method === 'HEAD' ? undefined : buf);
        });
        return;
      }
      if (req.method === 'HEAD') { res.writeHead(200, headers); res.end(); return; }
      const stream = fs.createReadStream(filePath);
      stream.on('open', () => { res.writeHead(200, headers); stream.pipe(res); });
      stream.on('error', () => { if (!res.headersSent) sendText(res, 500, 'Internal Server Error', req.method); else res.destroy(); });
      res.on('close', () => stream.destroy());
    });
  };

  const API_ROUTES = new Set([
    '/healthz', '/api/health', '/api/server-info', '/api/auth/session',
    '/api/drain', '/api/telemetry/client', '/api/feedback',
  ]);

  const requestHandler = (req, res) => {
    if ((req.url || '').length > MAX_URL_LENGTH) return sendText(res, 414, 'URI Too Long', req.method);
    let reqUrl;
    try { reqUrl = new URL(req.url || '/', 'http://localhost'); } catch { return sendText(res, 400, 'Bad Request', req.method); }
    if (API_ROUTES.has(reqUrl.pathname)) {
      const cors = resolveCorsHeaders(req, allowedOrigins);
      if (cors === null) return sendJson(res, 403, { ok: false, error: 'origin_not_allowed' }, req.method);
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'X-Content-Type-Options': 'nosniff' }); res.end(); return; }
      if (reqUrl.pathname === '/api/auth/session') { void handleAuthSession(req, res, cors); return; }
      if (reqUrl.pathname === '/api/drain') { void handleDrain(req, res, cors); return; }
      if (reqUrl.pathname === '/api/telemetry/client') { void handleTelemetry(req, res, cors); return; }
      if (reqUrl.pathname === '/api/feedback') { void handleFeedback(req, res, cors); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, req.method, cors);
      const isHealth = reqUrl.pathname === '/healthz' || reqUrl.pathname === '/api/health';
      void buildHealthPayload().then((payload) => {
        if (isHealth) void healthMonitor.observe(payload);
        sendJson(res, isHealth ? (payload.ok ? 200 : 503) : 200, payload, req.method, cors);
      });
      return;
    }
    let relPath;
    try { relPath = decodeURIComponent(reqUrl.pathname); } catch { return sendText(res, 400, 'Bad Request', req.method); }
    if (relPath.includes('\0')) return sendText(res, 400, 'Bad Request', req.method);
    if (relPath.startsWith('/api/') || relPath.startsWith('/ws/')) {
      return sendText(res, 404, 'Not Found', req.method);
    }
    if (relPath === '/' || relPath === '') relPath = '/index.html';
    const candidate = path.resolve(distRoot, relPath.replace(/^\/+/, '') || 'index.html');
    if (candidate !== distRoot && !candidate.startsWith(distRoot + path.sep)) return sendText(res, 403, 'Forbidden', req.method);
    fs.stat(candidate, (err, stat) => {
      if (!err && stat.isFile()) return serveFile(req, res, candidate);
      const ext = path.extname(relPath).toLowerCase();
      if (ext === '' || relPath.toLowerCase().endsWith('.html')) return serveFile(req, res, path.join(distRoot, 'index.html'));
      sendText(res, 404, 'Not Found', req.method);
    });
  };

  const useTls = Boolean(cfg.tlsCert && cfg.tlsKey);
  const server = useTls
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, requestHandler)
    : http.createServer(requestHandler);

  const shouldRunSyncWorker = Boolean((supabaseUrl && supabaseServiceRoleKey && dataDir) || cfg.enableSyncWorker === true);
  let healthTimer = null;
  server.on('listening', () => {
    if (shouldRunSyncWorker) store.startSyncLoop();
    const interval = Number(cfg.healthCheckIntervalMs || 0);
    if (cfg.healthAlertWebhookUrl && interval > 0) {
      healthTimer = setInterval(() => {
        void buildHealthPayload().then((p) => healthMonitor.observe(p));
      }, interval);
      if (typeof healthTimer.unref === 'function') healthTimer.unref();
    }
  });
  server.on('close', () => {
    if (shouldRunSyncWorker) store.stopSyncLoop();
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
  });

  server.on('upgrade', (req, clientSocket, head) => {
    if (allowedOrigins.length > 0 && (!req.headers.origin || !allowedOrigins.includes(req.headers.origin))) {
      clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return clientSocket.destroy();
    }
    let reqUrl;
    try { reqUrl = new URL(req.url || '/', 'http://localhost'); } catch {
      clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return clientSocket.destroy();
    }
    let targetPort = 0;
    let isRaid = false;
    if (reqUrl.pathname === '/ws/lobby' || reqUrl.pathname === '/ws/lobby/') {
      targetPort = cfg.lobbyPort;
    } else {
      const m = reqUrl.pathname.match(/^\/ws\/raid\/(\d+)$/);
      const p = m ? Number(m[1]) : 0;
      if (Number.isInteger(p) && p >= cfg.raidPortMin && p <= cfg.raidPortMax) {
        targetPort = p;
        isRaid = true;
      }
    }
    if (!targetPort) {
      clientSocket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return clientSocket.destroy();
    }
    let connected = false;
    let cleaned = false;
    const upstream = net.connect(targetPort, cfg.lobbyHost, () => {
      connected = true;
      if (isRaid) activeRaidPorts.set(targetPort, (activeRaidPorts.get(targetPort) || 0) + 1);
      upstream.setTimeout(0);
      clientSocket.setTimeout(0);
      let rawReq = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) rawReq += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      upstream.write(rawReq + '\r\n');
      if (head && head.length > 0) upstream.write(head);
      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);
    });
    upstream.setTimeout(5000);
    upstream.setNoDelay(true);
    clientSocket.setNoDelay(true);
    clientSocket.setKeepAlive(true, 15000);
    upstream.setKeepAlive(true, 15000);
    // Desync review H2: a side that closes cleanly lets the other drain what it already holds (the raid's last
    // ticks, its result, the WebSocket close frame) with end(); only an error or a timeout destroys both at once.
    // A half-closed side that never finishes draining is destroyed after DRAIN_LIMIT_MS.
    const DRAIN_LIMIT_MS = 5000;
    let drainTimer = null;
    const release = () => {
      if (cleaned) return;
      cleaned = true;
      if (connected && isRaid) {
        const next = (activeRaidPorts.get(targetPort) || 1) - 1;
        if (next <= 0) activeRaidPorts.delete(targetPort);
        else activeRaidPorts.set(targetPort, next);
      }
    };
    const teardown = () => {
      release();
      if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };
    const closeGracefully = (other) => () => {
      release();
      if (other.destroyed) { teardown(); return; }
      if (!other.writableEnded) other.end();
      if (!drainTimer) {
        drainTimer = setTimeout(teardown, DRAIN_LIMIT_MS);
        drainTimer.unref?.();
      }
    };
    upstream.on('timeout', () => { if (!connected && !clientSocket.destroyed) clientSocket.write('HTTP/1.1 504 Gateway Timeout\r\nConnection: close\r\n\r\n'); teardown(); });
    upstream.on('error', () => { if (!connected && !clientSocket.destroyed) clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); teardown(); });
    clientSocket.on('error', teardown);
    upstream.on('close', (hadError) => (hadError ? teardown() : closeGracefully(clientSocket)()));
    clientSocket.on('close', (hadError) => (hadError ? teardown() : closeGracefully(upstream)()));
  });

  server.getTelemetryStore = () => telemetryStore;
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
        `(lobby=${wsProto}://.../ws/lobby -> ${cfg.lobbyHost}:${cfg.lobbyPort}, raids=${wsProto}://.../ws/raid/${cfg.raidPortMin}-${cfg.raidPortMax}, dist=${cfg.distDir})`
    );
  });
}
// CI probe: select every online test (temporary, will be removed)
