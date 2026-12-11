// Feel harness, client side: drive a down → revive → drink scenario in the real client (production build, ?trace=1),
// one sim tick at a time through the manual-step hook, and assert what the client presented for each sim event.
// Gaps that SPEC-0001/0002 will close are pinned as they are today, marked TODO, so the spec flips them.
import { expect, test } from '@playwright/test';
import { causedBy, describeTrace, ofKind, readTrace, saveTrace, waitForRiftide } from './trace';

const CMD_LIGHT = 0;
const CMD_TONIC = 22;
const RAID_OP_REVIVE = 5;

test('client trace: down, revive and drink are presented with their causing events', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await waitForRiftide(page);

  const run = await page.evaluate(
    ({ CMD_LIGHT, CMD_TONIC, RAID_OP_REVIVE }) => {
      const api = window.__riftide!;
      const tr = window.__riftideTrace!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.stepTicks(1);
      const abi = api.scenario?.();
      if (!abi) throw new Error('scenario ABI unavailable');
      const tick = () => api.getTelemetry().tick;
      const step = (n = 1) => {
        for (let i = 0; i < n; i++) api.stepTicks(1);
      };

      const hero = api.getTelemetry().hero!;
      const a = hero.id;
      const r = abi.spawnPlayer('player', 2, hero.x, hero.z - 1.5, 180, true); // north of the hero, facing it
      const b = abi.spawnPlayer('player', 1, hero.x + 8, hero.z, 0, true);
      step(1);
      tr.clear();

      // 1. The rival's lights put the hero (at 1 health) down.
      abi.setHp(a, 1);
      let downTick = -1;
      for (let i = 0; i < 180 && downTick < 0; i++) {
        abi.queueInput(r, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
        if (abi.down(a).down) downTick = abi.down(a).downTick ?? tick();
      }
      step(60); // the knockdown plays out; the hero lies
      const v = api.getTelemetry().hero!;
      abi.place(r, v.x - 20, v.z);
      abi.place(b, v.x + 1.5, v.z);

      // 2. The squadmate revives: 300 ticks.
      abi.act(b, RAID_OP_REVIVE, { index: a });
      const reviveStart = tick() + 1;
      for (let i = 0; i < 64; i++) step(5);
      const revived = !abi.down(a).down;

      // 3. The hero drinks a tonic at 250 health.
      const hpBefore = api.getTelemetry().hero!.hp;
      api.stepTicks(1, { cmdMask: 1 << CMD_TONIC });
      const drinkTick = tick();
      step(40);
      const hpCommitted = api.getTelemetry().hero!.hp; // SPEC-0002: the drink committed, the regen just began
      step(300);
      return { a, b, r, downTick, reviveStart, revived, hpBefore, drinkTick, hpCommitted, hpAfter: api.getTelemetry().hero!.hp };
    },
    { CMD_LIGHT, CMD_TONIC, RAID_OP_REVIVE }
  );

  const trace = await readTrace(page);
  await saveTrace(info, 'client-down-revive-drink', trace);
  const why = describeTrace(trace).join('\n');
  expect(errors).toEqual([]);
  expect(run.downTick, why).toBeGreaterThan(0);
  expect(run.revived, why).toBe(true);

  // EV DOWN on the hero: banner + hurt sound, the downed panel, and the hero's clip changes.
  const down = causedBy(trace, 'DOWN');
  expect(down.every((e) => e.cause!.actor === run.a)).toBe(true);
  expect(ofKind(down, 'banner').map((e) => e.id)).toEqual(['DOWNED · CRAWL TO COVER OR CALL SQUAD FOR REVIVE']);
  expect(ofKind(down, 'sound').map((e) => e.id)).toEqual(['player_hurt']);
  expect(down.every((e) => e.tick === run.downTick || e.kind !== 'banner')).toBe(true);
  const panel = ofKind(trace, 'hud', 'downed_panel');
  const shown = panel.find((e) => e.data?.value === 'shown');
  expect(shown?.tick, why).toBe(run.downTick);
  // The hero's clip from the down to the revive: today the hit reaction holds through the whole down and the
  // get-up (no down, crawl or get-up clips). TODO(SPEC-0001 AC-2/AC-3): expect Down_Fall, then the crawl clip.
  const heroClips = trace.filter((e) => e.kind === 'anim' && e.actor === run.a && e.tick >= run.downTick);
  const duringDown = heroClips.filter((e) => e.tick < run.reviveStart + 299).map((e) => e.id);
  expect(duringDown, why).toEqual(['Hit_A']);

  // EV REVIVE (start): silent today.
  // TODO(SPEC-0001 AC-4): flip to expect the revive ring and the reviver's kneel clip.
  expect(causedBy(trace, 'REVIVE')).toEqual([]);

  // EV REVIVED, 299 ticks after the start: float + sound + banner, the panel hides.
  const revived = causedBy(trace, 'REVIVED');
  expect(ofKind(revived, 'float').map((e) => e.id)).toEqual(['REVIVED!']);
  expect(ofKind(revived, 'sound').map((e) => e.id)).toEqual(['potion_drink']);
  expect(ofKind(revived, 'banner').map((e) => e.id)).toEqual(['BACK IN THE FIGHT!']);
  expect(revived[0].cause!.tick).toBe(run.reviveStart + 299);
  expect(panel.at(-1)).toMatchObject({ tick: run.reviveStart + 299, data: { value: null } });
  // No get-up clip on REVIVED: the hero's next clip change is the drink. TODO(SPEC-0001): a get-up clip.
  expect(heroClips.filter((e) => e.tick >= run.reviveStart + 299 && e.tick < run.drinkTick)).toEqual([]);

  // drink_tonic (SPEC-0002): EV HEAL on frame 30 commits 300 over 5 s → the '+300' float, the glow chime and the
  // green motes; the health then comes over the regen, not at once.
  expect(run.hpCommitted - run.hpBefore, why).toBeLessThan(60);
  expect(run.hpAfter - run.hpBefore).toBe(300);
  const heal = causedBy(trace, 'HEAL').filter((e) => e.cause!.actor === run.a);
  expect(heal.map((e) => `${e.kind}:${e.id}`).sort()).toEqual([
    'float:+300',
    'sound:potion_glow',
    'vfx:gear_swap_burst',
    'vfx:shockwave_ring', // the burst's own ring at the drinker's feet
  ]);
  // EV REGEN_TICK once a second of the regen (4 of them: the 5th second is its end): the ring and the hero's shimmer.
  const regenTicks = causedBy(trace, 'REGEN_TICK').filter((e) => e.cause!.actor === run.a);
  expect(ofKind(regenTicks, 'sound').map((e) => e.id)).toEqual(Array(4).fill('regen_shimmer'));
  expect(ofKind(regenTicks, 'vfx').map((e) => e.id)).toEqual(Array(4).fill('shockwave_ring'));
  // The HP bar's regen icon shows for the regen and hides at its end (AC-8's countdown pill).
  const icon = ofKind(trace, 'hud', 'regen_icon');
  const iconShown = icon.filter((e) => e.data?.value === 'shown');
  expect(iconShown.length, why).toBe(1);
  expect(iconShown[0].tick).toBe(heal[0].cause!.tick);
  expect(icon.at(-1)?.data?.value ?? null).toBe(null);
  // The press is buffered behind the get-up (the reaction still runs), so the drink starts when control returns.
  const drinkStart = causedBy(trace, 'MOVE_START').filter((e) => e.cause!.actor === run.a && e.tick >= run.drinkTick);
  expect(drinkStart.length, why).toBeGreaterThan(0);
  const startTick = drinkStart[0].cause!.tick;
  expect(heal[0].cause!.tick - startTick).toBe(29); // frame 30
  // Its start: a sound and a clip. TODO(SPEC-0002): a drink clip, not an attack swing.
  expect(drinkStart.map((e) => `${e.kind}:${e.id}`).sort()).toEqual(['anim:2H_Melee_Attack_Slice', 'sound:potion_drink']);
});
