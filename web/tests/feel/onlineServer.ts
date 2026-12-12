// A throwaway Riftide Online stack for the multiplayer feel harness (docs/testing/feel-harness.md): the
// combat_server lobby (it spawns the raid servers) and deploy/riftide-gateway.mjs, on free ports, with a scratch
// data dir, as deploy/start-online.sh runs them (without its fixed poses dir, which this needs to patch). The lobby reads a scratch copy of poses/ whose net.json is patched
// for a test raid (no bot fill, `squads` teams start it, a short queue, the raid level and free raid ports); the
// client's content hash covers net.json, so the gateway serves a scratch dist whose poses-bundle.json carries the
// same text. Nothing outside the scratch dir is written.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWalkGrid } from '../../tools/mapWalkGrid';
import type { ArenaJson } from '../../tools/compile_map';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const SERVER_BIN = process.env.SERVER_BIN || path.join(REPO_ROOT, 'build', 'net', 'combat_server');
const DIST = path.join(REPO_ROOT, 'web', 'dist');

export interface OnlineServerOptions {
  /** The raid level, a path from the repo root (default sunken_vault: squad starts 17.6 m apart). */
  level?: string;
  /** Teams that start a raid at once (default 2: a squad and a rival). */
  squads?: number;
  squadSize?: number;
  queueWaitS?: number;
  /** Take the level's monsters out (default true). */
  calm?: boolean;
  /** SPEC-0034. Stage the encounter in a temporary server fixture only. */
  cacheEncounter?: boolean;
  /** #76. Place two solo starts inside one exit in a scratch copy of Sunken Vault. */
  settlementEncounter?: boolean;
  stoneEncounter?: boolean;
  /** #23 and #81. Give the scratch seller one extracted item for a trade with the buyer. */
  marketEncounter?: boolean;
}

export interface OnlineServer {
  /** The page to open (?trace=1 is added by the caller). */
  httpUrl: string;
  /** The lobby's WebSocket URL through the gateway. */
  lobbyUrl: string;
  root: string;
  logs: string[];
  stop(): Promise<void>;
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

/** `count` consecutive free ports above the usual 8080 / 27015-27031 defaults. */
async function freePorts(count: number): Promise<number> {
  for (let tries = 0; tries < 50; tries++) {
    const base = 40000 + Math.floor(Math.random() * 20000);
    let ok = true;
    for (let p = base; p < base + count && ok; p++) ok = await portFree(p);
    if (ok) return base;
  }
  throw new Error('no free port range');
}

function patchNet(text: string, o: Required<OnlineServerOptions>, raidPorts: [number, number]): string {
  const doc = JSON.parse(text) as Record<string, unknown> & { lobby: Record<string, unknown> };
  const { queues: _q, level_policies: _p, ...lobby } = doc.lobby;
  void _q;
  void _p;
  doc.lobby = {
    ...lobby,
    squads: o.squads,
    squad_size: o.squadSize,
    queue_wait_s: o.queueWaitS,
    bot_fill: { enabled: false, level: 'normal' },
  };
  doc.level = o.level;
  doc.raid_ports = raidPorts;
  return JSON.stringify(doc, null, 2);
}

async function waitHttp(url: string, ms: number, died: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    if (died()) throw new Error(`a server process exited before ${url} came up`);
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() > end) throw new Error(`${url} not up after ${ms} ms`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

function pipeLogs(proc: ChildProcess, tag: string, logs: string[]): void {
  const push = (b: Buffer) => {
    for (const line of b.toString().split('\n')) if (line.trim()) logs.push(`[${tag}] ${line}`);
  };
  proc.stdout?.on('data', push);
  proc.stderr?.on('data', push);
}

interface CalmLevel {
  spawns: unknown[];
  raid: { squad_starts: Array<Array<{ x: number; z: number }>> };
}

/**
 * Every other team's start moved a few metres from team 1's, on open ground with a short walk between (the map's
 * walk grid, tools/mapWalkGrid.ts), so a scripted rival reaches the squad without a gate or a maze in the way.
 */
function nearStarts(level: CalmLevel, visualFile: string): void {
  const grid = buildWalkGrid(level as unknown as ArenaJson, JSON.parse(fs.readFileSync(visualFile, 'utf8')));
  const starts = level.raid.squad_starts;
  const home = starts[0];
  const field = grid.distanceField([home[0]]);
  const open = (x: number, z: number) => grid.walk[grid.cellOf(x, z)] === 1;
  const offsets: Array<[number, number]> = [];
  for (const r of [5, 6, 7, 4]) for (const [dx, dz] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) offsets.push([dx * r, dz * r]);
  for (let t = 1; t < starts.length; t++) {
    const [dx, dz] = offsets.find(([ox, oz]) =>
      home.every((p) => open(p.x + ox * t, p.z + oz * t) && field[grid.cellOf(p.x + ox * t, p.z + oz * t)] <= 1.5 * Math.hypot(ox * t, oz * t) + 2)
    ) ?? [0, 0];
    if (dx === 0 && dz === 0) throw new Error('no open ground near team 1 for the other starts');
    starts[t] = home.map((p) => ({ ...p, x: p.x + dx * t, z: p.z + dz * t }));
  }
}

function seedMarketAccounts(data: string, poses: string): void {
  // Match the Mythic item in netcode/tests/market_test.cpp. The lobby fills all other save fields.
  const gear = {
    id: 'arming_sword', uid: 4243, fir: true, extracted: true, rarity: 5,
    perks: [3, 7, 0], mythic_passive_id: 2, dur: [2, 3], lives_remaining: 2, max_lives: 3,
  };
  const { version } = JSON.parse(fs.readFileSync(path.join(poses, 'save.json'), 'utf8'));
  const created = new Date().toISOString();
  for (const name of ['seller', 'buyer', 'guest']) {
    const save = {
      version, name, created, last_seen: created, level: 10, gold: 1000,
      verified_raider: name === 'guest' ? 0 : 1, hideout_trade_post: 1, stash: name === 'seller' ? [gear] : [],
    };
    fs.writeFileSync(path.join(data, 'saves', `${name}.json`), JSON.stringify(save));
  }
}

export async function startOnlineServer(opts: OnlineServerOptions = {}): Promise<OnlineServer> {
  const o: Required<OnlineServerOptions> = {
    level: opts.level ?? 'web/public/maps/sunken_vault.arena.json',
    squads: opts.squads ?? 2,
    squadSize: opts.squadSize ?? 4,
    queueWaitS: opts.queueWaitS ?? 3,
    calm: opts.calm ?? true,
    cacheEncounter: opts.cacheEncounter ?? false,
    settlementEncounter: opts.settlementEncounter ?? false,
    stoneEncounter: opts.stoneEncounter ?? false,
    marketEncounter: opts.marketEncounter ?? false,
  };
  if (!fs.existsSync(SERVER_BIN)) throw new Error(`no ${SERVER_BIN}: run \`make net-build\``);
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('no web/dist: run `cd web && npm run build`');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-feel-'));
  const poses = path.join(root, 'repo', 'poses');
  fs.cpSync(path.join(REPO_ROOT, 'poses'), poses, { recursive: true });
  if (o.stoneEncounter) {
    // SPEC-0003 AC-14. Only the temporary lobby gives new heroes a stone.
    const file = path.join(poses, 'expedition', 'classes.json');
    const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const entry of catalog.classes) entry.starting_kit.push('healing_stone');
    fs.writeFileSync(file, JSON.stringify(catalog));
  }
  // The maps, with the raid level's monsters taken out (`calm`): the server sends the level to every client at
  // join, so the clients play it too, and scripted players are not interrupted by a roaming pack.
  const maps = path.join(root, 'repo', 'web', 'public', 'maps');
  fs.cpSync(path.join(REPO_ROOT, 'web', 'public', 'maps'), maps, { recursive: true });
  if (o.cacheEncounter) {
    // Keep the compiled objective, loot tables and timers. Bring both opponents
    // within reach so the test measures replication independently of pathfinding.
    const file = path.join(root, 'repo', o.level);
    const level = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { places: [cache], sigils: [key] } = level.raid.objectives;
    level.spawns = [{ ...level.spawns[cache.boss_spawn], x: cache.x + 1.3, z: cache.z - 1.4 }];
    cache.boss_spawn = 0;
    Object.assign(level.raid.chests[key.chest], { x: cache.x, z: cache.z + 0.5 });
    level.raid.squad_starts.forEach((group: Array<{x: number; z: number}>, i: number) => {
      group.forEach(p => Object.assign(p, { x: cache.x + (i % 2 ? 1.3 : -1.3), z: cache.z }));
    });
    fs.writeFileSync(file, JSON.stringify(level));
    const config = path.join(poses, 'balance.json');
    const balance = JSON.parse(fs.readFileSync(config, 'utf8'));
    balance.fighters.bellwarden.max_hp = 1;
    fs.writeFileSync(config, JSON.stringify(balance));
    // Keep the boss stationary while slower browser clients load. Its first
    // real hit still goes through the normal damage and defeat paths.
    const actorFile = path.join(poses, 'actors.json');
    const actors = JSON.parse(fs.readFileSync(actorFile, 'utf8'));
    actors.kinds.bellwarden.brain.sight_m = 0.1;
    actors.kinds.bellwarden.brain.melee_m = 0.1;
    fs.writeFileSync(actorFile, JSON.stringify(actors));
  } else if (o.settlementEncounter) {
    const file = path.join(root, 'repo', o.level);
    const level = JSON.parse(fs.readFileSync(file, 'utf8'));
    level.spawns = [];
    level.raid.preset = 'test'; // One channel. No charge wait or minimum raid duration.
    const seam = level.raid.seams[0];
    level.raid.squad_starts.forEach((group: Array<{x: number; z: number}>, i: number) => {
      Object.assign(group[0], { x: seam.x + (i % 2 ? 0.85 : -0.85), z: seam.z });
    });
    fs.writeFileSync(file, JSON.stringify(level));
  } else if (o.calm) {
    const levelFile = path.join(root, 'repo', o.level);
    const level = JSON.parse(fs.readFileSync(levelFile, 'utf8')) as CalmLevel;
    level.spawns = [];
    nearStarts(level, levelFile.replace(/\.arena\.json$/, '.visual.json'));
    fs.writeFileSync(levelFile, JSON.stringify(level));
  }

  const base = await freePorts(6);
  const [gatewayPort, lobbyPort] = [base, base + 1];
  const raidPorts: [number, number] = [base + 2, base + 5];
  const netText = patchNet(fs.readFileSync(path.join(poses, 'net.json'), 'utf8'), o, raidPorts);
  fs.writeFileSync(path.join(poses, 'net.json'), netText);

  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist);
  for (const entry of fs.readdirSync(DIST)) {
    if (entry !== 'poses-bundle.json') fs.symlinkSync(path.join(DIST, entry), path.join(dist, entry));
  }
  const bundle = JSON.parse(fs.readFileSync(path.join(DIST, 'poses-bundle.json'), 'utf8')) as Record<string, unknown>;
  bundle.net = netText;
  if (o.stoneEncounter) bundle.classes = fs.readFileSync(path.join(poses, 'expedition', 'classes.json'), 'utf8');
  if (o.cacheEncounter) {
    bundle.balance = fs.readFileSync(path.join(poses, 'balance.json'), 'utf8');
    bundle.actors = fs.readFileSync(path.join(poses, 'actors.json'), 'utf8');
  }
  fs.writeFileSync(path.join(dist, 'poses-bundle.json'), JSON.stringify(bundle));

  const data = path.join(root, 'data');
  for (const d of ['saves', 'journal', 'raids', 'recordings', 'rosters', 'state', 'telemetry']) {
    fs.mkdirSync(path.join(data, d), { recursive: true });
  }
  if (o.marketEncounter) seedMarketAccounts(data, poses);

  const logs: string[] = [];
  const lobby = spawn(
    SERVER_BIN,
    ['lobby', '--transport', 'ws', '--port', String(lobbyPort), '--saves', path.join(data, 'saves'), '--poses', poses,
      '--queue-wait', String(o.queueWaitS), '--bind', '127.0.0.1'],
    { cwd: data, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  pipeLogs(lobby, 'lobby', logs);
  await new Promise((r) => setTimeout(r, 400));
  if (lobby.exitCode !== null) throw new Error(`combat_server lobby exited:\n${logs.join('\n')}`);

  const gateway = spawn(
    process.execPath,
    [path.join(REPO_ROOT, 'deploy', 'riftide-gateway.mjs'), '--port', String(gatewayPort), '--lobby-host', '127.0.0.1',
      '--lobby-port', String(lobbyPort), '--lobby-pid', String(lobby.pid), '--data-dir', data, '--dist', dist,
      '--raid-port-min', String(raidPorts[0]), '--raid-port-max', String(raidPorts[1])],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '', LOBBY_PORT: '' } }
  );
  pipeLogs(gateway, 'gateway', logs);
  const httpUrl = `http://127.0.0.1:${gatewayPort}`;
  try {
    await waitHttp(`${httpUrl}/`, 15_000, () => gateway.exitCode !== null || lobby.exitCode !== null);
  } catch (err) {
    gateway.kill('SIGKILL');
    lobby.kill('SIGKILL');
    throw new Error(`${String(err)}\n${logs.join('\n')}`);
  }

  const stopProc = (p: ChildProcess) =>
    new Promise<void>((resolve) => {
      if (p.exitCode !== null || p.signalCode !== null) return resolve();
      p.once('exit', () => resolve());
      p.kill('SIGTERM');
      setTimeout(() => p.kill('SIGKILL'), 3000).unref();
    });

  return {
    httpUrl,
    lobbyUrl: `ws://127.0.0.1:${gatewayPort}/ws/lobby`,
    root,
    logs,
    async stop() {
      await stopProc(gateway);
      await stopProc(lobby);
      if (!process.env.FEEL_KEEP_SERVER) fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
