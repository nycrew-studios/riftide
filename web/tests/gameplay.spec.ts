import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { CMD, EV, type PlayerClassId } from '../src/sim/types';

const WEB_ROOT = path.resolve(__dirname, '..');

async function loadSunkenVaultSim() {
  const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
  const arenaJson = fs.readFileSync(
    path.join(WEB_ROOT, 'public', 'maps', 'sunken_vault.arena.json'),
    'utf8'
  );
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundle);
  sim.loadLevel(arenaJson);
  return sim;
}

describe('Playtest Gameplay Mechanics Suite', () => {
  it('Ranger light attack chain never involuntarily backsteps, while E skill (Wind Leap) leaps back on demand', async () => {
    const sim = await loadSunkenVaultSim();
    const heroId = sim.startRaid('z_archer', 1337);
    const start = sim.getActors().find((a) => a.id === heroId)!;

    // Fire full 1-2-3-4 light attack chain repeatedly with zero movement input
    const seenMoves = new Set<string>();
    for (let t = 0; t < 160; t++) {
      sim.setInputAndStep(heroId, {
        moveX: 0,
        moveZ: 0,
        aimYaw: 0,
        cmdMask: t % 12 === 0 ? 1 << CMD.LIGHT : 0,
      });
      const h = sim.getActors().find((a) => a.id === heroId)!;
      if (h.moveName) seenMoves.add(h.moveName);
    }

    expect(seenMoves.has('zz_bow_1')).toBe(true);
    expect(seenMoves.has('zz_bow_2')).toBe(true);
    expect(seenMoves.has('zz_bow_3')).toBe(true);
    expect(seenMoves.has('zz_bow_4')).toBe(true);

    const afterLights = sim.getActors().find((a) => a.id === heroId)!;
    const drift = Math.hypot(afterLights.x - start.x, afterLights.z - start.z);
    expect(drift).toBeLessThan(0.05);

    // Pressing E intentionally triggers Wind Leap backward displacement
    for (let t = 0; t < 35; t++) {
      sim.setInputAndStep(heroId, {
        moveX: 0,
        moveZ: 0,
        aimYaw: 0,
        cmdMask: t === 0 ? 1 << CMD.SKILL_E : 0,
      });
    }
    const afterLeap = sim.getActors().find((a) => a.id === heroId)!;
    expect(afterLeap.z - afterLights.z).toBeGreaterThan(2.0);
  });

  it('Enemies only stagger players on big heavy moves (Bulwark/Boss), never on light trash attacks', async () => {
    const sim = await loadSunkenVaultSim();
    const classes: PlayerClassId[] = ['player', 'z_archer', 'wizard'];

    for (const cid of classes) {
      const heroId = sim.startRaid(cid, 1337);
      const grunt = sim.getActors().find((a) => a.kind === 'grunt')!;
      sim.teleportActor!(heroId, grunt.x, grunt.z + 1.35);

      let hits = 0;
      let staggers = 0;
      for (let t = 0; t < 240; t++) {
        sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        const hero = sim.getActors().find((a) => a.id === heroId)!;
        for (const e of sim.getEvents()) {
          if (e.type === EV.HIT && e.other === heroId) {
            hits++;
            if (hero.reactPhase > 0) staggers++;
          }
        }
      }
      expect(hits, `${cid} should take hits from grunt`).toBeGreaterThan(0);
      expect(staggers, `${cid} must not be staggered by basic grunt attacks`).toBe(0);
    }

    // Verify big telegraphed Bulwark heavy attack DOES stagger player
    const heroId = sim.startRaid('z_archer', 1337);
    const bulwark = sim.getActors().find((a) => a.kind === 'remnant_bulwark')!;
    sim.teleportActor!(heroId, bulwark.x + 1.5, bulwark.z);
    let bigStaggers = 0;
    for (let t = 0; t < 260; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      const hero = sim.getActors().find((a) => a.id === heroId)!;
      for (const e of sim.getEvents()) {
        if (e.type === EV.HIT && e.other === heroId && hero.reactPhase > 0) {
          bigStaggers++;
        }
      }
    }
    expect(bigStaggers).toBeGreaterThan(0);
  });

  it('Player attacks push enemies back meaningfully (>= 0.5m per light hit) to prevent swarming', async () => {
    const sim = await loadSunkenVaultSim();
    const heroId = sim.startRaid('player', 1337);
    const dummy = sim.getActors().find((a) => a.kind === 'dummy')!;
    const startZ = dummy.z;

    sim.teleportActor!(heroId, dummy.x, dummy.z + 1.35);
    for (let t = 0; t < 30; t++) {
      sim.setInputAndStep(heroId, {
        moveX: 0,
        moveZ: 0,
        aimYaw: 0,
        cmdMask: t === 0 ? 1 << CMD.LIGHT : 0,
      });
    }
    const after = sim.getActors().find((a) => a.kind === 'dummy')!;
    expect(startZ - after.z).toBeGreaterThanOrEqual(0.5);
  });

  it('Enemies use their own individual aggro trigger radius instead of waking entire rooms from afar', async () => {
    const sim = await loadSunkenVaultSim();
    const heroId = sim.startRaid('player', 1337);

    // Walk up toward Entry Vestibule north doorway -> ZERO enemies awake anywhere
    for (let t = 0; t < 80; t++) {
      sim.setInputAndStep(heroId, {
        moveX: 0,
        moveZ: t < 35 ? -1 : 0,
        aimYaw: 0,
        cmdMask: 0,
      });
    }
    const awakeFromEntry = sim
      .getActors()
      .filter((a) => a.team === 0 && a.kind !== 'dummy' && a.wakeState >= 2);
    expect(awakeFromEntry.length).toBe(0);

    // Approach only the west grunt in Pillar Hall -> wakes ONLY that grunt, not the whole room!
    sim.teleportActor!(heroId, -3.5, 1.5);
    for (let t = 0; t < 20; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    const awakeWestOnly = sim
      .getActors()
      .filter((a) => a.team === 0 && a.kind !== 'dummy' && a.wakeState >= 2);
    expect(awakeWestOnly.length).toBe(1);
    expect(awakeWestOnly[0].kind).toBe('grunt');
  });

  it('Hades-grade movement & combat: instant 180-deg reversal, snappy 6-frame light startup, and Dash-Strike cancel', async () => {
    const sim = await loadSunkenVaultSim();
    const heroId = sim.startRaid('player', 1337);

    // Run East for 12 ticks, then instantly reverse West -> must immediately move West on tick 1 (zero brake-to-zero lag!)
    for (let t = 0; t < 12; t++) {
      sim.setInputAndStep(heroId, { moveX: 1, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    const peakX = sim.getActors().find((a) => a.id === heroId)!.x;
    sim.setInputAndStep(heroId, { moveX: -1, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const afterReverseX = sim.getActors().find((a) => a.id === heroId)!.x;
    expect(afterReverseX).toBeLessThan(peakX);

    // Snappy melee light_1 -> light_2 -> light_3 combo chaining with <= 7-frame startup
    const seenMelee = new Set<string>();
    let light1ActiveStart = 99;
    for (let t = 0; t < 60; t++) {
      sim.setInputAndStep(heroId, {
        moveX: 0,
        moveZ: 0,
        aimYaw: 0,
        cmdMask: t === 0 || t === 11 || t === 22 ? 1 << CMD.LIGHT : 0,
      });
      const h = sim.getActors().find((a) => a.id === heroId)!;
      if (h.moveName) seenMelee.add(h.moveName);
      if (h.moveName === 'light_1') light1ActiveStart = Math.min(light1ActiveStart, h.moveActiveStart);
    }
    expect(light1ActiveStart).toBeLessThanOrEqual(7);
    expect(seenMelee.has('light_1')).toBe(true);
    expect(seenMelee.has('light_2')).toBe(true);
    expect(seenMelee.has('light_3')).toBe(true);

    // Hades Dash-Strike: dodge diagonally (NE) and cancel directly into light_1 at tick 11
    sim.setInputAndStep(heroId, { moveX: 0.7, moveZ: -0.7, aimYaw: 0, cmdMask: 1 << CMD.DODGE_FORWARD });
    for (let t = 1; t < 11; t++) {
      sim.setInputAndStep(heroId, { moveX: 0.7, moveZ: -0.7, aimYaw: 0, cmdMask: 0 });
    }
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 1 << CMD.LIGHT });
    const dashStrikeHero = sim.getActors().find((a) => a.id === heroId)!;
    expect(dashStrikeHero.moveName).toBe('light_1');
  });
});
