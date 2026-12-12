import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { submitFeedback } from '../src/ui/feedbackModal';

const WEB_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');
const SERVER_BIN = path.join(REPO_ROOT, 'build', 'net', 'combat_server');
const MIGRATION_000003 = path.join(REPO_ROOT, 'supabase', 'migrations', '20261209000003_raid_telemetry_and_feedback.sql');
const BACKUP_SCRIPT = path.join(REPO_ROOT, 'deploy', 'backup.sh');

interface GatewayModule {
  createGatewayServer: (cfg: Record<string, unknown>) => http.Server & {
    getTelemetryStore?: () => { getStats: () => Record<string, number> };
  };
}

interface TelemetryStoreModule {
  summarizeRaidMetrics: (header: Record<string, unknown>, results: Array<Record<string, unknown>>) => Record<string, unknown>;
}

function listenEphemeral(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') resolve(addr.port);
      else reject(new Error('Failed to bind port'));
    });
  });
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

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitForCondition(cond: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cond()) return;
    await sleep(25);
  }
  throw new Error(`Condition timed out after ${timeoutMs}ms`);
}

describe('Epic 10: Gateway Healthz, Webhook Alerts, Graceful Drain & Telemetry', () => {
  it('serves /healthz with rich metrics, returns 503 when down, and emits webhook alerts on transitions', async () => {
    // @ts-expect-error -- runtime ESM gateway outside web/ tsconfig root
    const { createGatewayServer } = (await import('../../deploy/riftide-gateway.mjs')) as GatewayModule;

    const webhookEvents: Array<Record<string, unknown>> = [];
    const webhookSrv = http.createServer(async (req, res) => {
      if (req.method === 'POST') {
        webhookEvents.push(await readReqJson(req));
        res.writeHead(200);
        res.end('ok');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const webhookPort = await listenEphemeral(webhookSrv);

    const dummyLobby = net.createServer();
    const lobbyPort = await new Promise<number>((resolve) => {
      dummyLobby.listen(0, '127.0.0.1', () => {
        const addr = dummyLobby.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-ep10-health-'));
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<html><head></head><body>ok</body></html>', 'utf8');

    const gw = createGatewayServer({
      lobbyHost: '127.0.0.1',
      lobbyPort,
      distDir,
      dataDir: tmpDir,
      version: 'v1.1.0-test',
      healthAlertWebhookUrl: `http://127.0.0.1:${webhookPort}/hook`,
      healthAlertCooldownMs: 0,
      healthCheckIntervalMs: 0,
      getActiveRaids: () => 3,
    });

    try {
      const gwPort = await listenEphemeral(gw);
      const base = `http://127.0.0.1:${gwPort}`;

      const h1 = await fetch(`${base}/healthz`);
      expect(h1.status).toBe(200);
      const j1 = (await h1.json()) as Record<string, unknown>;
      expect(j1.ok).toBe(true);
      expect(j1.draining).toBe(false);
      expect(j1.lobbyUp).toBe(true);
      expect(j1.activeRaids).toBe(3);
      expect(j1.version).toBe('v1.1.0-test');
      expect(typeof j1.uptimeSec).toBe('number');
      expect(typeof j1.rssMb).toBe('number');
      expect(webhookEvents.length).toBe(0);

      // Stop lobby TCP listener -> /healthz returns 503 and triggers health_failed webhook
      await new Promise<void>((resolve) => dummyLobby.close(() => resolve()));
      const h2 = await fetch(`${base}/healthz`);
      expect(h2.status).toBe(503);
      const j2 = (await h2.json()) as Record<string, unknown>;
      expect(j2.ok).toBe(false);
      expect(j2.lobbyUp).toBe(false);
      await waitForCondition(() => webhookEvents.some((e) => e.event === 'health_failed'), 2000);

      // Re-open lobby TCP listener -> /healthz returns 200 and triggers health_recovered webhook
      await new Promise<void>((resolve) => dummyLobby.listen(lobbyPort, '127.0.0.1', () => resolve()));
      const h3 = await fetch(`${base}/healthz`);
      expect(h3.status).toBe(200);
      await waitForCondition(() => webhookEvents.some((e) => e.event === 'health_recovered'), 2000);
    } finally {
      await closeServer(gw);
      await closeServer(webhookSrv);
      await new Promise<void>((resolve) => dummyLobby.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces fail-closed /api/drain auth and gracefully drains live combat_server lobby via SIGUSR1', async () => {
    expect(fs.existsSync(SERVER_BIN), `Expected built combat_server at ${SERVER_BIN}`).toBe(true);
    // @ts-expect-error -- runtime ESM gateway outside web/ tsconfig root
    const { createGatewayServer } = (await import('../../deploy/riftide-gateway.mjs')) as GatewayModule;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-ep10-drain-'));
    for (const sub of ['saves', 'journal', 'raids', 'recordings', 'rosters', 'state', 'dist']) {
      fs.mkdirSync(path.join(tmpDir, sub), { recursive: true });
    }
    fs.writeFileSync(path.join(tmpDir, 'dist', 'index.html'), '<html><head></head><body>ok</body></html>', 'utf8');

    const lobbyPort = await getFreePort();
    let lobbyProc: ChildProcess | null = null;
    let gwNoToken: http.Server | null = null;
    let gwWithToken: http.Server | null = null;

    try {
      // 1. Fail-closed check when DRAIN_TOKEN is unset
      gwNoToken = createGatewayServer({
        lobbyHost: '127.0.0.1',
        lobbyPort,
        distDir: path.join(tmpDir, 'dist'),
        dataDir: tmpDir,
      });
      const noTokPort = await listenEphemeral(gwNoToken);
      const resNoTok = await fetch(`http://127.0.0.1:${noTokPort}/api/drain`, { method: 'POST' });
      expect(resNoTok.status).toBe(503);
      await closeServer(gwNoToken);
      gwNoToken = null;

      // 2. Spawn live combat_server lobby with --los-culling
      let lobbyReady = false;
      let drainCompleteLog = false;
      let exitCode: number | null = null;
      lobbyProc = spawn(
        SERVER_BIN,
        [
          'lobby',
          '--transport',
          'ws',
          '--bind',
          '127.0.0.1',
          '--port',
          String(lobbyPort),
          '--saves',
          path.join(tmpDir, 'saves'),
          '--poses',
          path.join(REPO_ROOT, 'poses'),
          '--queue-wait',
          '1',
          '--raid-ports', // own raid ports: the online specs run in parallel
          '27160:27175',
          '--los-culling',
        ],
        { cwd: tmpDir, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      lobbyProc.stdout?.on('data', (chunk: Buffer) => {
        const s = chunk.toString();
        if (s.includes('lobby (ws) on ')) lobbyReady = true;
        if (s.includes('lobby drain complete')) drainCompleteLog = true;
      });
      lobbyProc.on('exit', (code) => {
        exitCode = code;
      });

      await waitForCondition(() => lobbyReady && fs.existsSync(path.join(tmpDir, 'state', 'lobby_status.json')), 5000);
      const initialStatus = JSON.parse(fs.readFileSync(path.join(tmpDir, 'state', 'lobby_status.json'), 'utf8')) as {
        losCulling?: boolean;
        draining?: boolean;
      };
      expect(initialStatus.losCulling).toBe(true);
      expect(initialStatus.draining).toBe(false);

      gwWithToken = createGatewayServer({
        lobbyHost: '127.0.0.1',
        lobbyPort,
        lobbyPid: lobbyProc.pid,
        drainToken: 'super-secret-drain-token',
        distDir: path.join(tmpDir, 'dist'),
        dataDir: tmpDir,
      });
      const gwPort = await listenEphemeral(gwWithToken);

      expect((await fetch(`http://127.0.0.1:${gwPort}/healthz`)).status).toBe(200);

      // Wrong bearer token -> 401
      const badDrain = await fetch(`http://127.0.0.1:${gwPort}/api/drain`, {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
      });
      expect(badDrain.status).toBe(401);

      // Valid bearer token -> signals SIGUSR1 and lobby exits cleanly with code 0
      const okDrain = await fetch(`http://127.0.0.1:${gwPort}/api/drain`, {
        method: 'POST',
        headers: { Authorization: 'Bearer super-secret-drain-token' },
      });
      expect(okDrain.status).toBe(200);
      const drainJson = (await okDrain.json()) as { ok?: boolean; draining?: boolean; signaledLobby?: boolean };
      expect(drainJson.ok).toBe(true);
      expect(drainJson.draining).toBe(true);
      expect(drainJson.signaledLobby).toBe(true);

      await waitForCondition(() => exitCode !== null, 5000);
      expect(exitCode).toBe(0);
      expect(drainCompleteLog).toBe(true);

      const postDrainHealth = await fetch(`http://127.0.0.1:${gwPort}/healthz`);
      expect(postDrainHealth.status).toBe(503);
      const postJson = (await postDrainHealth.json()) as { draining?: boolean };
      expect(postJson.draining).toBe(true);
    } finally {
      await closeServer(gwNoToken);
      await closeServer(gwWithToken);
      if (lobbyProc && lobbyProc.exitCode === null) lobbyProc.kill('SIGKILL');
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates & persists client telemetry, player feedback, CORS, rate-limits, PostgREST RPCs & raid metrics', async () => {
    // @ts-expect-error -- runtime ESM gateway outside web/ tsconfig root
    const { createGatewayServer } = (await import('../../deploy/riftide-gateway.mjs')) as GatewayModule;
    // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
    const { summarizeRaidMetrics } = (await import('../../deploy/telemetry-store.mjs')) as TelemetryStoreModule;

    const rpcCalls: Array<{ fn: string; body: Record<string, unknown> }> = [];
    const mockSupabase = http.createServer(async (req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'POST' && u.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = u.pathname.split('/').pop() || '';
        const body = await readReqJson(req);
        rpcCalls.push({ fn, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(fn === 'submit_player_feedback' ? JSON.stringify('99999999-9999-4999-8999-999999999999') : 'null');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const sbPort = await listenEphemeral(mockSupabase);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-ep10-tel-'));
    fs.mkdirSync(path.join(tmpDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'dist', 'index.html'), '<html><head></head><body>ok</body></html>', 'utf8');

    const gw = createGatewayServer({
      lobbyHost: '127.0.0.1',
      lobbyPort: 1,
      distDir: path.join(tmpDir, 'dist'),
      dataDir: tmpDir,
      allowedOrigins: ['https://play.riftide.gg'],
      supabaseUrl: `http://127.0.0.1:${sbPort}`,
      supabaseServiceRoleKey: 'service-role-secret',
      telemetryRateLimitPerMin: 5,
    });

    try {
      const gwPort = await listenEphemeral(gw);
      const origin = `http://127.0.0.1:${gwPort}`;

      // Disallowed CORS origin rejected
      const badCors = await fetch(`${origin}/api/telemetry/client`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(badCors.status).toBe(403);

      // Null-byte / traversal safety
      const badPath = await fetch(`${origin}/%00secret`);
      expect(badPath.status).toBe(400);

      // Invalid telemetry payload rejected
      const badTel = await fetch(`${origin}/api/telemetry/client`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId: 'invalid_class', fpsBuckets: { lt30: -5 } }),
      });
      expect(badTel.status).toBe(400);

      // Valid client telemetry -> 202 + JSONL + PostgREST RPC
      const goodTel = await fetch(`${origin}/api/telemetry/client`, {
        method: 'POST',
        headers: { Origin: 'https://play.riftide.gg', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          raidId: 77,
          callsign: 'kael',
          classId: 'sword',
          queueMode: 'trios',
          mapId: 'rupture_valley',
          fpsBuckets: { lt30: 1, f30_45: 3, f45_55: 10, f55_60: 120, gt60: 400 },
          wsDisconnects: 1,
          wsRejoins: 1,
          avgFps: 59.4,
          rttMs: 44,
        }),
      });
      expect(goodTel.status).toBe(202);
      expect(goodTel.headers.get('access-control-allow-origin')).toBe('https://play.riftide.gg');

      // Feedback submission via feedbackModal.ts helper -> 201 + DB UUID + JSONL
      const fbRes = await submitFeedback(
        {
          category: 'bug',
          severity: 'high',
          summary: 'Smoke cloud lingered visually after timer',
          details: 'Occurred near north courtyard.',
          context: { callsign: 'kael', classId: 'wizard', mapId: 'citadel_grounds', queueMode: 'solos', raidId: 77, fpsAvg: 58 },
        },
        { endpointOrigin: origin }
      );
      expect(fbRes.ok).toBe(true);
      expect(fbRes.id).toBe('99999999-9999-4999-8999-999999999999');

      expect(rpcCalls.map((c) => c.fn)).toEqual(['ingest_raid_telemetry', 'submit_player_feedback']);
      const telFiles = fs.readdirSync(path.join(tmpDir, 'telemetry'));
      expect(telFiles.some((f) => f.startsWith('client-'))).toBe(true);
      expect(telFiles.some((f) => f.startsWith('feedback-'))).toBe(true);

      // Rate limit triggers 429 after limit=5
      for (let i = 0; i < 4; i++) {
        await fetch(`${origin}/api/telemetry/client`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fpsBuckets: { gt60: 10 } }),
        });
      }
      const rateLimited = await fetch(`${origin}/api/telemetry/client`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fpsBuckets: { gt60: 10 } }),
      });
      expect(rateLimited.status).toBe(429);

      // summarizeRaidMetrics sanity
      const summary = summarizeRaidMetrics(
        { players: [{ name: 'a', team: 1 }, { name: 'b', team: 1 }, { name: 'c', team: 1 }, { name: 'bot', team: 2, bot: 'normal' }] },
        [
          { outcome: 'extracted', home: [{ rarity: 5 }, { rarity: 3 }], counts: { downs: 1, revives: 1 } },
          { outcome: 'died', counts: { players: 1, downs: 1 } },
        ]
      );
      expect(summary.queue_mode).toBe('trios');
      expect(summary.human_count).toBe(3);
      expect(summary.bot_count).toBe(1);
      expect(summary.pvp_deaths).toBe(1);
      expect(summary.downs_count).toBe(2);
      expect(summary.revives_count).toBe(1);
    } finally {
      await closeServer(gw);
      await closeServer(mockSupabase);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies Supabase migration 000003 schema & RLS and executes deploy/backup.sh with rotation', async () => {
    const sql = fs.readFileSync(MIGRATION_000003, 'utf8');
    expect(sql).toContain('ALTER TABLE public.raid_runs');
    expect(sql).toContain('durability_shatters');
    expect(sql).toContain('anomalous_drop_trade_flags');
    expect(sql).toContain('fps_buckets');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.player_feedback');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ingest_raid_telemetry');
    expect(sql).toContain('submit_player_feedback');
    expect(sql).toContain('TO service_role');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-ep10-backup-'));
    const dataDir = path.join(tmpRoot, 'data');
    const backupDir = path.join(tmpRoot, 'backups');
    fs.mkdirSync(path.join(dataDir, 'saves'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'saves', 'kael.json'), '{"name":"kael","rev":1}\n', 'utf8');

    try {
      execFileSync(BACKUP_SCRIPT, ['--data-dir', dataDir, '--backup-dir', backupDir, '--skip-db', '--max-backups', '1'], {
        encoding: 'utf8',
      });
      await sleep(1100);
      execFileSync(BACKUP_SCRIPT, ['--data-dir', dataDir, '--backup-dir', backupDir, '--skip-db', '--max-backups', '1'], {
        encoding: 'utf8',
      });

      const archives = fs.readdirSync(backupDir).filter((f) => f.endsWith('.tar.gz'));
      const manifests = fs.readdirSync(backupDir).filter((f) => f.endsWith('.sha256'));
      expect(archives.length).toBe(1);
      expect(manifests.length).toBe(1);

      execFileSync('sha256sum', ['-c', manifests[0]], { cwd: backupDir, encoding: 'utf8' });
      const tarList = execFileSync('tar', ['-tzf', path.join(backupDir, archives[0])], { encoding: 'utf8' });
      expect(tarList).toContain('./saves/kael.json');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('builds apikey-only headers for sb_secret_ keys and Bearer headers for legacy JWT service_role keys', async () => {
    // @ts-expect-error -- runtime ESM helper outside web/ tsconfig root
    const { buildSupabaseServiceHeaders } = (await import('../../deploy/supabase-jwt.mjs')) as {
      buildSupabaseServiceHeaders: (k: string) => Record<string, string>;
    };

    const opaque = buildSupabaseServiceHeaders('sb_secret_test_key_123');
    expect(opaque.apikey).toBe('sb_secret_test_key_123');
    expect(opaque.Authorization).toBeUndefined();

    const legacy = buildSupabaseServiceHeaders('eyJhbGciOiJIUzI1NiJ9.payload.sig');
    expect(legacy.apikey).toBe('eyJhbGciOiJIUzI1NiJ9.payload.sig');
    expect(legacy.Authorization).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');
  });
});
