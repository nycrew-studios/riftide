import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { CMD, EV, RAID_OP, RAID_PLACE, SEAM_STATE, type PlayerClassId } from '../src/sim/types';

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.resolve(__dirname, '..');
const NATIVE_REPLAY = path.join(REPO_ROOT, 'build', 'native', 'combat_replay');
const REPLAY_DIR = path.join(REPO_ROOT, 'replays');

describe('Gate 1: WASM Sim & Native Replay Determinism Parity', () => {
  it('matches native C++20 combat_replay checksums bit-for-bit across all replays', async () => {
    const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(posesBundle);

    const replayFiles = fs
      .readdirSync(REPLAY_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    expect(replayFiles.length).toBeGreaterThanOrEqual(3);

    for (const file of replayFiles) {
      const scriptPath = path.join(REPLAY_DIR, file);
      const scriptJson = fs.readFileSync(scriptPath, 'utf8');

      const nativeOut = execFileSync(NATIVE_REPLAY, [scriptPath], {
        env: { ...process.env, COMBAT_REPO_DIR: REPO_ROOT },
        encoding: 'utf8',
      });
      const m = nativeOut.match(/tick (\d+) checksum ([0-9a-f]{16})/);
      expect(m, `native output parse failed for ${file}`).not.toBeNull();
      const nativeTick = Number(m![1]);
      const nativeChecksum = m![2];

      const { level } = JSON.parse(scriptJson) as { level?: string };
      const levelJson = level ? fs.readFileSync(path.join(REPO_ROOT, level), 'utf8') : '';
      const wasmRes = sim.runReplayScript(scriptJson, levelJson);
      expect(wasmRes.ok, `WASM replay error in ${file}: ${wasmRes.error}`).toBe(true);
      expect(wasmRes.tick).toBe(nativeTick);
      expect(wasmRes.checksum).toBe(nativeChecksum);
      const nativeRaid = nativeOut.match(/^raid checksum ([0-9a-f]{16})$/m)?.[1];
      expect(wasmRes.raid_checksum, file).toBe(nativeRaid);
    }
  });

  it('runs all 3 classes in Sunken Vault with deterministic combat, loot, and extraction', async () => {
    const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
    const arenaJson = fs.readFileSync(
      path.join(WEB_ROOT, 'public', 'maps', 'sunken_vault.arena.json'),
      'utf8'
    );
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(posesBundle);
    sim.loadLevel(arenaJson);

    const classes: PlayerClassId[] = ['player', 'z_archer', 'wizard'];
    for (const cid of classes) {
      const heroId = sim.startRaid(cid, 99);
      const inv = sim.getHeroInventory(heroId);
      expect(inv.worn.weapon).toBeTruthy();
      expect(inv.potions).toBeGreaterThanOrEqual(2);

      // Step attack + movement
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: -1, aimYaw: 0, cmdMask: 1 << CMD.LIGHT });
      for (let t = 0; t < 20; t++) {
        sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      }
      const actors = sim.getActors();
      expect(actors.some((a) => a.id === heroId && a.active)).toBe(true);
    }

    // Verify 2-stage extraction tear flow end-to-end in WASM (Sunken Vault uses quick_raid 2-stage)
    const quietArena = JSON.parse(arenaJson);
    quietArena.spawns = [];
    sim.loadLevel(JSON.stringify(quietArena));
    const heroId = sim.startRaid('player', 101);
    const seams = sim.getSeams();
    expect(seams.length).toBe(3);
    expect(seams[0].twoStage).toBe(true);
    sim.teleportActor!(heroId, seams[0].x, seams[0].z);

    // Stage 1: triggering dormant portal starts 60s charge (3600 ticks) & emits EV.SEAM_CHARGE
    sim.pushRaidAction(heroId, RAID_OP.TEAR, -1, 0, -1, seams[0].index, 0);
    sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const evs1 = sim.getEvents();
    expect(evs1.some((e) => e.type === EV.SEAM_CHARGE)).toBe(true);
    expect(sim.getSeams()[0].state).toBe(SEAM_STATE.CHARGING);

    for (let t = 0; t < 3600; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    expect(sim.getSeams()[0].state).toBe(SEAM_STATE.OPEN);

    // Stage 2: touching stabilized portal channels 5s (300 ticks) -> extracts hero
    sim.pushRaidAction(heroId, RAID_OP.TEAR, -1, 0, -1, seams[0].index, 0);
    for (let t = 0; t < 340; t++) {
      sim.setInputAndStep(heroId, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    expect(sim.getRaidOutcome(heroId)).toBe('extracted');

    // Verify chest open -> scan -> take -> class-valid equip flow in WASM (z_archer equips leather_cap)
    const hero2 = sim.startRaid('z_archer', 102);
    const chest0 = sim.getChestInfo(hero2, 0);
    sim.teleportActor!(hero2, chest0.x, chest0.z);
    sim.pushRaidAction(hero2, RAID_OP.OPEN, RAID_PLACE.CHEST, 0, -1, -1, 0);
    for (let t = 0; t < 90; t++) {
      sim.setInputAndStep(hero2, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    }
    const revealed = sim.getChestInfo(hero2, 0).slots.filter((s) => s.revealed);
    expect(revealed.length).toBeGreaterThan(0);
    const beforeCount = sim.getHeroInventory(hero2).bag.reduce((sum, it) => sum + it.count, 0);
    sim.pushRaidAction(hero2, RAID_OP.TAKE, RAID_PLACE.CHEST, 0, revealed[0].slot, -1, 0);
    sim.setInputAndStep(hero2, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const invAfter = sim.getHeroInventory(hero2);
    const afterCount = invAfter.bag.reduce((sum, it) => sum + it.count, 0);
    expect(afterCount).toBeGreaterThan(beforeCount);
    const taken = invAfter.bag.find((b) => b.name === revealed[0].name);
    expect(taken).toBeDefined();
    if (taken && taken.wornSlot && taken.wornSlot !== 'utility') {
      sim.pushRaidAction(hero2, RAID_OP.EQUIP, RAID_PLACE.BAG, taken.slot, -1, -1, 0);
      sim.setInputAndStep(hero2, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      expect(sim.getHeroInventory(hero2).worn[taken.wornSlot]).toBe(taken.name);
    }
  });
});
