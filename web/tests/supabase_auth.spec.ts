import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { OnlineClient, type OnlineLobbyState } from '../src/sim/onlineClient';
import { SupabaseAuthController } from '../src/sim/supabaseAuth';
import { CMD } from '../src/sim/types';

const WEB_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');
const SERVER_BIN = path.join(REPO_ROOT, 'build', 'net', 'combat_server');
const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';

interface GatewayModule {
  createGatewayServer: (cfg: Record<string, unknown>) => http.Server;
}

interface JwtModule {
  verifySupabaseJwt: (
    token: string,
    opts?: { jwtSecret?: string; jwksUrl?: string; issuer?: string; audience?: string; nowSec?: number }
  ) => Promise<{ sub: string; email: string; isAnonymous: boolean; role: string; exp: number }>;
  deriveServerLobbyToken: (userId: string, callsign: string, secret: string) => string;
  clearJwksCache?: () => void;
}

async function loadCitadelSim() {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const arenaJson = fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', 'citadel_grounds.arena.json'), 'utf8');
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaJson);
  return sim;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function listenEphemeral(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to bind ephemeral port'));
    });
  });
}

function closeServer(server: http.Server | null): Promise<void> {
  if (!server || !server.listening) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

function readReqJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitForCondition(cond: () => boolean, timeoutMs: number, stepFn?: () => void): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (stepFn) stepFn();
    if (cond()) return;
    await sleep(25);
  }
  throw new Error(`Condition timed out after ${timeoutMs}ms`);
}

function signEs256Jwt(privateKey: crypto.KeyObject, payload: Record<string, unknown>, kid = 'riftide-test-es256'): string {
  const h = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid }), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

describe('SupabaseAuthController client flows (mock GoTrue + Gateway)', () => {
  it('handles discovery, anonymous sign-in, OAuth URLs, magic links, refresh rotation, lobby exchange, and sign-out', async () => {
    let mockOrigin = '';
    const otpCalls: Array<{ email: unknown; create_user: unknown; apikey: string | undefined }> = [];
    let refreshCalls = 0;
    let logoutCalls = 0;

    const mockServer = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/api/server-info') {
        return sendJson(res, 200, {
          ok: true,
          auth: { mode: 'supabase', supabaseUrl: mockOrigin, supabaseAnonKey: 'mock-anon-key' },
        });
      }
      if (req.method === 'POST' && url.pathname === '/auth/v1/signup') {
        expect(req.headers.apikey).toBe('mock-anon-key');
        return sendJson(res, 200, {
          access_token: 'anon-jwt-v1',
          refresh_token: 'refresh-v1',
          expires_in: 15, // Triggers automatic refresh rotation
          user: { id: USER_A_ID, email: '', is_anonymous: true, app_metadata: { provider: 'anonymous' } },
        });
      }
      if (req.method === 'POST' && url.pathname === '/auth/v1/otp') {
        const body = await readReqJson(req);
        otpCalls.push({
          email: body.email,
          create_user: body.create_user,
          apikey: typeof req.headers.apikey === 'string' ? req.headers.apikey : undefined,
        });
        return sendJson(res, 200, {});
      }
      if (req.method === 'POST' && url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
        const body = await readReqJson(req);
        refreshCalls++;
        if (body.refresh_token !== 'refresh-v1') return sendJson(res, 401, { error_description: 'Invalid refresh token' });
        return sendJson(res, 200, {
          access_token: 'anon-jwt-v2',
          refresh_token: 'refresh-v2',
          expires_in: 3600,
          user: { id: USER_A_ID, email: '', is_anonymous: true, app_metadata: { provider: 'anonymous' } },
        });
      }
      if (req.method === 'PUT' && url.pathname === '/auth/v1/user') {
        expect(req.headers.apikey).toBe('mock-anon-key');
        expect(req.headers.authorization).toBe('Bearer anon-jwt-v2');
        const body = await readReqJson(req);
        return sendJson(res, 200, {
          user: {
            id: USER_A_ID,
            email: body.email || 'upgraded@riftide.gg',
            is_anonymous: false,
            app_metadata: { provider: 'email' },
          },
        });
      }
      if (req.method === 'POST' && url.pathname === '/auth/v1/logout') {
        logoutCalls++;
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/auth/session') {
        if (req.headers.authorization !== 'Bearer anon-jwt-v2') return sendJson(res, 401, { ok: false, error: 'invalid_token' });
        const callsign = String((await readReqJson(req)).callsign || '');
        if (callsign === 'taken_name') return sendJson(res, 409, { ok: false, error: 'callsign_taken' });
        if (callsign.length < 3) return sendJson(res, 400, { ok: false, error: 'invalid_callsign' });
        return sendJson(res, 200, {
          ok: true,
          userId: USER_A_ID,
          callsign,
          isAnonymous: true,
          lobbyToken: '0123456789abcdef0123456789abcdef',
        });
      }
      res.writeHead(404);
      res.end();
    });

    const port = await listenEphemeral(mockServer);
    mockOrigin = `http://127.0.0.1:${port}`;
    try {
      const auth = new SupabaseAuthController();
      const info = await auth.discoverServerAuth(`ws://127.0.0.1:${port}/ws/lobby`);
      expect(info).toEqual({ mode: 'supabase', supabaseUrl: mockOrigin, supabaseAnonKey: 'mock-anon-key', httpOrigin: mockOrigin });

      const anon = await auth.signInAnonymously();
      expect(anon.accessToken).toBe('anon-jwt-v1');
      expect(anon.user.isAnonymous).toBe(true);
      expect(auth.getSession()?.user.id).toBe(USER_A_ID);

      expect(auth.getOAuthUrl('discord', 'https://riftide.gg/')).toBe(
        `${mockOrigin}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent('https://riftide.gg/')}`
      );

      await auth.sendMagicLink('raider@riftide.gg', 'https://riftide.gg/');
      expect(otpCalls).toEqual([{ email: 'raider@riftide.gg', create_user: true, apikey: 'mock-anon-key' }]);

      const refreshed = await auth.ensureValidSession();
      expect(refreshCalls).toBe(1);
      expect(refreshed?.accessToken).toBe('anon-jwt-v2');
      expect(refreshed?.refreshToken).toBe('refresh-v2');

      const exchanged = await auth.exchangeLobbySession(mockOrigin, 'kael');
      expect(exchanged).toEqual({
        userId: USER_A_ID,
        callsign: 'kael',
        isAnonymous: true,
        lobbyToken: '0123456789abcdef0123456789abcdef',
      });
      await expect(auth.exchangeLobbySession(mockOrigin, 'taken_name')).rejects.toThrow(
        'Callsign is already claimed by another account'
      );
      await expect(auth.exchangeLobbySession(mockOrigin, 'x')).rejects.toThrow(
        'Callsign must be 3-16 letters/numbers/_/-'
      );

      expect(auth.isVerifiedRaider()).toBe(false);
      const upgraded = await auth.upgradeGuestWithEmail('raider@riftide.gg', 'hunter2hunter2');
      expect(upgraded.user.id).toBe(USER_A_ID);
      expect(upgraded.user.email).toBe('raider@riftide.gg');
      expect(upgraded.user.isAnonymous).toBe(false);
      expect(auth.isVerifiedRaider()).toBe(true);

      await auth.signOut();
      expect(logoutCalls).toBe(1);
      expect(auth.getSession()).toBeNull();
    } finally {
      await closeServer(mockServer);
    }
  });

  it('parses GoTrue /auth/v1/settings flags and falls back cleanly on HTTP 404', async () => {
    let settingsStatus = 200;
    const mockServer = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/auth/v1/settings') {
        if (settingsStatus === 200) {
          return sendJson(res, 200, {
            external: { anonymous_users: true, email: true, google: false, discord: false },
          });
        }
        res.writeHead(settingsStatus);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const port = await listenEphemeral(mockServer);
    const origin = `http://127.0.0.1:${port}`;
    try {
      const auth = new SupabaseAuthController({ supabaseUrl: origin, supabaseAnonKey: 'mock-anon' });
      expect(auth.getProviderSettings()).toEqual({ anonymous: true, email: true, google: true, discord: true });

      const parsed = await auth.fetchAuthSettings();
      expect(parsed).toEqual({ anonymous: true, email: true, google: false, discord: false });
      expect(auth.getProviderSettings()).toEqual(parsed);

      const auth404 = new SupabaseAuthController({ supabaseUrl: origin, supabaseAnonKey: 'mock-anon' });
      settingsStatus = 404;
      await expect(auth404.fetchAuthSettings()).resolves.toEqual({
        anonymous: true,
        email: true,
        google: true,
        discord: true,
      });
    } finally {
      await closeServer(mockServer);
    }
  });
});

describe('Cross-Stack Supabase Auth + Gateway + C++ combat_server E2E', () => {
  it(
    'verifies ES256 JWKS JWTs, enforces callsign ownership, rejoins mid-raid from a second device, and syncs saves to PostgREST',
    async () => {
      expect(fs.existsSync(SERVER_BIN), `Expected built combat_server at ${SERVER_BIN}`).toBe(true);

      // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
      const { verifySupabaseJwt, deriveServerLobbyToken, clearJwksCache } = (await import('../../deploy/supabase-jwt.mjs')) as JwtModule;
      // @ts-expect-error -- runtime ESM gateway outside web/ tsconfig root
      const { createGatewayServer } = (await import('../../deploy/riftide-gateway.mjs')) as GatewayModule;

      const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const pubJwk = {
        ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
        kid: 'riftide-test-es256',
        alg: 'ES256',
        use: 'sig',
      };

      const callsignOwners = new Map<string, string>();
      const syncedSaves: Array<{ p_user_id: string; p_callsign: string; p_save: Record<string, unknown> }> = [];
      const ledgerRows: Array<Record<string, unknown>> = [];
      const raidResults: Array<Record<string, unknown>> = [];

      const mockSupabaseServer = http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        if (req.method === 'GET' && (url.pathname === '/.well-known/jwks.json' || url.pathname === '/auth/v1/.well-known/jwks.json')) {
          return sendJson(res, 200, { keys: [pubJwk] });
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/claim_callsign_for_user') {
          const body = await readReqJson(req);
          const uid = String(body.p_user_id || '');
          const cs = String(body.p_callsign || '').trim().toLowerCase();
          const owner = callsignOwners.get(cs);
          if (owner && owner !== uid) return sendJson(res, 409, { code: '23505', message: 'callsign_taken' });
          callsignOwners.set(cs, uid);
          return sendJson(res, 200, { user_id: uid, callsign: cs, save_snapshot: null });
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/sync_authoritative_save') {
          const body = await readReqJson(req);
          const saveObj = (body.p_save && typeof body.p_save === 'object' ? body.p_save : {}) as Record<string, unknown>;
          syncedSaves.push({ p_user_id: String(body.p_user_id || ''), p_callsign: String(body.p_callsign || ''), p_save: saveObj });
          return sendJson(res, 200, Number(saveObj.rev ?? 1));
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/economy_ledger') {
          ledgerRows.push(await readReqJson(req));
          return sendJson(res, 201, { ok: true });
        }
        if (req.method === 'POST' && url.pathname === '/rest/v1/rpc/ingest_raid_result') {
          raidResults.push(await readReqJson(req));
          return sendJson(res, 200, { ok: true });
        }
        res.writeHead(404);
        res.end();
      });

      const mockSupabasePort = await listenEphemeral(mockSupabaseServer);
      const mockSupabaseOrigin = `http://127.0.0.1:${mockSupabasePort}`;
      const jwksUrl = `${mockSupabaseOrigin}/.well-known/jwks.json`;

      const now = Math.floor(Date.now() / 1000);
      const userAJwt = signEs256Jwt(privateKey, { sub: USER_A_ID, aud: 'authenticated', role: 'authenticated', email: 'kael@riftide.gg', is_anonymous: false, iat: now, exp: now + 3600 });
      const userBJwt = signEs256Jwt(privateKey, { sub: USER_B_ID, aud: 'authenticated', role: 'authenticated', email: 'rival@riftide.gg', is_anonymous: false, iat: now, exp: now + 3600 });
      const expiredJwt = signEs256Jwt(privateKey, { sub: USER_A_ID, aud: 'authenticated', role: 'authenticated', iat: now - 600, exp: now - 120 });
      const badSigJwt = `${userAJwt.split('.')[0]}.${userAJwt.split('.')[1]}.${'A'.repeat(86)}`;

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-sb-e2e-'));
      for (const sub of ['saves', 'journal', 'raids', 'recordings', 'rosters', 'state']) {
        fs.mkdirSync(path.join(tmpDir, sub), { recursive: true });
      }

      const lobbyPort = await getFreePort();
      let lobbyProc: ChildProcess | null = null;
      let gwServer: http.Server | null = null;
      let client1: OnlineClient | null = null;
      let client2: OnlineClient | null = null;

      try {
        clearJwksCache?.();

        // 1. ES256 JWKS verification (valid, expired, bad signature)
        const verifiedA = await verifySupabaseJwt(userAJwt, { jwksUrl });
        expect(verifiedA.sub).toBe(USER_A_ID);
        await expect(verifySupabaseJwt(expiredJwt, { jwksUrl })).rejects.toThrow(/expired/i);
        await expect(verifySupabaseJwt(badSigJwt, { jwksUrl })).rejects.toThrow(/signature/i);

        // 2. Start C++ combat_server lobby + gateway wired to mock Supabase
        lobbyProc = spawn(
          SERVER_BIN,
          ['lobby', '--transport', 'ws', '--bind', '127.0.0.1', '--port', String(lobbyPort), '--saves', path.join(tmpDir, 'saves'), '--poses', path.join(REPO_ROOT, 'poses'), '--queue-wait', '1', '--raid-ports', '27120:27135'], // own raid ports: the online specs run in parallel
          { cwd: tmpDir, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let lobbyReady = false;
        lobbyProc.stdout?.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes('lobby (ws) on ')) lobbyReady = true;
        });
        await waitForCondition(() => lobbyReady, 5000);

        const gameTokenSecret = 'super-secret-game-hmac-key';
        gwServer = createGatewayServer({
          lobbyHost: '127.0.0.1',
          lobbyPort,
          raidPortMin: 27120,
          raidPortMax: 27135,
          distDir: path.join(WEB_ROOT, 'dist'),
          supabaseUrl: mockSupabaseOrigin,
          supabaseAnonKey: 'test-anon-key',
          supabaseJwksUrl: jwksUrl,
          supabaseServiceRoleKey: 'test-service-role',
          gameTokenSecret,
          dataDir: tmpDir,
          enableSyncWorker: true,
        });
        const gatewayPort = await listenEphemeral(gwServer);
        const gatewayOrigin = `http://127.0.0.1:${gatewayPort}`;
        const lobbyUrl = `ws://127.0.0.1:${gatewayPort}/ws/lobby`;

        // 3. /api/server-info reports supabase mode, CORS preflight returns 204, and HTML injects __RIFTIDE_SERVER_AUTH__
        const infoJson = (await (await fetch(`${gatewayOrigin}/api/server-info`)).json()) as { auth?: { mode?: string } };
        expect(infoJson.auth?.mode).toBe('supabase');

        const corsRes = await fetch(`${gatewayOrigin}/api/auth/session`, {
          method: 'OPTIONS',
          headers: { Origin: 'https://riftide.vercel.app', 'Access-Control-Request-Method': 'POST' },
        });
        expect(corsRes.status).toBe(204);
        expect(corsRes.headers.get('access-control-allow-origin')).toBe('*');

        const indexHtml = await (await fetch(`${gatewayOrigin}/`)).text();
        expect(indexHtml).toContain('window.__RIFTIDE_SERVER_AUTH__=');
        expect(indexHtml).toContain('"mode":"supabase"');

        // 4. User A claims 'kael' (200); User B gets 409 callsign_taken
        const claimARes = await fetch(`${gatewayOrigin}/api/auth/session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userAJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ callsign: 'kael' }),
        });
        expect(claimARes.status).toBe(200);
        const claimAJson = (await claimARes.json()) as { userId: string; callsign: string; lobbyToken: string };
        expect(claimAJson.lobbyToken).toBe(deriveServerLobbyToken(USER_A_ID, 'kael', gameTokenSecret));

        const claimBRes = await fetch(`${gatewayOrigin}/api/auth/session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userBJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ callsign: 'kael' }),
        });
        expect(claimBRes.status).toBe(409);
        expect(((await claimBRes.json()) as { error?: string }).error).toBe('callsign_taken');

        // 5. Device #1 enters bot-filled raid & ticks to confirmedTick >= 15 with 0 mismatches
        const sim1 = await loadCitadelSim();
        let st1: OnlineLobbyState | null = null;
        let raidReadyInfo: { localActor: number; floor: string } | null = null;
        client1 = new OnlineClient(sim1, {
          onLobbyChange: (s) => { st1 = s; },
          onRaidReady: (info) => { raidReadyInfo = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        client1.connectLobby(lobbyUrl, 'kael', '', claimAJson.lobbyToken);
        await waitForCondition(() => st1?.status === 'connected', 5000);
        expect(client1.setClass('wizard')).toBe(true);
        await sleep(60);
        expect(client1.setReady(true, true, 'citadel_grounds')).toBe(true);

        await waitForCondition(() => raidReadyInfo !== null, 12_000, () => {
          if (client1!.isInRaid()) client1!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        let netStatus = client1.stepRaidTick({ moveX: 0.6, moveZ: 0, aimYaw: 0, cmdMask: 1 << CMD.LIGHT });
        await waitForCondition(() => (netStatus?.confirmedTick ?? 0) >= 15, 6000, () => {
          netStatus = client1!.stepRaidTick({ moveX: 0.3, moveZ: 0, aimYaw: 0.1, cmdMask: 0 });
        });
        expect(netStatus!.mismatches).toBe(0);
        const preDisconnectTick = netStatus!.confirmedTick;

        // 6. Disconnect & rejoin on Device #2 with a freshly minted ES256 JWT (zero shared localStorage)
        client1.disconnectAll();
        await sleep(150);

        const freshUserAJwt = signEs256Jwt(privateKey, { sub: USER_A_ID, aud: 'authenticated', role: 'authenticated', email: 'kael@riftide.gg', is_anonymous: false, iat: now + 1, exp: now + 7200 });
        const device2Res = await fetch(`${gatewayOrigin}/api/auth/session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${freshUserAJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ callsign: 'kael' }),
        });
        expect(device2Res.status).toBe(200);
        const device2Json = (await device2Res.json()) as { lobbyToken: string };
        expect(device2Json.lobbyToken).toBe(claimAJson.lobbyToken);

        const sim2 = await loadCitadelSim();
        let rejoinReadyInfo: { localActor: number; floor: string } | null = null;
        client2 = new OnlineClient(sim2, {
          onLobbyChange: () => {},
          onRaidReady: (info) => { rejoinReadyInfo = info; },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        client2.connectLobby(lobbyUrl, 'kael', '', device2Json.lobbyToken);
        await waitForCondition(() => rejoinReadyInfo !== null, 10_000, () => {
          if (client2!.isInRaid()) client2!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        expect(rejoinReadyInfo!.localActor).toBe(raidReadyInfo!.localActor);

        let rejoinStatus = client2.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        await waitForCondition(() => (rejoinStatus?.confirmedTick ?? 0) > preDisconnectTick, 5000, () => {
          rejoinStatus = client2!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        });
        expect(rejoinStatus!.mismatches).toBe(0);

        // 7. Gateway sync worker pushes sync_authoritative_save to mock PostgREST
        await waitForCondition(
          () => syncedSaves.some((s) => s.p_user_id === USER_A_ID && s.p_callsign === 'kael'),
          8000,
          () => {
            if (client2!.isInRaid()) client2!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          }
        );
        expect(syncedSaves.some((s) => s.p_user_id === USER_A_ID && s.p_callsign === 'kael')).toBe(true);
        expect(Array.isArray(ledgerRows)).toBe(true);
        expect(Array.isArray(raidResults)).toBe(true);
      } finally {
        client1?.disconnectAll();
        client2?.disconnectAll();
        await closeServer(gwServer);
        await closeServer(mockSupabaseServer);
        clearJwksCache?.();
        if (lobbyProc && !lobbyProc.killed) lobbyProc.kill('SIGTERM');
        await sleep(150);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    35_000
  );
});
