#!/usr/bin/env node
/**
 * Combined Macro-Raid Load Soak & Gateway Telemetry Throughput Runner (Epic 10, #24).
 * 1. Invokes build/net/combat_multi_soak (8-10+ concurrent 12-15p raids with server LOS culling).
 * 2. Runs concurrent HTTP telemetry + feedback + healthz ingestion against riftide-gateway.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANONICAL_CLASS_IDS, MACRO_RAID_LIMITS } from './phase1-contract.mjs';
import { createGatewayServer } from './riftide-gateway.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SOAK_BIN = path.join(REPO_ROOT, 'build', 'net', 'combat_multi_soak');

function parseArgs(argv) {
  const opts = {
    raids: 10,
    ticks: 600,
    peersPerRaid: 8,
    telemetryRequests: 300,
    concurrency: 20,
    json: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--raids' && v) { opts.raids = Number(v); i++; }
    else if (k === '--ticks' && v) { opts.ticks = Number(v); i++; }
    else if (k === '--peers-per-raid' && v) { opts.peersPerRaid = Number(v); i++; }
    else if (k === '--telemetry-requests' && v) { opts.telemetryRequests = Number(v); i++; }
    else if (k === '--concurrency' && v) { opts.concurrency = Number(v); i++; }
    else if (k === '--json') { opts.json = true; }
  }
  return opts;
}

function percentile(arr, q) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[idx];
}

async function runTelemetrySoak(totalRequests, concurrency) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-load-soak-'));
  const distDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<html><head></head><body>ok</body></html>', 'utf8');

  const server = createGatewayServer({
    host: '127.0.0.1',
    port: 0,
    lobbyHost: '127.0.0.1',
    lobbyPort: 1,
    distDir,
    dataDir: tmpDir,
    telemetryRateLimitPerMin: 100_000,
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  const origin = `http://127.0.0.1:${addr.port}`;

  const latenciesMs = [];
  let errors = 0;
  let nextIdx = 0;
  const startedMs = performance.now();

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) break;
      const isFeedback = idx % 5 === 0;
      const t0 = performance.now();
      try {
        const res = await fetch(`${origin}${isFeedback ? '/api/feedback' : '/api/telemetry/client'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isFeedback
              ? {
                  category: 'performance',
                  severity: 'low',
                  summary: `Load soak report #${idx}`,
                  details: 'Synthetic concurrent telemetry soak check.',
                  raidId: (idx % 10) + 1,
                  callsign: `raider_${idx % 100}`,
                  queueMode: idx % 2 === 0 ? 'solos' : 'trios',
                  fpsAvg: 59.8,
                }
              : {
                  raidId: (idx % 10) + 1,
                  callsign: `raider_${idx % 100}`,
                  classId: CANONICAL_CLASS_IDS[idx % CANONICAL_CLASS_IDS.length],
                  queueMode: idx % 2 === 0 ? 'solos' : 'trios',
                  fpsBuckets: { lt30: 0, f30_45: 2, f45_55: 8, f55_60: 140, gt60: 450 },
                  wsDisconnects: idx % 20 === 0 ? 1 : 0,
                  wsRejoins: idx % 20 === 0 ? 1 : 0,
                  avgFps: 59.6,
                  rttMs: 42,
                }
          ),
        });
        if (!res.ok) errors++;
      } catch {
        errors++;
      }
      latenciesMs.push(performance.now() - t0);
    }
  };

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const elapsedSec = (performance.now() - startedMs) / 1000;
    const storeStats = server.getTelemetryStore().getStats();
    return {
      totalRequests,
      errors,
      elapsedSec: Math.round(elapsedSec * 1000) / 1000,
      throughputReqPerSec: Math.round((totalRequests / elapsedSec) * 10) / 10,
      p50Ms: Math.round(percentile(latenciesMs, 0.5) * 100) / 100,
      p95Ms: Math.round(percentile(latenciesMs, 0.95) * 100) / 100,
      p99Ms: Math.round(percentile(latenciesMs, 0.99) * 100) / 100,
      rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100,
      storeStats,
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!fs.existsSync(SOAK_BIN)) {
    console.error(`[load-soak] Missing ${SOAK_BIN}. Build it with: cmake --build build/net --target combat_multi_soak`);
    process.exit(1);
  }

  const minPlayersExpected = opts.raids * MACRO_RAID_LIMITS.SOLOS_PLAYERS;
  const soakRun = spawnSync(
    SOAK_BIN,
    [
      '--poses',
      path.join(REPO_ROOT, 'poses'),
      '--raids',
      String(opts.raids),
      '--ticks',
      String(opts.ticks),
      '--peers-per-raid',
      String(opts.peersPerRaid),
      '--los-culling',
      '--json',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );

  if (soakRun.status !== 0) {
    console.error('[load-soak] combat_multi_soak failed:', soakRun.stderr || soakRun.stdout);
    process.exit(soakRun.status ?? 1);
  }

  const cppSummary = JSON.parse(soakRun.stdout.trim().split('\n').pop() || '{}');
  const telemetrySummary = await runTelemetrySoak(opts.telemetryRequests, opts.concurrency);
  const passed =
    Boolean(cppSummary.passed) &&
    Number(cppSummary.concurrentPlayers || 0) >= minPlayersExpected &&
    telemetrySummary.errors === 0;

  const combined = { passed, cppSoak: cppSummary, telemetryIngestion: telemetrySummary };
  if (opts.json) {
    console.log(JSON.stringify(combined, null, 2));
  } else {
    console.log('=== Riftide Macro-Raid Load Soak + Telemetry Ingestion ===');
    console.log(
      `Sim+LOS: raids=${cppSummary.raids} (solos=${cppSummary.solosRaids}, trios=${cppSummary.triosRaids}), ` +
        `players=${cppSummary.concurrentPlayers}, actors=${cppSummary.totalActors}, ticks=${cppSummary.totalTicksStepped}`
    );
    console.log(
      `60 Hz Tick Latency: p50=${cppSummary.tickMs?.p50?.toFixed(3)}ms, ` +
        `p95=${cppSummary.tickMs?.p95?.toFixed(3)}ms (< 16.67ms), p99=${cppSummary.tickMs?.p99?.toFixed(3)}ms, ` +
        `CPU=${(cppSummary.cpuUserSec + cppSummary.cpuSysSec).toFixed(2)}s, peakRSS=${cppSummary.peakRssMb?.toFixed(1)}MB`
    );
    console.log(
      `Telemetry Gateway: ${telemetrySummary.totalRequests} reqs in ${telemetrySummary.elapsedSec}s ` +
        `(${telemetrySummary.throughputReqPerSec} req/s, p95=${telemetrySummary.p95Ms}ms, errors=${telemetrySummary.errors})`
    );
    console.log(`Status: ${passed ? 'PASS' : 'FAIL'}`);
  }
  if (!passed) process.exit(1);
}

void main();
