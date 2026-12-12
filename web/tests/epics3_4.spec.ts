import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { OnlineClient, type OnlineLobbyState } from '../src/sim/onlineClient';
import { CMD, EV, RAID_OP, RAID_PLACE, type PlayerClassId } from '../src/sim/types';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const WEB_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '..');
const SERVER_BIN = path.join(REPO_ROOT, 'build', 'net', 'combat_server');
const GATEWAY_SCRIPT = path.join(REPO_ROOT, 'deploy', 'riftide-gateway.mjs');

async function loadMap(mapId: 'sunken_vault' | 'citadel_grounds') {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const arenaJson = fs.readFileSync(
    path.join(WEB_ROOT, 'public', 'maps', `${mapId}.arena.json`),
    'utf8'
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${mapId}.visual.json`), 'utf8')
  ) as CompiledVisualManifest;
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaJson);
  return { sim, manifest, posesBundle, arenaJson };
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

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForCondition(
  cond: () => boolean,
  timeoutMs: number,
  stepFn?: () => void
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (stepFn) stepFn();
    if (cond()) return;
    await sleep(25);
  }
  throw new Error(`Condition timed out after ${timeoutMs}ms`);
}

describe('Epic 3: No-Block Class Kits, Progressive Loot, Safe Pocket, Piles, Weight & Countdown', () => {
  it('Swordmaster E uses Sovereign Judgement (zzz_sw_judgement), never legacy guard_break; all 3 class kits fire cleanly', async () => {
    const { sim } = await loadMap('sunken_vault');

    // Swordmaster E skill must be zzz_sw_judgement (never guard_break)
    const swId = sim.startRaid('player', 3001);
    const swMoves = new Set<string>();
    for (let t = 0; t < 30; t++) {
      const mask = t === 0 ? 1 << CMD.SKILL_E : 0;
      sim.setInputAndStep(swId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: mask });
      const h = sim.getActors().find((a) => a.id === swId)!;
      if (h.moveName) swMoves.add(h.moveName);
    }
    expect(swMoves.has('zzz_sw_judgement')).toBe(true);
    expect(swMoves.has('guard_break')).toBe(false);

    // Ranger & Mage Q/E/R execute cleanly without any block event
    for (const cid of ['z_archer', 'wizard'] as PlayerClassId[]) {
      const heroId = sim.startRaid(cid, 3002);
      const seen = new Set<string>();
      for (const cmd of [CMD.SKILL_Q, CMD.SKILL_E, CMD.SKILL_R]) {
        for (let t = 0; t < 25; t++) {
          sim.setInputAndStep(heroId, {
            moveX: 0,
            moveZ: 0,
            aimYaw: 0,
            cmdMask: t === 0 ? 1 << cmd : 0,
          });
          const h = sim.getActors().find((a) => a.id === heroId)!;
          if (h.moveName) seen.add(h.moveName);
          for (const ev of sim.getEvents()) {
            expect(ev.type).not.toBe(EV.BLOCKED);
          }
        }
      }
      expect(seen.size).toBeGreaterThanOrEqual(2);
    }
  });

  it('supports progressive chest reveal, floor pile drop/pickup, carry weight/encumbrance, Safe Pocket (slot 0), and raid countdown', async () => {
    const { sim, manifest } = await loadMap('citadel_grounds');
    const heroId = sim.startRaid('player', 4040);

    // Check raid countdown status
    const status0 = sim.getRaidStatus(heroId);
    expect(status0.raidTickEnd).toBeGreaterThan(0);
    expect(status0.raidTicksLeft).toBeGreaterThan(0);
    expect(status0.heroDowned).toBe(false);

    // Check carry weight & worn durability fields
    const inv0 = sim.getHeroInventory(heroId);
    expect(inv0.safeSlot).toBe(0);
    expect(inv0.weightLimitGrams).toBeGreaterThan(0);
    expect(inv0.carriedGrams).toBeGreaterThan(0);
    expect(['light', 'medium', 'heavy', 'overweight']).toContain(inv0.encumbrance);
    expect(Object.keys(inv0.wornItems!).length).toBeGreaterThanOrEqual(1);

    // Teleport next to West Shrine Coffer (quiet flank room) and trigger progressive search
    const chest = manifest.chests[1] ?? manifest.chests[0];
    sim.teleportActor!(heroId, chest.x + 1.2, chest.z);
    sim.pushRaidAction(heroId, RAID_OP.OPEN, RAID_PLACE.CHEST, chest.index, -1, -1, 0);

    let sawRevealEvent = false;
    let sawScanning = false;
    for (let t = 0; t < 180; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      for (const ev of sim.getEvents()) {
        if (ev.type === EV.SEARCH_REVEAL) sawRevealEvent = true;
      }
      if (t === 5) {
        const chMid = sim.getChestInfo(heroId, chest.index);
        if (chMid.scanning) sawScanning = true;
      }
    }
    const chAfter = sim.getChestInfo(heroId, chest.index);
    const revealed = chAfter.slots.filter((s) => s.revealed);
    expect(revealed.length, `chAfter=${JSON.stringify(chAfter)}`).toBeGreaterThan(0);
    expect(sawRevealEvent || sawScanning).toBe(true);

    // Take revealed items into bag
    for (const item of revealed) {
      sim.pushRaidAction(heroId, RAID_OP.TAKE, RAID_PLACE.CHEST, chest.index, item.slot, -1, 0);
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    const invAfterTake = sim.getHeroInventory(heroId);
    expect(invAfterTake.bag.length).toBeGreaterThan(0);
    expect(invAfterTake.carriedGrams ?? 0).toBeGreaterThanOrEqual(inv0.carriedGrams ?? 0);

    // Drop a bag item onto the floor -> verify floor pile appears and can be looted back
    const dropItem = invAfterTake.bag[0];
    sim.pushRaidAction(heroId, RAID_OP.DROP, RAID_PLACE.BAG, dropItem.slot, -1, -1, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });

    const piles = sim.getPiles();
    expect(piles.length).toBeGreaterThan(0);
    const pile = piles[0];
    expect(pile.slots.some((s) => s.itemId === dropItem.itemId)).toBe(true);

    // Pick it back up from the floor pile
    const pileSlot = pile.slots[0].slot;
    sim.pushRaidAction(heroId, RAID_OP.TAKE, RAID_PLACE.PILE, pile.index, pileSlot, -1, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const invAfterPickup = sim.getHeroInventory(heroId);
    expect(invAfterPickup.bag.some((s) => s.itemId === dropItem.itemId)).toBe(true);

    // Sort bag should succeed without error
    sim.pushRaidAction(heroId, RAID_OP.SORT, RAID_PLACE.BAG, 0, -1, -1, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    expect(sim.getHeroInventory(heroId).bag.length).toBeGreaterThan(0);
  });
});

describe('Epic 4C & 4D: Authoritative Online Server (WS) + Gateway + WASM ClientSession & Rejoin', () => {
  it(
    'connects through riftide-gateway to combat_server (WS), launches a bot-filled raid, ticks with 0 mismatches, and rejoins mid-raid',
    async () => {
      expect(fs.existsSync(SERVER_BIN), `Expected built combat_server at ${SERVER_BIN}`).toBe(true);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-online-e2e-'));
      fs.mkdirSync(path.join(tmpDir, 'saves'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'journal'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'raids'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'recordings'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'rosters'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'state'), { recursive: true });

      const lobbyPort = await getFreePort();
      const gatewayPort = await getFreePort();

      let lobbyProc: ChildProcess | null = null;
      let gwProc: ChildProcess | null = null;
      let client1: OnlineClient | null = null;
      let rogueClient: OnlineClient | null = null;
      let client2: OnlineClient | null = null;

      try {
        // 1. Launch authoritative C++20 combat_server lobby over WebSocket (--queue-wait 1 for fast bot-fill)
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
            '--raid-ports', // own raid ports: the online specs run in parallel and must never pick the same one
            '27100:27115',
          ],
          { cwd: tmpDir, stdio: ['ignore', 'pipe', 'pipe'] }
        );

        let lobbyReady = false;
        let lobbyLogs = '';
        lobbyProc.stdout?.on('data', (chunk) => {
          const text = chunk.toString();
          lobbyLogs += text;
          if (text.includes('lobby (ws) on ')) lobbyReady = true;
        });
        lobbyProc.stderr?.on('data', (chunk) => {
          lobbyLogs += chunk.toString();
        });

        await waitForCondition(() => lobbyReady, 5000);

        // 2. Launch riftide-gateway.mjs proxying /ws/lobby and /ws/raid/<port>
        gwProc = spawn(
          process.execPath,
          [
            GATEWAY_SCRIPT,
            '--port',
            String(gatewayPort),
            '--lobby-port',
            String(lobbyPort),
            '--raid-port-min',
            '27100',
            '--raid-port-max',
            '27115',
            '--dist',
            path.join(WEB_ROOT, 'dist'),
          ],
          { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
        );

        let gwReady = false;
        gwProc.stdout?.on('data', (chunk) => {
          if (chunk.toString().includes('listening')) gwReady = true;
        });
        await waitForCondition(() => gwReady, 5000);

        // Verify /api/health endpoint and gateway path hardening
        const healthRes = await fetch(`http://127.0.0.1:${gatewayPort}/api/health`);
        expect(healthRes.status).toBe(200);
        const healthJson = (await healthRes.json()) as { ok: boolean; lobbyPath: string };
        expect(healthJson.ok).toBe(true);
        expect(healthJson.lobbyPath).toBe('/ws/lobby');

        const badUriRes = await fetch(`http://127.0.0.1:${gatewayPort}/%E0%A4%A`);
        expect(badUriRes.status).toBe(400);

        const missingWasmRes = await fetch(`http://127.0.0.1:${gatewayPort}/wasm/nonexistent.wasm`);
        expect(missingWasmRes.status).toBe(404);

        // 3. Connect WASM OnlineClient to gateway /ws/lobby
        const { sim: sim1 } = await loadMap('citadel_grounds');
        let st1: OnlineLobbyState | null = null;
        let raidReadyInfo: { localActor: number; floor: string } | null = null;

        client1 = new OnlineClient(sim1, {
          onLobbyChange: (s) => {
            st1 = s;
          },
          onRaidReady: (info) => {
            raidReadyInfo = info;
          },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });

        const lobbyUrl = `ws://127.0.0.1:${gatewayPort}/ws/lobby`;
        client1.connectLobby(lobbyUrl, 'kael');

        await waitForCondition(() => st1?.status === 'connected', 5000);
        expect(st1!.you).toBe('kael');
        expect(st1!.saveJson).not.toBeNull();

        // Switch class to Mage and ready up with bot fill on citadel_grounds
        expect(client1.setClass('wizard')).toBe(true);
        await sleep(80);
        expect(client1.setReady(true, true, 'citadel_grounds')).toBe(true);

        // Wait for combat_server to spawn raid + bot-fill and ClientSession to finish kJoined + kSnapshot
        await waitForCondition(
          () => raidReadyInfo !== null,
          12_000,
          () => {
            if (client1!.isInRaid()) {
              client1!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
            }
          }
        );

        expect(raidReadyInfo!.localActor).toBeGreaterThanOrEqual(0);
        expect(sim1.getActors().length).toBeGreaterThan(2); // hero + bot squadmates/rivals + monsters

        // Step ticks with real movement + attack input and confirm authoritative reconciliation
        let netStatus = client1.stepRaidTick({ moveX: 0.7, moveZ: 0, aimYaw: 0, cmdMask: 1 << CMD.LIGHT });
        await waitForCondition(
          () => (netStatus?.confirmedTick ?? 0) >= 20,
          6000,
          () => {
            netStatus = client1!.stepRaidTick({ moveX: 0.4, moveZ: 0, aimYaw: 0.2, cmdMask: 0 });
          }
        );
        expect(netStatus).not.toBeNull();
        expect(netStatus!.active).toBe(true);
        expect(netStatus!.ready).toBe(true);
        expect(netStatus!.dropped).toBe(false);
        expect(netStatus!.mismatches).toBe(0);
        expect(netStatus!.confirmedTick).toBeGreaterThanOrEqual(20);
        const preDisconnectTick = netStatus!.confirmedTick;

        // 3b. Bearer-token hijack protection: rogue client with wrong token must be refused and NOT steal 'kael'
        const { sim: simRogue } = await loadMap('citadel_grounds');
        let rogueState: OnlineLobbyState | null = null;
        let rogueEnteredRaid = false;
        rogueClient = new OnlineClient(simRogue, {
          onLobbyChange: (s) => {
            rogueState = s;
          },
          onRaidReady: () => {
            rogueEnteredRaid = true;
          },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });
        rogueClient.connectLobby(lobbyUrl, 'kael', '', 'rogue_wrong_token_00000000000000');
        await waitForCondition(
          () => Boolean(rogueState?.lastError && rogueState.lastError.toLowerCase().includes('auth')),
          5000,
          () => {
            client1!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          }
        );
        expect(rogueState!.lastError.toLowerCase()).toContain('auth');
        expect(rogueState!.status).not.toBe('connected');
        expect(rogueState!.status).not.toBe('in_raid');
        expect(rogueEnteredRaid).toBe(false);
        rogueClient.disconnectAll();

        // 4. Mid-raid disconnect + Rejoin with a brand-new WASM instance using the same callsign & saved token!
        client1.disconnectAll();
        await sleep(150);

        const { sim: sim2 } = await loadMap('citadel_grounds');
        let rejoinReadyInfo: { localActor: number; floor: string } | null = null;
        client2 = new OnlineClient(sim2, {
          onLobbyChange: () => {},
          onRaidReady: (info) => {
            rejoinReadyInfo = info;
          },
          onRaidDropped: () => {},
          onRaidResult: () => {},
        });

        client2.connectLobby(lobbyUrl, 'kael');
        await waitForCondition(
          () => rejoinReadyInfo !== null,
          10_000,
          () => {
            if (client2!.isInRaid()) {
              client2!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
            }
          }
        );

        expect(rejoinReadyInfo!.localActor).toBe(raidReadyInfo!.localActor);
        let rejoinStatus = client2.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        await waitForCondition(
          () => (rejoinStatus?.confirmedTick ?? 0) > preDisconnectTick,
          5000,
          () => {
            rejoinStatus = client2!.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          }
        );
        expect(rejoinStatus).not.toBeNull();
        expect(rejoinStatus!.mismatches).toBe(0);

        // Confirm persistent save file was created on disk
        expect(fs.existsSync(path.join(tmpDir, 'saves', 'kael.json'))).toBe(true);
        expect(lobbyLogs.length).toBeGreaterThan(0);
      } finally {
        client1?.disconnectAll();
        rogueClient?.disconnectAll();
        client2?.disconnectAll();
        if (gwProc && !gwProc.killed) gwProc.kill('SIGTERM');
        if (lobbyProc && !lobbyProc.killed) lobbyProc.kill('SIGTERM');
        await sleep(150);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    30_000
  );
});
