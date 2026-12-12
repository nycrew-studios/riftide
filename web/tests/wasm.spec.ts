import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { replayGroups } from '../../wasm/replay_groups.mjs';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import { ITEM_REFUSAL } from '../src/sim/refusalCodes';
import { CMD, EV, RAID_OP, RAID_PLACE, SEAM_STATE, WORN_SLOT, type PlayerClassId } from '../src/sim/types';

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.resolve(__dirname, '..');
const NATIVE_REPLAY = path.join(REPO_ROOT, 'build', 'native', 'combat_replay');
const REPLAY_DIR = path.join(REPO_ROOT, 'replays');

describe('Gate 1: WASM Sim & Native Replay Determinism Parity', () => {
  it('matches native C++20 combat_replay checksums bit-for-bit across all replays', async () => {
    const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
    const sim = await createWasmSimBridge({ nodeMode: true });
    const replayFiles = fs
      .readdirSync(REPLAY_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    expect(replayFiles.length).toBeGreaterThanOrEqual(3);
    const classReplays = [
      'team_combat_ranger_mark.json', 'team_combat_sword_interrupt.json',
      'team_combat_sword_interrupt_dodged.json', 'team_combat_mage_nova_revive.json',
      'team_combat_mage_nova_waited.json',
    ];
    expect(replayFiles).toEqual(expect.arrayContaining(classReplays));

    for (const group of replayGroups(REPO_ROOT, replayFiles, posesBundle)) {
      sim.init(group.bundle);
      for (const file of group.files) {
        checkReplay(file, group.nativeArgs);
      }
    }

    function checkReplay(file: string, args: string[]) {
      const scriptPath = path.join(REPLAY_DIR, file);
      const scriptJson = fs.readFileSync(scriptPath, 'utf8');

      const checkClass = classReplays.includes(file);
      const nativeOut = execFileSync(NATIVE_REPLAY, [scriptPath, ...args, ...(checkClass ? ['--events'] : [])], {
        env: { ...process.env, COMBAT_REPO_DIR: REPO_ROOT },
        encoding: 'utf8',
      });
      const m = nativeOut.match(/tick (\d+) checksum ([0-9a-f]{16})/);
      expect(m, `native output parse failed for ${file}`).not.toBeNull();
      const nativeTick = Number(m![1]);
      const nativeChecksum = m![2];

      const { level } = JSON.parse(scriptJson);
      if (level) sim.loadLevel(fs.readFileSync(path.join(REPO_ROOT, level), 'utf8'));
      const wasmRes = sim.runReplayScript(scriptJson);
      expect(wasmRes.ok, `WASM replay error in ${file}: ${wasmRes.error}`).toBe(true);
      expect(wasmRes.tick).toBe(nativeTick);
      expect(wasmRes.checksum).toBe(nativeChecksum);
      if (checkClass) {
        const script = JSON.parse(scriptJson);
        expect(script.expect_checksum).toBe(nativeChecksum);
        expect(script.expect_raid_checksum).toMatch(/^[0-9a-f]{16}$/);
        expect(nativeOut).toContain('raid checksum ' + script.expect_raid_checksum);
        if (file === 'team_combat_ranger_mark.json') {
          expect(wasmRes.actors).toMatchObject([{ damageDealt: 200 }, { damageDealt: 210 }, { hp: 790 }]);
          expect(nativeOut.match(/event tick \d+ mark actor [01] other 2 move - value 240 /g)).toHaveLength(4);
          expect(nativeOut.match(/event tick \d+ mark_end actor [01] other 2 .*detail expired/g)).toHaveLength(3);
          expect(nativeOut).toMatch(/event tick 250 mark_end actor 0 other 2 .*detail expired/);
          expect(nativeOut).toMatch(/event tick 499 mark_end actor 0 other 2 .*detail expired/);
          expect(nativeOut).toMatch(/event tick 544 mark_end actor 1 other 2 .*detail expired/);
        } else if (file === 'team_combat_sword_interrupt.json') {
          expect(nativeOut).toMatch(/hit actor 0 other 2 .*reaction stagger/);
          expect(nativeOut).toMatch(/hit actor 0 other 2 .*reaction knockdown/);
        } else if (file === 'team_combat_sword_interrupt_dodged.json') {
          expect(nativeOut).toContain('evade actor 2 other 0');
          expect(nativeOut).not.toContain('hit actor 0 other 2');
        } else if (file === 'team_combat_mage_nova_revive.json') {
          expect(nativeOut).toMatch(/hit actor 2 other 3 .*reaction launch/);
          expect(nativeOut).toMatch(/revive_end actor 1 other 0 .*detail done/);
        } else {
          expect(nativeOut).not.toContain('hit actor 2 other 3');
          expect(nativeOut).toMatch(/revive_end actor 1 other 0 .*detail hit/);
        }
      }
      if (file === 'r30_rolled_kit.json') {
        expect(wasmRes.actors).toMatchObject([{ maxHp: 1250, damageDealt: 126 }, { hp: 1074 }]);
        const bad = JSON.parse(scriptJson);
        delete bad.expect_checksum;
        delete bad.expect_raid_checksum;
        bad.spawn[0].loadout.items.meta.worn.weapon.lives_remaining = 0;
        expect(sim.runReplayScript(JSON.stringify(bad)).ok).toBe(false);
      }
    }
  });

  it('SPEC-0031 applies the recorded Ward tier to the killer after a later death', async () => {
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(fs.readFileSync(path.join(WEB_ROOT, 'public/poses-bundle.json'), 'utf8'));
    const level = 'netcode/tests/fixtures/levels/raid_loot.json';
    sim.loadLevel(fs.readFileSync(path.join(REPO_ROOT, level), 'utf8'));
    for (const [tier, keptXp] of [25, 20, 24, 27].entries()) {
      const result = sim.runReplayScript(JSON.stringify({
        level, seed: 101, xp_floor: 'raid', ticks: 300,
        spawn: [
          { kind: 'player', team: 1, at: [0, 0, 0], loadout: tier ? { ward_tier: tier } : {} },
          { kind: 'player', team: 2, at: [0, -1.5, 0], loadout: { max_hp: 1 } },
        ],
        inputs: [{ tick: 60, actor: 0, commands: ['LIGHT'] }],
        world: [{ tick: 180, despawn: 1 }, { tick: 270, despawn: 0 }],
      }));
      expect(result.ok, result.error).toBe(true);
      expect(result.rewards).toEqual([{ slot: 0, earnedXp: 50, keptXp }]);
    }
    expect(() => sim.startRaidWithLoadout!('player', 101, [], '{"ward_tier":4}')).toThrow(/Ward Shrine/);
  });

  it.each(['defeat', 'timeout'])('SPEC-0021 AC-76 records the local losses once on %s and clears them for the next raid', async outcome => {
    const bundle = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public/poses-bundle.json'), 'utf8'));
    const rules = JSON.parse(bundle.raid);
    rules.presets.quick_raid.timer_ticks = 120;
    bundle.raid = JSON.stringify(rules);
    const arena = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public/maps/sunken_vault.arena.json'), 'utf8'));
    arena.spawns = [];
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(JSON.stringify(bundle));
    sim.loadLevel(JSON.stringify(arena));
    const hero = sim.startRaidWithLoadout!('z_archer', 101, [], JSON.stringify({
      worn: {
        weapon: { id: 'archer_bow', uid: 100 },
        head: { id: 'leather_cap', uid: 101, maxLives: 3, livesRemaining: 1 },
        body: { id: 'delvers_jack', uid: 102, maxLives: 3, livesRemaining: 2 },
        hands: 'delvers_wraps', feet: 'delvers_boots',
        utility_1: 'healing_potion', utility_2: 'vision_flare', utility_3: 'smoke_vial',
        utility_4: { id: 'haste_stim', uid: 108, count: 2 },
      },
      bag: [
        { id: 'healing_potion', uid: 109, count: 2, extracted: true },
        { id: 'vision_flare', uid: 110, count: 3 },
        null,
        { id: 'archer_hood', uid: 112, maxLives: 3, livesRemaining: 1 },
      ],
    }));
    const live = sim.getHeroInventory(hero);
    expect(live.localLoss).toBeUndefined();
    expect(Object.keys(live.worn)).toHaveLength(WORN_SLOT.COUNT);
    expect(live.wornItems?.head).toMatchObject({ livesRemaining: 1, value: 60 });
    const idle = { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 };
    const step = () => sim.setInputAndStep(-1, idle);
    const abi = sim.scenarioAbi?.();
    if (!abi) throw new Error('The defeat fixture requires the offline scenario ABI.');
    const actor = sim.getActors().find(a => a.id === hero)!;
    const rival = abi.spawnPlayer('player', 2, actor.x, actor.z - 1.5, 180);
    expect(rival).toBeGreaterThanOrEqual(0);
    if (outcome === 'defeat') {
      expect(abi.setHp(hero, 1)).toBe(true);
      // As in feel/scenario.ts, a real light hit downs the hero before GIVE_UP.
      for (let t = 0; t < 60; t++) {
        abi.queueInput(rival, { ...idle, aimYaw: Math.PI, cmdMask: t % 20 === 0 ? 1 << CMD.LIGHT : 0 });
        step();
        if (sim.getEvents().some(e => e.type === EV.DOWN && e.actor === hero)) break;
      }
      expect(sim.getEvents().some(e => e.type === EV.DOWN && e.actor === hero)).toBe(true);
      expect(sim.getHeroInventory(hero).localLoss).toBeUndefined();
      expect(abi.act(hero, RAID_OP.GIVE_UP)).toBe(true);
      step();
      expect(sim.getTick()).toBeLessThan(120);
    } else {
      for (let t = sim.getTick(); t < 119; t++) step();
      expect(sim.getHeroInventory(hero).localLoss).toBeUndefined();
      step();
      expect(sim.getEvents().some(e => e.type === EV.RAID_END)).toBe(true);
    }
    expect(sim.getRaidOutcome(hero)).toBe('fallen');
    expect(sim.getEvents().filter(e => e.type === EV.ITEM_SHATTER && e.actor === hero))
      .toMatchObject([{ detail: WORN_SLOT.HEAD, value2: 15 }]);
    expect(sim.getHeroInventory(rival).localLoss).toBeUndefined();
    const home = sim.getHeroInventory(hero);
    expect(home.scrapGold).toBe(15);
    expect(home.worn).toEqual({});
    expect(home.bag).toMatchObject([{ slot: 0, uid: 109, name: 'healing_potion', count: 2, extracted: false }]);
    expect(home.localLoss?.shattered).toEqual(['leather_cap']);
    expect(home.localLoss?.dropped).toMatchObject([
      { slot: 0, name: 'archer_bow', uid: 100 },
      { slot: 2, name: 'delvers_jack', uid: 102, livesRemaining: 1, maxLives: 3 },
      { slot: 3, name: 'delvers_wraps', livesRemaining: 2 },
      { slot: 4, name: 'delvers_boots', livesRemaining: 2 },
      { slot: 5, name: 'healing_potion' }, { slot: 6, name: 'vision_flare' }, { slot: 7, name: 'smoke_vial' },
      { slot: 8, name: 'haste_stim', uid: 108, count: 2 },
      { slot: WORN_SLOT.COUNT + 1, name: 'vision_flare', uid: 110, count: 3 },
      { slot: WORN_SLOT.COUNT + 3, name: 'archer_hood', uid: 112, livesRemaining: 1 },
    ]);
    step();
    expect(sim.getHeroInventory(hero)).toMatchObject({ scrapGold: 15, localLoss: home.localLoss });

    const next = sim.startRaidWithLoadout!('z_archer', 102, [], '{"worn":{},"bag":[]}');
    expect(sim.getHeroInventory(next).localLoss).toBeUndefined();
    expect(sim.getHeroInventory(next).scrapGold).toBe(0);
    for (let t = sim.getTick(); t < 120; t++) step();
    expect(sim.getRaidOutcome(next)).toBe('fallen');
    expect(sim.getHeroInventory(next).localLoss).toEqual({ dropped: [], shattered: [] });
    sim.loadLevel(JSON.stringify(arena));
    expect(sim.getHeroInventory(next).localLoss).toBeUndefined();
  });

  it.each([0, 120])('returns the settled inventory with a %i s Run Through minimum', async minimum => {
    const bundle = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public/poses-bundle.json'), 'utf8'));
    const rules = JSON.parse(bundle.raid);
    rules.presets.quick_raid.run_through.min_raid_s = minimum;
    bundle.raid = JSON.stringify(rules);
    const arena = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public/maps/sunken_vault.arena.json'), 'utf8'));
    arena.spawns = [];
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(JSON.stringify(bundle));
    sim.loadLevel(JSON.stringify(arena));
    const id = sim.startRaidWithLoadout!('player', 101, [], JSON.stringify({
      bag: [null, 'bell_sigil_castle', { id: 'healing_potion', count: 2, extracted: true }],
    }));
    const seam = sim.getSeams()[0];
    sim.teleportActor!(id, seam.x, seam.z);
    const step = () => sim.setInputAndStep(id, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    const tear = () => sim.pushRaidAction(id, RAID_OP.TEAR, -1, 0, -1, seam.index, 0);
    tear();
    for (let i = 0; i < 3601; i++) step();
    const live = sim.getHeroInventory(id);
    expect(live.bag.find(it => it.slot === 1)?.kind).toBe('key');
    expect(live.bag.find(it => it.slot === 2)?.extracted).toBe(true);
    tear();
    for (let i = 0; i < 310; i++) step();
    expect(sim.getRaidOutcome(id)).toBe('extracted');
    const home = sim.getHeroInventory(id);
    expect(home.localLoss).toBeUndefined();
    expect(home.bag).toMatchObject([{ slot: 2, name: 'healing_potion', count: 2, extracted: minimum === 0 }]);
    expect(home.worn.weapon).toBe(live.worn.weapon);
  });

  const swordArmor = { head: 'ringmail_coif', body: 'ringmail_shirt', hands: 'ringmail_mitts', feet: 'ringmail_boots' };
  const rangerArmor = { head: 'leather_cap', body: 'delvers_jack', hands: 'delvers_wraps', feet: 'delvers_boots' };
  const mageArmor = { head: 'wayfarer_mage_head', body: 'wayfarer_mage_body', hands: 'wayfarer_mage_hands', feet: 'wayfarer_mage_feet' };
  it.each([
    ['player', 'charter_longsword', rangerArmor, mageArmor, 'archer_bow'],
    ['z_archer', 'archer_bow', mageArmor, swordArmor, 'wizard_staff'],
    ['wizard', 'wizard_staff', swordArmor, rangerArmor, 'charter_longsword'],
  ] as const)('GDD §4.1 · %s can start and swap all four armor slots but rejects a foreign weapon', async (kind, weapon, initial, spare, foreign) => {
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(fs.readFileSync(path.join(WEB_ROOT, 'public/poses-bundle.json'), 'utf8'));
    sim.loadLevel(fs.readFileSync(path.join(WEB_ROOT, 'public/maps/sunken_vault.arena.json'), 'utf8'));
    const worn = { weapon, ...initial };
    const bag = [null, ...Object.values(spare), foreign];
    const hero = sim.startRaidWithLoadout!(kind, 101, [], JSON.stringify({ worn, bag }));
    expect(sim.getHeroInventory(hero).worn).toMatchObject(worn);
    const equip = (slot: number) => {
      sim.pushRaidAction(hero, RAID_OP.EQUIP, RAID_PLACE.BAG, slot, -1, -1);
      sim.setInputAndStep(hero, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
    };
    for (let slot = 1; slot <= 4; slot++) equip(slot);
    expect(sim.getHeroInventory(hero).worn).toMatchObject({ weapon, ...spare });
    equip(5);
    expect(sim.getEvents().find(e => e.type === EV.ITEM_REFUSED && e.actor === hero))
      .toMatchObject({ value: RAID_OP.EQUIP, detail: ITEM_REFUSAL.WRONG_CLASS });
    const after = sim.getHeroInventory(hero);
    expect(after.worn.weapon).toBe(weapon);
    expect(after.bag.map(item => item.name)).toEqual([...Object.values(initial), foreign]);
    expect(() => sim.startRaidWithLoadout!(kind, 101, [], JSON.stringify({ worn: { weapon: foreign } })))
      .toThrow('class cannot equip ' + foreign);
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
