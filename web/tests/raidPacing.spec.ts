import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { buildBotSpawns } from '../src/sim/botRoster';
import { EV, RAID_OP } from '../src/sim/types';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const WEB_ROOT = path.resolve(__dirname, '..');
const MAPS = [
  'citadel_grounds',
  'sunken_vault',
  'rupture_camp',
  'rupture_valley',
  'obsidian_citadel',
  'frostveil',
] as const;

async function loadRaidSim(mapName: (typeof MAPS)[number]) {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const arenaText = fs.readFileSync(
    path.join(WEB_ROOT, 'public', 'maps', `${mapName}.arena.json`),
    'utf8'
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${mapName}.visual.json`), 'utf8')
  ) as CompiledVisualManifest;
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaText);
  return { sim, manifest, arenaText };
}

describe('Epic 6: Headless Multi-Squad Bot Raid Pacing & Determinism', () => {
  for (const mapName of MAPS) {
    it(
      `[${mapName}] verifies multi-squad survival curve, PvE/PvP combat, loot acquisition, extraction cadence, and deterministic checksums`,
      async () => {
        const { sim, manifest, arenaText } = await loadRaidSim(mapName);

        // 5-squad perimeter deployment: hero + 1 ally (team 1) + 8 rivals across 4 perimeter squads (teams 2..5)
        const botSpecs = buildBotSpawns(
          manifest,
          { allyCount: 1, rivalCount: 8, difficulty: 'normal' },
          6001
        );
        expect(botSpecs.length).toBe(9);
        const uniqueTeams = new Set(botSpecs.map((b) => b.team));
        expect(uniqueTeams.size).toBe(5); // teams 1, 2, 3, 4, 5

        // Verify map preset timer + seam unlock cadence matches map role
        const heroId = sim.startRaid('player', 6001, botSpecs);
        const status0 = sim.getRaidStatus(heroId);
        if (
          mapName === 'citadel_grounds' ||
          mapName === 'rupture_valley' ||
          mapName === 'obsidian_citadel'
        ) {
          expect(status0.raidTickEnd).toBe(43200); // 12m loop_test
        } else if (mapName === 'frostveil') {
          expect(status0.raidTickEnd).toBe(54000); // 15m macro_15m
        } else if (mapName === 'rupture_camp') {
          expect(status0.raidTickEnd).toBe(28800); // 8m loop_short
        } else {
          expect(status0.raidTickEnd).toBe(10800); // 3m quick starter
        }

        const startPos = new Map(sim.getPlayers().map((p) => [p.actorId, { x: p.x, z: p.z }]));

        let hitsLanded = 0;
        let blockedEvents = 0;
        let lootEvents = 0;
        let searchReveals = 0;
        let kosAtOpening = 0;

        // Simulate 2,400 ticks (40s of 60Hz multi-squad bot-vs-bot & PvE action)
        for (let t = 0; t < 2400; t++) {
          sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
          for (const ev of sim.getEvents()) {
            if (ev.type === EV.HIT) hitsLanded++;
            if (ev.type === EV.BLOCKED) blockedEvents++;
            if (ev.type === EV.ITEM) lootEvents++;
            if (ev.type === EV.SEARCH_REVEAL) searchReveals++;
          }
          if (t === 179) {
            // Opening 3s survival check: zero instant spawn-camp player deaths
            kosAtOpening = sim.getPlayers().filter((p) => !p.alive).length;
          }
        }

        const playersAfter = sim.getPlayers();
        const aliveAfter = playersAfter.filter((p) => p.alive).length;
        const botsMoved = playersAfter.filter((p) => {
          if (!p.isBot) return false;
          const s = startPos.get(p.actorId);
          return s ? Math.hypot(p.x - s.x, p.z - s.z) > 1.5 : false;
        }).length;

        // 1. Fair start: zero opening-3s deaths; healthy survival curve after 20s (not everyone wiped instantly)
        expect(kosAtOpening).toBe(0);
        expect(aliveAfter).toBeGreaterThanOrEqual(4);
        // 2. Active traversal, combat & no-block enforcement
        expect(botsMoved).toBeGreaterThanOrEqual(6);
        expect(hitsLanded).toBeGreaterThan(0);
        expect(blockedEvents).toBe(0);
        // 3. Bots actively discover & acquire loot from outer caches / bodies
        expect(lootEvents + searchReveals).toBeGreaterThan(0);

        // 4. Deterministic checksum parity across identical replay
        const checksumA = sim.getChecksumHex();
        const heroId2 = sim.startRaid('player', 6001, botSpecs);
        for (let t = 0; t < 2400; t++) {
          sim.setInputAndStep(heroId2, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        }
        expect(sim.getChecksumHex()).toBe(checksumA);

        // 5. Extraction completion check: verify tearing an unlocked seam extracts cleanly on every map
        const extractArena = JSON.parse(arenaText);
        extractArena.spawns = [];
        extractArena.raid.preset = 'test';
        sim.loadLevel(JSON.stringify(extractArena));
        const exHero = sim.startRaid('player', 6002);
        const seams = sim.getSeams();
        expect(seams.length).toBe(3);
        sim.teleportActor!(exHero, seams[0].x, seams[0].z);
        sim.pushRaidAction(exHero, RAID_OP.TEAR, -1, 0, -1, seams[0].index, 0);
        for (let t = 0; t < 340; t++) {
          sim.setInputAndStep(exHero, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        }
        expect(sim.getRaidOutcome(exHero)).toBe('extracted');
      },
      20_000
    );
  }
});
