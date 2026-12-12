import './stepScene';
import './rescueExitScene';
// Feel harness, client side: drive a down → revive → drink scenario in the real client (production build, ?trace=1),
// one sim tick at a time through the manual-step hook, and assert what the client presented for each sim event.
// Gaps that SPEC-0001/0002 will close are pinned as they are today, marked TODO, so the spec flips them.
import { expect, test } from '@playwright/test';
import { GADGET_KIND, RAID_OP, RAID_PLACE } from '../../src/sim/types';
import { markHero } from './markScene';
import { checkHelpRestrictions } from './helpScene';
import { startNova } from './novaScene';
import { causedBy, describeTrace, ofKind, readTrace, saveTrace, waitForRiftide } from './trace';

const CMD_LIGHT = 0;
const CMD_TONIC = 22;
const RAID_OP_REVIVE = 5;

for (const scheme of ['wasd', 'moba'] as const) {
  test(`SPEC-0027 AC-4: Solo players and spectators cannot send Help with ${scheme}`, async ({ page }, info) => {
    await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0');
    await waitForRiftide(page);
    await page.evaluate(scheme => window.__riftide!.setControlScheme(scheme), scheme);
    expect(await page.evaluate(() => window.__riftide!.getControlScheme())).toBe(scheme);
    await checkHelpRestrictions(page);
    await saveTrace(info, `client-help-${scheme}`, await readTrace(page));
  });
}

for (const caster of ['ally', 'rival'] as const) {
  test(`SPEC-0022 AC-11: ${caster} Nova follows sight from cast through the live fuse`, async ({ page }, info) => {
    await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0');
    await waitForRiftide(page);
    const cast = await startNova(page, -6, -9, caster);
    // The same pillar as teamCombat.spec.ts. Move only the viewer. A hidden ally must also lose the ring.
    const result = await page.evaluate(owner => {
      const api = window.__riftide!;
      const trace = window.__riftideTrace!;
      api.teleportHero(-6, -3);
      api.stepTicks(1, { aimYaw: 0 });
      const hidden = api.getTelemetry().tick;
      api.stepTicks(1, { aimYaw: 0 });
      api.teleportHero(-3, -9);
      api.stepTicks(1, { aimYaw: Math.PI / 2 });
      const visible = api.getTelemetry().tick;
      const event = (type: string) => trace.events().find(e => e.actor === owner && e.type === type);
      for (let i = 0; i < 25 && !event('HAZARD_BURST'); i++) api.stepTicks(1, { aimYaw: Math.PI / 2 });
      return { hidden, visible, hazard: event('HAZARD'), burst: event('HAZARD_BURST') };
    }, cast.owner);
    const trace = await readTrace(page);
    await saveTrace(info, `client-nova-${caster}`, trace);
    expect(result.hazard).toMatchObject({ detail: 4500, value: 2 });
    expect(result.burst).toMatchObject({ detail: 4500 });
    const warnings = ofKind(trace, 'vfx', 'nova_boundary');
    expect(warnings.map(e => [e.tick, e.data?.phase])).toEqual([
      [cast.tick, 'cast'], [result.hidden, 'end'], [result.visible, 'cast'],
      [result.hazard!.tick, 'fuse'], [result.burst!.tick, 'end'],
    ]);
    for (const warning of warnings) {
      expect(warning.data?.owner).toBe(cast.owner);
      if (warning.data?.phase === 'end') continue;
      expect(warning.data?.radius).toBeCloseTo(result.hazard!.detail / 1000);
      expect(warning.data?.x).toBeCloseTo(cast.x);
      expect(warning.data?.z).toBeCloseTo(cast.z);
    }
  });
}

test('SPEC-0026 AC-7: an arrow still hits after its Ranger takes cover, but the camera gives no bearing', async ({ page }, info) => {
  await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  for (const hidden of [false, true]) {
    const shot = await page.evaluate(({ hidden, light }) => {
      const api = window.__riftide!;
      const trace = window.__riftideTrace!;
      api.setManualStep(true);
      api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setTorchFog(false);
      api.setLosOcclusion(true);
      api.teleportHero(-6, -9);
      api.stepTicks(1);
      const { id: hero, hp } = api.getTelemetry().hero!;
      const scene = api.scenario!()!;
      const ranger = scene.spawnPlayer('z_archer', 2, -3, -9, 90, true);
      if (ranger < 0) throw new Error('Could not spawn the Ranger');
      api.stepTicks(1);
      trace.clear();
      let release: number | undefined;
      for (let i = 0; i < 60; i++) {
        scene.queueInput(ranger, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i === 0 ? 1 << light : 0 });
        api.stepTicks(1);
        const events = trace.events().filter(e => e.actor === ranger);
        // The projectile stays on the same path. Only its owner moves behind the Citadel pillar.
        if (release === undefined) {
          release = events.find(e => e.type === 'PROJECTILE')?.tick;
          if (hidden && release !== undefined && !scene.place(ranger, -6, -3)) throw new Error('Could not move the Ranger');
        }
        const hit = events.find(e => e.type === 'HIT' && e.other === hero);
        if (!hit) continue;
        const state = api.getTelemetry();
        return { release, hit, marked: state.raidStatus?.marks?.marked, damage: hp - state.hero!.hp };
      }
      throw new Error('No Ranger hit within 60 ticks');
    }, { hidden, light: CMD_LIGHT });
    const trace = await readTrace(page);
    await saveTrace(info, hidden ? 'impact-hidden' : 'impact-visible', trace);
    expect(shot.hit.hitSource).toBe('projectile');
    expect(shot.release).toBeLessThan(shot.hit.tick);
    expect(shot.damage).toBeGreaterThan(0);
    expect(shot.marked).toBe(!hidden); // Independent sight check from the simulation.
    const effects = causedBy(trace, 'HIT', 'vfx').filter(e =>
      e.cause!.actor === shot.hit.actor && e.cause!.other === shot.hit.other && e.cause!.tick === shot.hit.tick);
    expect(effects.filter(e => e.id.startsWith('impact_burst:'))).toHaveLength(1);
    expect(effects.filter(e => e.id === 'camera_kick')).toHaveLength(hidden ? 0 : 1);
  }
});

test('SPEC-0022 AC-14: the anonymous Marked tag follows Ranger sight and expires without a second shot', async ({ page }, info) => {
  await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  const ranger = await markHero(page);
  const tag = page.locator('#marked-status');
  const { hero, hit, mark } = await page.evaluate(ranger => {
    const hero = window.__riftide!.getTelemetry().hero!;
    const shot = window.__riftideTrace!.events().filter(e => e.actor === ranger && e.other === hero.id);
    return { hero, hit: shot.find(e => e.type === 'HIT'), mark: shot.find(e => e.type === 'MARK') };
  }, ranger);
  expect(hit).toMatchObject({ hitSource: 'projectile' });
  expect(mark).toMatchObject({ tick: hit!.tick, value: 240 });
  const checkTag = async (marked: boolean) => {
    const marks = await page.evaluate(() => window.__riftide!.getTelemetry().raidStatus?.marks);
    expect(marks).toEqual({ marked, targets: [] });
    await expect(tag).toBeVisible({ visible: marked });
    if (marked) {
      await expect(tag).toHaveText('Marked');
      for (const attr of ['title', 'aria-label']) expect([null, 'Marked']).toContain(await tag.getAttribute(attr));
    }
  };
  await checkTag(true);

  // Use the Citadel pillar from teamCombat.spec.ts. Only the Ranger moves to regain sight.
  await page.evaluate(({ ranger, target }) => {
    const api = window.__riftide!;
    const scene = api.scenario!()!;
    scene.place(target, -6, -9);
    scene.place(ranger, -6, -3);
    api.stepTicks(1);
  }, { ranger, target: hero.id });
  await checkTag(false);
  await page.evaluate(ranger => {
    const api = window.__riftide!;
    api.scenario!()!.place(ranger, -3, -9);
    api.stepTicks(1);
  }, ranger);
  await checkTag(true);

  // Return to the quiet spawn room and verify that sight recovery did not refresh the timer.
  await page.evaluate(({ ranger, hero, expiry }) => {
    const api = window.__riftide!;
    const scene = api.scenario!()!;
    scene.place(hero.id, hero.x, hero.z);
    scene.place(ranger, hero.x, hero.z - 3);
    api.stepTicks(expiry - 1 - api.getTelemetry().tick);
  }, { ranger, hero, expiry: mark!.tick + mark!.value });
  await checkTag(true);
  await page.evaluate(() => window.__riftide!.stepTicks(1));
  await checkTag(false);
  await saveTrace(info, 'client-marked', await readTrace(page));
});

test('SPEC-0021 AC-31: mute persists once per press across Pause, settlement and reload', async ({ page }) => {
  await page.goto('/?map=sunken_vault&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  const showAudio = async () => {
    await page.locator('[data-meta-tab="settings"]').click();
    await page.locator('[data-tab="audio"]').click();
  };
  const master = page.locator('[data-row-id="master"] input[type="range"]');
  const sfx = page.locator('[data-row-id="sfx"] input[type="range"]');
  const mute = page.getByRole('checkbox', { name: 'Mute all audio' });
  const pauseAudio = page.locator('#pause-screen .pause-toggle').filter({ hasText: 'Audio:' });
  const saved = () => page.evaluate(() => {
    const { save, settings } = JSON.parse(localStorage.getItem('riftide_meta_save_v1')!);
    return { rev: save.rev, muted: settings.audio.muted };
  });

  // Change both sliders to detect any reset to the defaults during a mute.
  await showAudio();
  const masterValue = String(Number(await master.inputValue()) - 1);
  const sfxValue = String(Number(await sfx.inputValue()) - 1);
  await master.press('ArrowLeft');
  await sfx.press('ArrowLeft');
  await expect(page.locator('[data-row-id="master"] .rc-row__meta')).toHaveText(masterValue + '%');
  await expect(page.locator('[data-row-id="sfx"] .rc-row__meta')).toHaveText(sfxValue + '%');
  await page.locator('[data-meta-tab="dive"]').click();
  await page.evaluate(() => window.__riftide!.selectClass('player'));
  await expect(page.locator('#picker-screen')).toBeHidden();
  const before = await saved();
  expect(before.muted).toBe(false);
  await page.keyboard.down('n');
  await page.keyboard.down('n'); // repeat while held
  await page.keyboard.up('n');
  expect(await saved()).toEqual({ rev: before.rev + 1, muted: true });

  await page.keyboard.press('Escape');
  await expect(pauseAudio).toHaveText('Audio: muted (N)');
  await pauseAudio.click();
  await expect(pauseAudio).toHaveText('Audio: on (N)');
  expect(await saved()).toEqual({ rev: before.rev + 2, muted: false });
  await pauseAudio.click();
  await expect(pauseAudio).toHaveText('Audio: muted (N)');
  expect(await saved()).toEqual({ rev: before.rev + 3, muted: true });
  await page.locator('#pause-resume-btn').click();
  await page.evaluate(() => window.__riftide!.triggerSettlement!('extracted'));
  await page.locator('#settle-hall-btn').click();
  await showAudio();
  await expect(mute).toBeChecked();
  await page.reload();
  await waitForRiftide(page);
  await showAudio();
  await expect(mute).toBeChecked();
  await expect(master).toHaveValue(masterValue);
  await expect(sfx).toHaveValue(sfxValue);
  await page.evaluate(() => window.__riftide!.selectClass('player'));
  await expect(page.locator('#picker-screen')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(pauseAudio).toHaveText('Audio: muted (N)');
});

test('SPEC-0026 AC-2: a flare and smoke play at their landing points, a refused throw stays silent', async ({ page }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/?map=citadel_grounds&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  await page.evaluate(() => window.__riftide!.openMetaTab!('inventory'));
  // Equip the two starter stacks through the Vault before the sim reads the loadout.
  for (const [item, slot] of [['Vision Flare', 2], ['Smoke Vial', 3]] as const) {
    const stack = page.locator(`[data-loc^="stash:"][aria-label^="${item},"]:visible`).first();
    // Starter stacks have two items. The belt only accepts a single item from storage.
    await stack.click({ modifiers: ['Alt'] });
    await page.locator('.split-modal-card [data-act="ok"]').click();
    await page.locator('[data-loc^="stash:"].is-empty:visible').first().click();
    await stack.click();
    const belt = page.locator(`[data-loc="worn:utility_${slot}"]:visible`);
    await belt.click();
    await expect(belt).toHaveAttribute('aria-label', new RegExp('^' + item + ','));
  }
  const { hero, events } = await page.evaluate(({ use, worn }) => {
    const api = window.__riftide!;
    api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.stepTicks(2, { aimYaw: 0 });
    const origin = api.getTelemetry().hero!;
    window.__riftideTrace!.clear();
    // These short throws land on clear ground in the starting room. Distances are in cm.
    api.raidAction!(use, worn, 1, -1, -1, 100);
    api.stepTicks(1, { aimYaw: 0 });
    api.raidAction!(use, worn, 2, -1, -1, 200);
    api.stepTicks(65, { aimYaw: 0 }); // the first smoke attempt hits the shared cooldown
    api.raidAction!(use, worn, 2, -1, -1, 200);
    api.stepTicks(1, { aimYaw: 0 });
    const events = window.__riftideTrace!.events()
      .filter(e => e.actor === origin.id && (e.type === 'GADGET' || (e.type === 'ITEM_REFUSED' && e.value === use)));
    return { hero: origin, events };
  }, { use: RAID_OP.USE_UTILITY, worn: RAID_PLACE.WORN });
  const trace = await readTrace(page);
  await saveTrace(info, 'client-gadget-throws', trace);
  expect(events.map(e => e.type)).toEqual(['GADGET', 'ITEM_REFUSED', 'GADGET']);
  const sounds = ofKind(trace, 'sound').filter(e => e.id.startsWith('deploy_'));
  expect(sounds.map(e => e.id), describeTrace(trace).join('\n')).toEqual(['deploy_flare', 'deploy_smoke']);
  for (const [i, kind] of [GADGET_KIND.FLARE, GADGET_KIND.SMOKE].entries()) {
    const sound = sounds[i];
    expect(sound.cause).toMatchObject({ type: 'GADGET', value: kind, actor: hero.id });
    expect(sound.tick).toBe(events[i * 2].tick);
    expect(sound.data?.played).toBe(true);
    expect(sound.data?.x).toBeCloseTo(hero.x + hero.faceX * (i + 1), 2);
    expect(sound.data?.z).toBeCloseTo(hero.z + hero.faceZ * (i + 1), 2);
  }
});

test('SPEC-0026 AC-1: the private exit cadence follows a confirmed channel, reset and retry', async ({ page }, info) => {
  await page.goto('/?map=sunken_vault&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  const result = await page.evaluate(async () => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
    const { actors, hero, seams } = api.getTelemetry();
    const seam = seams[0];
    const abi = api.scenario!()!;
    for (const a of actors) if (a.id !== hero!.id) abi.place(a.id, seams[1].x, seams[1].z);
    const tear = () => api.raidAction!(4, -1, 0, -1, seam.index);
    api.teleportHero(seam.x, seam.z);
    tear();
    api.stepTicks(1);
    const charging = api.getTelemetry().seams[0];
    if (!charging.chargeTicksLeft) throw new Error('Expected a charging two-stage portal');
    api.stepTicks(charging.chargeTicksLeft);
    window.__riftideTrace!.clear();
    // The mixer uses the real Web Audio clock. Separate each beat so manual
    // stepping cannot trigger the same-sound burst limiter within one frame.
    const beat = () => new Promise<void>(resolve => setTimeout(resolve, 1000));
    tear();
    api.stepTicks(1);
    await beat();
    api.stepTicks(74);
    await beat();
    api.stepTicks(1, { moveX: 1 });
    api.stepTicks(70);
    await beat();
    api.teleportHero(seam.x, seam.z);
    tear();
    api.stepTicks(1);
    for (let i = 0; i < 5; i++) {
      await beat();
      api.stepTicks(60);
    }
    return api.getTelemetry().phase;
  });
  const trace = await readTrace(page);
  await saveTrace(info, 'client-exit-retry', trace);
  const sounds = ofKind(trace, 'sound').filter(e => e.id.startsWith('exit_') || e.id === 'extract_success');
  expect(sounds.map(e => e.id), result + '\n' + describeTrace(trace).join('\n')).toEqual([
    'exit_latch', 'exit_tick', 'exit_cut',
    'exit_latch', 'exit_tick', 'exit_tick', 'exit_tick', 'exit_tick', 'extract_success',
  ]);
  expect(sounds[0].cause?.type).toBe('SEAM_CHANNEL');
  expect(sounds[2].cause?.type).toBe('SEAM_CHANNEL_END');
  expect(sounds.at(-1)?.cause?.type).toBe('EXTRACT');
  for (const sound of sounds) expect(sound.data?.played, sound.id).toBe(true);
});

test('SPEC-0034 AC-8: the Bell Cache announces a start, saved progress and completion', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await waitForRiftide(page);
  // The manual cache sequence renders in one task. Allow the floor textures to arrive first.
  await page.waitForLoadState('networkidle');
  const progress = await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
    const abi = api.scenario!()!;
    const { actors, hero } = api.getTelemetry();
    const boss = actors.find(a => a.kind === 'bellwarden')!;
    for (const a of actors) {
      if (a.id !== hero!.id && a.id !== boss.id) abi.place(a.id, 29, -28);
    }
    abi.place(boss.id, 0, 27.6);
    abi.setHp(boss.id, 1);
    api.teleportHero(0, 29);
    api.stepTicks(60, { aimYaw: 0, targetId: boss.id, cmdMask: 1 });
    const view = () => api.cacheView!()!;
    const { source, cache } = view();
    if (!cache.bossDefeated) throw new Error('Bellwarden still alive');
    api.teleportHero(source.x, source.z);
    api.raidAction!(7, 0, source.index);
    api.stepTicks(300);
    const key = view().source.slots.find(i => i.revealed && i.kind === 'key')!;
    api.raidAction!(0, 0, source.index, key.slot);
    api.stepTicks(1);
    api.teleportHero(cache.x, cache.z);
    api.raidAction!(9, -1, cache.place);
    api.stepTicks(90);
    // Manual stepping renders once per batch. The minimap refreshes at 20 Hz.
    for (let frame = 0; frame < 3; ++frame) api.renderNow();
    return view().cache.progressTicks;
  });
  expect(progress).toBe(90);
  await expect(page.locator('[data-action="reliquary"]').first()).toContainText('Unlocking');
  await expect(page.locator('[data-bell-cache]').first()).toBeAttached();
  await page.screenshot({ path: info.outputPath('bell-cache.png') });
  const state = await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepTicks(1, { moveX: 1 });
    const stopped = api.cacheView!()!.cache;
    api.stepTicks(10);
    api.raidAction!(9, -1, stopped.place);
    api.stepTicks(810);
    return { stopped, final: api.cacheView!()!.cache };
  });
  expect(state.stopped).toMatchObject({ channeller: -1, progressTicks: 90 });
  expect(state.final).toMatchObject({ done: 1, hasKey: 0, markerTicks: 600 });
  const trace = await readTrace(page);
  expect(ofKind(trace, 'sound', 'bell_cache_start')).toHaveLength(1);
  expect(ofKind(trace, 'sound', 'bell_cache_open')).toHaveLength(1);
});

import { stoneScene } from './stoneScene';

for (const stranger of [false, true]) {
  test(`SPEC-0003 AC-13: ${stranger ? 'stranger' : 'ally'} stone cue and ring`, async ({ page }) => {
    await page.goto('/?map=citadel_grounds&trace=1');
    await waitForRiftide(page);
    const trace = await stoneScene(page, stranger);
    expect(trace.filter(e => e.kind === 'sound').map(e => e.id)).toEqual([stranger ? 'revive_stranger' : 'revive_stone']);
    expect(trace.find(e => e.id === 'revive_ring')?.data).toMatchObject({
      channelTicks: stranger ? 300 : 180, stone: true, stranger, fillColor: '6adfff',
    });
  });
}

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
      for (let i = 0; i < 64; i++) {
        if (i % 6 === 5) await new Promise(resolve => setTimeout(resolve, 500));
        step(5);
      }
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
  expect(ofKind(start, 'sound').map((e) => e.id)).toEqual(['rescue_start']);
  expect(ofKind(trace, 'sound', 'rescue_breath').map(e => e.tick - run.reviveStart)).toEqual([29, 59, 89, 119, 149, 179, 209, 239, 269]);
  expect(ofKind(trace, 'sound', 'rescue_cut')).toHaveLength(0);
  for (const sound of ofKind(trace, 'sound').filter(e => e.id.startsWith('rescue_'))) {
    expect(sound.data?.played, sound.id).toBe(true);
  }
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
  // The stack can also contain a completed revive while the drink starts.
  const fullFill = drinkBars.find((e) => /(?:^| \| )drink:[^:]+:1\.00:/.test(barValue(e)));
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
