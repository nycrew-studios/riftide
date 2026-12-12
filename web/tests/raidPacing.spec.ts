import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { buildBotSpawns } from '../src/sim/botRoster';
import { EV, RAID_OP } from '../src/sim/types';
import type { CompiledVisualManifest } from '../src/world/mapTypes';
import { buildWalkGrid, PUSH_M } from '../tools/mapWalkGrid';

const WEB_ROOT = path.resolve(__dirname, '..');
const MAPS = [
  'citadel_grounds',
  'sunken_vault',
  'rupture_camp',
  'rupture_valley',
  'obsidian_citadel',
  'frostveil',
] as const;

const PRACTICE_MAPS = [...MAPS, 'citadel_grounds_2', 'rupture_reaches'] as const;

async function loadRaidSim(mapName: (typeof PRACTICE_MAPS)[number]) {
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

describe('Issue #66: local practice squads', () => {
  it.each(PRACTICE_MAPS)('%s preserves the selected team size and clear starts', async (mapName) => {
    const { sim, manifest, arenaText } = await loadRaidSim(mapName);
    const grid = buildWalkGrid(JSON.parse(arenaText), manifest);
    const seed = 1337;

    function check(map: CompiledVisualManifest, allies: number, rivals: number, sizes: number[], squadSize?: 1 | 3) {
      const config = { allyCount: allies, rivalCount: rivals, difficulty: 'normal', squadSize } as const;
      const bots = buildBotSpawns(map, config, seed);
      const teams = sizes.flatMap((size, index) => Array<number>(size).fill(index + 1));
      expect([1, ...bots.map(b => b.team)]).toEqual(teams);
      expect(buildBotSpawns(map, config, seed)).toEqual(bots);

      const starts = [map.playerStart, ...bots];
      if (map.soloStarts && squadSize === 1) {
        for (const bot of bots) {
          expect(map.soloStarts.some(p => p.x === bot.x && p.z === bot.z)).toBe(true);
          expect(Math.hypot(bot.x - map.playerStart.x, bot.z - map.playerStart.z)).toBeGreaterThanOrEqual(14);
        }
      }
      for (const [i, seat] of starts.entries()) {
        expect(grid.walk[grid.cellOf(seat.x, seat.z)], `seat ${i}`).toBe(1);
        for (const other of starts.slice(0, i)) {
          expect(Math.hypot(seat.x - other.x, seat.z - other.z)).toBeGreaterThanOrEqual(2 * PUSH_M);
        }
      }

      // The simulation can reject a bot at spawn. Check the actual raid roster too.
      sim.startRaid('player', seed, bots);
      expect(sim.getPlayers().map(p => p.team)).toEqual(teams);
    }

    check(manifest, 2, 9, [3, 3, 3, 3]);
    check(manifest, 2, 12, [3, 3, 3, 3, 3]);
    check(manifest, 2, 7, [3, 3, 3, 1]);
    check(manifest, 1, 7, [2, 3, 3, 1], 3);
    check(manifest, 2, 4, [1, 1, 1, 1, 1], 1);
    if (manifest.soloStarts) check(manifest, 2, 11, Array(12).fill(1), 1);
    if (mapName === 'citadel_grounds_2') {
      // The Drowned Parish has one landing per team and four rival landings.
      check(manifest, 0, 11, [1, 1, 1, 1, 1]);
    }
    if (mapName === 'citadel_grounds') {
      const fallback = { ...manifest, squadStarts: [] };
      check(fallback, 2, 9, [3, 3, 3, 3]);
      check(fallback, 2, 12, [3, 3, 3, 3, 3]);
      check(fallback, 0, 11, Array(12).fill(1));
    }
  }, 20_000);
});

describe('Epic 6: Headless Multi-Squad Bot Raid Pacing & Determinism across All 3 Maps', () => {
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
        // This extraction-only fixture removes all monsters, including objective bosses.
        delete extractArena.raid.objectives;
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
