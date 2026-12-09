import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { buildBotSpawns } from '../src/sim/botRoster';
import { resolveGearKey } from '../src/actors/gearCatalog';
import { CMD, EV, type PlayerClassId } from '../src/sim/types';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const WEB_ROOT = path.resolve(__dirname, '..');

async function loadSunkenVault() {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const arenaJson = fs.readFileSync(
    path.join(WEB_ROOT, 'public', 'maps', 'sunken_vault.arena.json'),
    'utf8'
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', 'sunken_vault.visual.json'), 'utf8')
  ) as CompiledVisualManifest;
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaJson);
  return { sim, manifest };
}

describe('Epic 1: Arc Raiders Appearance, 2H Swordmaster & No-Block Heavy Attacks', () => {
  it('Swordmaster starts with 2H longsword and zero shield; RMB triggers Heavy Attack on all 3 classes (never block)', async () => {
    const { sim } = await loadSunkenVault();

    const expectedHeavy: Record<PlayerClassId, string> = {
      player: 'heavy',
      z_archer: 'zz_bow_heavy',
      wizard: 'staff_heavy',
    };

    for (const cid of ['player', 'z_archer', 'wizard'] as PlayerClassId[]) {
      const heroId = sim.startRaid(cid, 2026);
      const inv = sim.getHeroInventory(heroId);
      if (cid === 'player') {
        expect(inv.worn.weapon).toBe('charter_longsword');
        expect(inv.worn.shield).toBeUndefined();
      }

      const seenMoves = new Set<string>();
      for (let t = 0; t < 24; t++) {
        const mask = t === 0 ? 1 << CMD.HEAVY : t === 8 ? 1 << CMD.HEAVY_RELEASE : 0;
        sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: mask });
        const h = sim.getActors().find((a) => a.id === heroId)!;
        if (h.moveName) seenMoves.add(h.moveName);
      }

      expect(seenMoves.has(expectedHeavy[cid]), `${cid} should run ${expectedHeavy[cid]}`).toBe(true);
      expect(seenMoves.has('block'), `${cid} must never enter block`).toBe(false);
    }
  });

  it('enforces weapon-only 3D visuals for player classes (armor/headgear/offhand return empty mesh key)', () => {
    for (const cid of ['player', 'z_archer', 'wizard'] as PlayerClassId[]) {
      expect(resolveGearKey('foundry_greatsword', 'weapon', cid)).toBeTruthy();
      expect(resolveGearKey('iron_barbute', 'head', cid)).toBe('');
      expect(resolveGearKey('delvers_buckler', 'offhand', cid)).toBe('');
      expect(resolveGearKey('foundry_shield', 'offhand', cid)).toBe('');
    }
  });
});

describe('Epic 2: Bot Squadmates & Rival Bot Raiders', () => {
  it('spawns allied squadmates near hero and rival bot squads in distant rooms with full deterministic kits', async () => {
    const { sim, manifest } = await loadSunkenVault();
    const botSpecs = buildBotSpawns(
      manifest,
      { allyCount: 1, rivalCount: 4, difficulty: 'normal' },
      777
    );

    expect(botSpecs.length).toBe(5);
    const allySpecs = botSpecs.filter((b) => b.team === 1);
    const rivalSpecs = botSpecs.filter((b) => b.team >= 2);
    expect(allySpecs.length).toBe(1);
    expect(rivalSpecs.length).toBe(4);

    // Ally starts close to playerStart; rivals start far away
    const start = manifest.playerStart;
    expect(Math.hypot(allySpecs[0].x - start.x, allySpecs[0].z - start.z)).toBeLessThan(6.0);
    for (const r of rivalSpecs) {
      expect(Math.hypot(r.x - start.x, r.z - start.z)).toBeGreaterThan(8.0);
    }

    const heroId = sim.startRaid('player', 777, botSpecs);
    const players = sim.getPlayers();
    expect(players.length).toBe(6); // hero + 1 ally + 4 rivals
    for (const p of players) {
      expect(p.weaponId, `${p.name} should have a real equipped weapon`).toBeTruthy();
      expect(p.alive).toBe(true);
    }

    const startPositions = new Map(players.map((p) => [p.actorId, { x: p.x, z: p.z }]));
    let blockedEvents = 0;
    for (let t = 0; t < 180; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      for (const e of sim.getEvents()) {
        if (e.type === EV.BLOCKED) blockedEvents++;
      }
    }

    // Bots must never block in our no-block ruleset, and must actively roam/engage
    expect(blockedEvents).toBe(0);
    const afterPlayers = sim.getPlayers();
    const movedBots = afterPlayers.filter((p) => {
      if (!p.isBot) return false;
      const s = startPositions.get(p.actorId)!;
      return Math.hypot(p.x - s.x, p.z - s.z) > 0.5;
    });
    expect(movedBots.length).toBeGreaterThanOrEqual(3);

    // Determinism check: identical seed + botSpecs produces identical tick checksum
    const checksumA = sim.getChecksumHex();
    const heroId2 = sim.startRaid('player', 777, botSpecs);
    for (let t = 0; t < 180; t++) {
      sim.setInputAndStep(heroId2, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    expect(sim.getChecksumHex()).toBe(checksumA);
  });
});
