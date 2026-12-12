import { CMD, RAID_OP } from '../src/sim/types';
// Gate 11 (SPEC-0001 AC-4): a squadmate is downed and the hero kneels into the revive. The screenshot shows the
// downed ally, the gold revive ring filling under them, and the HUD's "REVIVING <name>" prompt. Driven like the feel
// trace (manual step, the scenario ABI, the real raid action), so the picture is the real state, not a mock.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { knockDownHero } from './feel/helpScene';
import { stoneScene } from './feel/stoneScene';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CMD_LIGHT = 0;
/** Ticks the revive channel has run when the screenshot is taken: about half the 300-tick channel. */
const CHANNEL_TICKS_SHOWN = 150;

test('SPEC-0021 AC-47: only a fresh uninterrupted hold while downed gives up', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await page.waitForFunction(() => window.__riftide?.ready);
  const rival = await knockDownHero(page, { holdBeforeDown: true });
  const duration = await page.evaluate(rival => {
    const api = window.__riftide!;
    const { hero, raidStatus } = api.getTelemetry();
    api.scenario!()!.place(rival, hero!.x + 20, hero!.z);
    return raidStatus!.giveUpHoldTicks;
  }, rival);
  const step = (ticks: number) => page.evaluate(n => {
    const api = window.__riftide!;
    api.stepLiveInputTicks(n);
    return api.getTelemetry().raidStatus?.heroDowned;
  }, ticks);
  const progress = () => page.locator('#give-up-btn').evaluate(el => (el as HTMLElement).style.getPropertyValue('--hold'));
  expect(await step(duration)).toBe(true);
  expect(await progress()).toBe('0');
  await page.keyboard.up('f');

  await page.keyboard.down('f');
  expect(await step(Math.floor(duration / 2))).toBe(true);
  expect(Number(await progress())).toBeGreaterThan(0);
  await page.keyboard.up('f');
  expect(await step(1)).toBe(true);
  expect(await progress()).toBe('0');

  await page.keyboard.down('f');
  expect(await step(1)).toBe(true);
  await page.keyboard.press('g'); // SPEC-0027: a Help request must not release the F hold.
  expect(await step(duration - 2)).toBe(true);
  const result = await page.evaluate(() => {
    const api = window.__riftide!;
    const id = api.getTelemetry().hero!.id;
    api.stepLiveInputTicks(1);
    return api.scenario!()!.rawEvents().find(e => e.actor === id && e.name === 'down_out');
  });
  await page.keyboard.up('f');
  expect(result).toMatchObject({ detail: 4 }); // combat/downed.h DOWN_OUT_GAVE_UP
});

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`SPEC-0003 AC-15: stone revive at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?map=citadel_grounds&trace=1' + (width === 844 ? '&touch=1' : ''));
    await page.waitForFunction(() => window.__riftide?.ready);
    // Let the Citadel textures load before the manual simulation stops the render loop.
    await page.waitForLoadState('networkidle');
    const trace = await stoneScene(page);
    expect(trace.find(e => e.id === 'revive_ring')?.data).toMatchObject({ channelTicks: 180, fillColor: '6adfff' });
    await expect(page.locator('[data-action="downed"]')).toBeVisible();
    const covered = await page.locator('[data-action="revived"]').evaluate(el => {
      const a = el.getBoundingClientRect();
      return [...document.querySelectorAll('.compass-pip')].some(pip => {
        const b = pip.getBoundingClientRect();
        return b.width > 0 && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
      });
    });
    expect(covered).toBe(false);
    await page.screenshot({ path: path.join(SHOT_DIR, `stone-revive-${width}x${height}.png`) });
  });

  test(`SPEC-0026 AC-5: muted finisher warning at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?map=citadel_grounds&trace=1' + (width === 844 ? '&touch=1' : ''));
    await page.waitForFunction(() => window.__riftide?.ready);
    await page.waitForLoadState('networkidle');
    const rival = await knockDownHero(page);
    await page.keyboard.press('n');
    await page.evaluate(rival => {
      const api = window.__riftide!;
      const abi = api.scenario!()!;
      const hero = api.getTelemetry().hero!;
      abi.place(rival, hero.x + 1.6, hero.z);
      api.stepTicks(3);
      abi.act(rival, 15, { index: hero.id }); // RAID_OP.EXECUTE
      api.stepTicks(20);
    }, rival);
    const arrow = page.locator('#finisher-warning');
    await expect(arrow).toBeVisible();
    const label = page.locator('[data-action="downed"] .rc-action__label');
    if (width <= 1280) await expect(label).toHaveText('Downed');
    expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Manual stepping stops the normal layout pass after ResizeObserver reports the new HUD size.
    await page.evaluate(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      window.__riftide!.stepTicks(1);
    });
    expect(await label.evaluate(el => {
      const label = el.getBoundingClientRect();
      return Array.from(document.querySelectorAll('.compass-pip:not(.hidden)')).filter(pip => {
        const r = pip.getBoundingClientRect();
        return r.left < label.right && r.right > label.left && r.top < label.bottom && r.bottom > label.top;
      }).map(pip => pip.textContent);
    })).toEqual([]);
    await page.screenshot({ path: path.join(SHOT_DIR, `finisher-warning-${width}x${height}.png`) });
    await page.evaluate(rival => {
      const api = window.__riftide!;
      api.scenario!()!.act(rival, 6, {}); // RAID_OP.REVIVE_STOP also stops a finisher
      api.stepTicks(1);
    }, rival);
    await expect(arrow).toBeHidden();
  });
}

test('Gate 11: a downed squadmate with the hero kneeling into the revive (SPEC-0001 AC-4)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), undefined, {
    timeout: 20_000,
  });

  const down = await page.evaluate(
    (CMD_LIGHT) => {
      const api = window.__riftide!;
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
      // The squadmate stands 1.2 m from the hero. The rival stands 1.5 m past the squadmate, facing it, so the hero
      // is out of the rival's reach while the squadmate is knocked down.
      const ally = abi.spawnPlayer('player', 1, hero.x + 1.2, hero.z, 180, true);
      const rival = abi.spawnPlayer('player', 2, hero.x + 2.7, hero.z, 90, true);
      step(1);
      abi.setHp(ally, 1);
      let downed = false;
      for (let i = 0; i < 180 && !downed; i++) {
        abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
        downed = Boolean(abi.down(ally).down);
      }
      step(60); // the knockdown plays out; the squadmate lies
      abi.place(rival, hero.x + 20, hero.z); // the rival leaves; only the revive is on screen

      return { ally, downed, x: hero.x, z: hero.z };
    }, CMD_LIGHT
  );
  // SPEC-0003 AC-11. Press the real control while busy. The client must not send a refused revive.
  const available = page.locator('.interact-prompt:not(.hidden)').filter({ hasText: /Revive P1/i });
  await expect(available).toBeVisible();
  const move = await page.evaluate(heavy => {
    const api = window.__riftide!;
    api.stepTicks(1, { aimYaw: 0, cmdMask: 1 << heavy });
    return api.getTelemetry().hero!.moveId;
  }, CMD.HEAVY);
  expect(move).toBeGreaterThanOrEqual(0);
  await expect(available).toBeHidden();
  await page.keyboard.down('f');
  const actions = await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepTicks(1);
    return api.scenario!()!.rawEvents().map(e => e.name);
  });
  await page.keyboard.up('f');
  expect(actions).not.toContain('item_refused');
  expect(actions).not.toContain('revive');
  await page.evaluate(({ x, z }) => {
    const api = window.__riftide!;
    api.stepTicks(90);
    api.teleportHero(x, z);
    api.stepTicks(1);
  }, down);
  await expect(available).toBeVisible();
  await page.keyboard.down('f');
  const run = await page.evaluate(
    ({ ally, downed, CHANNEL_TICKS_SHOWN }) => {
      const api = window.__riftide!;
      for (let i = 0; i < CHANNEL_TICKS_SHOWN; i++) api.stepTicks(1);
      const t = api.getTelemetry();
      const allySlot = t.players.find((p) => p.actorId === ally)?.playerSlot ?? -2;
      const allyAnims = (window.__riftideTrace!.entries() as Array<{ kind: string; id: string; actor?: number }>)
        .filter((e) => e.kind === 'anim' && e.actor === ally)
        .map((e) => e.id);
      return {
        ally,
        allyAnims,
        downed,
        allySlot,
        revivingSlot: t.raidStatus?.heroRevivingSlot ?? -2,
        revivingProgress: t.raidStatus?.heroRevivingProgress ?? -1,
      };
    },
    { ...down, CHANNEL_TICKS_SHOWN }
  );

  // Let the HUD and the renderer catch up with the state the sim just reached, then take the picture.
  await page.waitForTimeout(600);
  const promptEl = page.locator('.interact-prompt:not(.hidden)');
  const prompt = await promptEl.textContent();
  const promptVisible = await promptEl.isVisible();
  const promptBox = await promptEl.boundingBox();
  const barBox = await page.locator('.hud-kit').boundingBox();
  await page.screenshot({ path: path.join(SHOT_DIR, 'gate11-downed-revive-1280x720.png') });

  expect(errors).toEqual([]);
  expect(run.downed, 'the squadmate was knocked down').toBe(true);
  // The downed squadmate lies on the downed clips (fall, then the idle or being-revived loop), not a standing one.
  expect(run.allyAnims.at(-1), `squadmate clips ${run.allyAnims.join(' > ')}`).toMatch(/^Down_/);
  expect(run.revivingSlot, 'the hero is channelling on the downed squadmate').toBe(run.allySlot);
  // About half the 300-tick channel has run: the ring and the HUD fill are at 50%.
  expect(run.revivingProgress).toBeGreaterThan(0.3);
  expect(run.revivingProgress).toBeLessThan(0.7);
  // The HUD names the player being revived, rather than a generic "squadmate".
  expect(prompt, 'the HUD prompt shows the revive').toMatch(/^HOLD F · REVIVE P1/); // SPEC-0017: the prompt keeps the verb; the % and time are in the action bar
  expect(promptVisible, 'the HUD prompt is on screen').toBe(true);
  // Actions sit above the kit bar (UI direction): the prompt must not overlap it.
  expect(promptBox && barBox, 'prompt and kit bar are laid out').toBeTruthy();
  expect(promptBox!.y + promptBox!.height, `prompt ${JSON.stringify(promptBox)} vs kit bar ${JSON.stringify(barBox)}`).toBeLessThanOrEqual(barBox!.y);
});

// #65: a downed squadmate is eliminated while the rival keeps hitting. The revive prompt and the revive banner must end with
// the target, and the screen must not ask the hero to revive a player who is out.
test('Gate 11b: the revive prompt and banner end when the downed squadmate is eliminated (#65)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), undefined, {
    timeout: 20_000,
  });

  const run = await page.evaluate(
    ({ CMD_LIGHT, giveUp }) => {
      const api = window.__riftide!;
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
      const alive = () => api.getTelemetry().players.find((p) => p.actorId === ally)?.alive ?? null;

      // Knock the squadmate down with the rival's light attacks, as in Gate 11.
      let downed = false;
      for (let i = 0; i < 180 && !downed; i++) {
        abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
        downed = Boolean(abi.down(ally).down);
      }

      // Give up while the revive banner is still live, independent of knockback and attack cadence.
      abi.act(ally, giveUp, {});
      let eliminatedAfter = -1;
      for (let i = 0; i < 10 && eliminatedAfter < 0; i++) {
        step(1);
        if (alive() === false) eliminatedAfter = i + 1;
      }
      return { downed, eliminated: eliminatedAfter >= 0, eliminatedAfter, allyAlive: alive() };
    },
    { CMD_LIGHT, giveUp: RAID_OP.GIVE_UP }
  );

  // Let the HUD and the banner catch up with the state the sim reached.
  await page.waitForTimeout(600);
  // Both elements can be hidden after elimination. Read the current frame without waiting for them to appear.
  const { prompt, banner } = await page.evaluate(() => ({
    prompt: document.querySelector('.interact-prompt:not(.hidden)')?.textContent,
    banner: document.querySelector('.raid-banner.show')?.textContent,
  }));

  expect(errors).toEqual([]);
  expect(run.downed, 'the squadmate was knocked down').toBe(true);
  expect(run.eliminated, `the squadmate was eliminated (alive: ${String(run.allyAlive)})`).toBe(true);
  expect(prompt ?? '', 'no revive prompt for an eliminated squadmate').not.toMatch(/REVIVE/i);
  expect(banner ?? '', 'no revive banner for an eliminated squadmate').not.toMatch(/REVIVE/i);
});
