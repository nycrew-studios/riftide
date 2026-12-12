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
    async ({ CMD_LIGHT, CMD_TONIC, RAID_OP_REVIVE }) => {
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
      // The hero (client-driven) crawls east while downed. Scripted movement only applies in the real-time frame loop
      // (stepTicks ignores it), so the crawl runs in real time and frames are drawn as in play; the view reads
      // movement from them.
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const crawlFrom = api.getTelemetry().hero!;
      api.setManualStep(false);
      api.scriptInput!({ moveX: 1, moveZ: 0 });
      const crawlStart = tick();
      while (tick() - crawlStart < 40) await frame();
      api.scriptInput!(null);
      api.setManualStep(true);
      const crawlTo = api.getTelemetry().hero!;
      const crawlDist = Math.hypot(crawlTo.x - crawlFrom.x, crawlTo.z - crawlFrom.z);
      step(30); // stops: lies still until the revive
      const v = api.getTelemetry().hero!;
      abi.place(r, v.x - 20, v.z);
      abi.place(b, v.x + 1.5, v.z);

      // 2. The squadmate revives: 300 ticks.
      abi.act(b, RAID_OP_REVIVE, { index: a });
      const reviveStart = tick() + 1;
      for (let i = 0; i < 64; i++) step(5);
      const revived = !abi.down(a).down;

      // 3. The hero drinks a tonic at 25% health.
      const hpBefore = api.getTelemetry().hero!.hp;
      api.stepTicks(1, { cmdMask: 1 << CMD_TONIC });
      const drinkTick = tick();
      step(40);
      const hpCommitted = api.getTelemetry().hero!.hp; // SPEC-0002: the drink committed, the regen just began
      step(300);
      return {
        a, b, r, downTick, reviveStart, revived, hpBefore, drinkTick, hpCommitted,
        hpAfter: api.getTelemetry().hero!.hp,
        crawlDist,
      };
    },
    { CMD_LIGHT, CMD_TONIC, RAID_OP_REVIVE }
  );

  const trace = await readTrace(page);
  await saveTrace(info, 'client-down-revive-drink', trace);
  const why = describeTrace(trace).join('\n');
  expect(errors).toEqual([]);
  expect(run.downTick, why).toBeGreaterThan(0);
  expect(run.revived, why).toBe(true);
  // The premise of the crawl assertion: the downed hero really moved while crawling (the sim's crawl speed, 0.45 m/s).
  expect(run.crawlDist, why).toBeGreaterThan(0.2);

  // EV DOWN on the hero: banner + hurt sound, the downed bar in the action bar (SPEC-0017), and the hero's clip changes.
  const down = causedBy(trace, 'DOWN');
  expect(down.every((e) => e.cause!.actor === run.a)).toBe(true);
  expect(ofKind(down, 'banner').map((e) => e.id)).toEqual(['DOWNED · CRAWL TO COVER OR CALL SQUAD FOR REVIVE']);
  expect(ofKind(down, 'sound').map((e) => e.id)).toEqual(['player_hurt']);
  expect(down.every((e) => e.tick === run.downTick || e.kind !== 'banner')).toBe(true);
  // The action bar's trace value is each bar as `id:state:fill:title`, joined by ' | ' (ui/hud/actionBar.ts); null when empty.
  const stack = ofKind(trace, 'hud', 'action_bar');
  const barValue = (e: { data?: Record<string, unknown> }) => String(e.data?.value ?? '');
  const shown = stack.find((e) => barValue(e).includes('downed:running'));
  expect(shown?.tick, why).toBe(run.downTick);
  expect(barValue(shown!)).toContain('Downed · bleeding out');
  // The hero's clip from the down to the revive: it falls once (Down_Fall, 48 ticks), lies on the idle loop, crawls
  // while it moves (Down_Crawl), lies still again when it stops, and is being revived. Its hit reaction is replaced
  // by the fall.
  const heroClips = trace.filter((e) => e.kind === 'anim' && e.actor === run.a && e.tick >= run.downTick);
  const duringDown = heroClips.filter((e) => e.tick < run.reviveStart + 299).map((e) => e.id);
  expect(duringDown, why).toEqual(['Down_Fall', 'Down_Idle', 'Down_Crawl', 'Down_Idle', 'Down_Being_Revived']);

  // EV REVIVE (start): the reviver kneels, every client sees the ring on the downed hero and hears the cast start.
  const start = causedBy(trace, 'REVIVE');
  expect(ofKind(start, 'vfx').map((e) => e.id).sort()).toEqual(['revive_ring', 'shockwave_ring']);
  // SPEC-0027 AC-1. The nine breaths belong to the active channel, not to the source event.
  expect(ofKind(start, 'sound').map((e) => e.id)).toEqual(['rescue_start']);
  const breaths = ofKind(trace, 'sound', 'rescue_breath');
  expect(breaths, why).toHaveLength(9);
  expect(breaths.every((e) => !e.cause && e.tick > run.reviveStart && e.tick < run.reviveStart + 299), why).toBe(true);
  expect(ofKind(trace, 'sound', 'rescue_cut')).toHaveLength(0);
  // The reviver kneels in; the target is held on Down_Being_Revived.
  expect(ofKind(start, 'anim').map((e) => e.id).sort()).toEqual(['Down_Being_Revived', 'Revive_Kneel_In']);

  // EV REVIVED, 299 ticks after the start: float + sound + banner, the panel hides.
  const revived = causedBy(trace, 'REVIVED');
  expect(ofKind(revived, 'float').map((e) => e.id)).toEqual(['REVIVED!']);
  expect(ofKind(revived, 'sound').map((e) => e.id)).toEqual(['rescue_gasp']);
  expect(ofKind(revived, 'banner').map((e) => e.id)).toEqual(['BACK IN THE FIGHT!']);
  expect(revived[0].cause!.tick).toBe(run.reviveStart + 299);
  // The downed bar leaves with the revive: the first stack without it is the revive's last tick.
  expect(stack.find((e) => e.tick > run.downTick && !barValue(e).includes('downed:'))?.tick, why).toBe(run.reviveStart + 299);
  // Get-up: the hero stands once, on Get_Up (36 ticks at 1.2 s, 72 ticks), before the drink.
  expect(heroClips.filter((e) => e.tick >= run.reviveStart + 299 && e.tick < run.drinkTick).map((e) => e.id)).toEqual(['Get_Up']);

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
  // SPEC-0017 AC-10: the action bar's drink entry appears on the drink's start tick and reaches fill 1 on the commit tick (± 1 frame).
  const drinkBars = stack.filter((e) => barValue(e).includes('drink:'));
  expect(drinkBars[0]?.tick, why).toBe(startTick);
  expect(barValue(drinkBars[0])).toContain('Drinking · ');
  // A completed revive can share this stack. Match only the drink bar.
  const fullFill = drinkBars.find((e) => barValue(e).split(' | ').some((bar) => /^drink:[^:]+:1\.00:/.test(bar)));
  expect(Math.abs((fullFill?.tick ?? -99) - heal[0].cause!.tick), why).toBeLessThanOrEqual(1);
  // Its start: a sound and a clip. The drink clip is a short cast (no drink clip exists), not an attack swing.
  expect(drinkStart.map((e) => `${e.kind}:${e.id}`).sort()).toEqual(['anim:Drink', 'sound:potion_drink']);

  // SPEC-0017 AC-10: a drink cut short by an attack keeps the potion and logs "Drink cancelled · potion kept" on the cancel tick.
  const cancel = await page.evaluate(
    ({ CMD_LIGHT, CMD_TONIC }) => {
      const api = window.__riftide!;
      const tick = () => api.getTelemetry().tick;
      // Damage the hero first: the first drink may have healed it to full, and a full-HP press drops as DROP_FULL_HEALTH.
      const abi = api.scenario?.();
      if (!abi) throw new Error('scenario ABI unavailable');
      const hero = api.getTelemetry().hero!;
      abi.setHp(hero.id, 100);
      const targetId = abi.spawnPlayer('player', 2, hero.x, hero.z - 1.5, 180, true);
      api.stepTicks(1);
      api.stepTicks(1, { cmdMask: 1 << CMD_TONIC });
      const startTick = tick();
      for (let i = 0; i < 9; i++) api.stepTicks(1); // frame 10 of 30: before the commit
      api.stepTicks(1, { cmdMask: 1 << CMD_LIGHT, targetId }); // the attack cancels the drink
      const cancelTick = tick();
      api.stepTicks(1);
      return { startTick, cancelTick };
    },
    { CMD_LIGHT, CMD_TONIC }
  );
  const later = ofKind(await readTrace(page), 'hud', 'action_bar').filter((e) => e.tick >= cancel.startTick);
  const cancelled = later.find((e) => barValue(e).includes('Drink cancelled · potion kept'));
  expect(cancelled?.tick, describeTrace(await readTrace(page)).join('\n')).toBe(cancel.cancelTick);
});

test('AC-13 (SPEC-0003): a stone revive shows the stone start cue, the stone ring and "Healing stone used"', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await waitForRiftide(page);

  const run = await page.evaluate(
    ({ CMD_LIGHT, RAID_OP_REVIVE }) => {
      const api = window.__riftide!;
      const tr = window.__riftideTrace!;
      api.selectClass('player');
      api.setManualStep(true);
      api.setTorchFog(false);
      api.stepTicks(1);
      const abi = api.scenario?.();
      if (!abi) throw new Error('scenario ABI unavailable');
      const step = (n = 1) => {
        for (let i = 0; i < n; i++) api.stepTicks(1);
      };

      const hero = api.getTelemetry().hero!;
      const ally = abi.spawnPlayer('player', 1, hero.x + 1.2, hero.z, 180, true);
      const rival = abi.spawnPlayer('player', 2, hero.x + 2.7, hero.z, 90, true);
      step(1);
      abi.setHp(ally, 1);
      for (let i = 0; i < 180 && !abi.down(ally).down; i++) {
        abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
      }
      step(60);
      abi.place(rival, hero.x + 20, hero.z);
      const given = abi.giveItem(hero.id, 'healing_stone');
      tr.clear();

      api.raidAction!(RAID_OP_REVIVE, -1, ally);
      step(200); // 180 ticks, and a little more
      return { given, hero: hero.id, ally, revived: !abi.down(ally).down, stones: abi.items(hero.id) };
    },
    { CMD_LIGHT, RAID_OP_REVIVE }
  );

  const trace = await readTrace(page);
  await saveTrace(info, 'client-stone-revive', trace);
  const why = describeTrace(trace).join('\n');
  expect(errors).toEqual([]);
  expect(run.given, why).toBe(true);
  expect(run.revived, why).toBe(true);

  const start = causedBy(trace, 'REVIVE');
  const ring = ofKind(start, 'vfx', 'revive_ring');
  expect(ring.map((e) => e.data), why).toMatchObject([{ channelTicks: 180, stone: true, color: '#4cc9f0', dim: false }]);
  // SPEC-0027 preserves the higher pitch and the shorter channel of a stone rescue.
  expect(ofKind(start, 'sound').map((e) => [e.id, e.data?.pitch]), why).toEqual([['rescue_start', 1.3]]);
  expect(ofKind(trace, 'sound', 'rescue_breath'), why).toHaveLength(5);

  const end = causedBy(trace, 'REVIVE_END');
  expect(ofKind(end, 'hud', 'notice_toast').map((e) => e.data?.value), why).toEqual(['Healing stone used']);
  expect(JSON.stringify(run.stones)).not.toContain('healing_stone'); // the one stone was used
});
