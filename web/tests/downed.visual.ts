// Gate 11 (SPEC-0001 AC-4): a squadmate is downed and the hero kneels into the revive. The screenshot shows the
// downed ally, the gold revive ring filling under them, and the HUD's "REVIVING <name>" prompt. Driven like the feel
// trace (manual step, the scenario ABI, the real raid action), so the picture is the real state, not a mock.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const CMD_LIGHT = 0;
const RAID_OP_REVIVE = 5;
/** Ticks the revive channel has run when the screenshot is taken: about half the 300-tick channel. */
const CHANNEL_TICKS_SHOWN = 150;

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

  const run = await page.evaluate(
    ({ CMD_LIGHT, RAID_OP_REVIVE, CHANNEL_TICKS_SHOWN }) => {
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

      // The hero kneels into the revive, standing still, within reach of the squadmate.
      api.raidAction!(RAID_OP_REVIVE, -1, ally);
      step(CHANNEL_TICKS_SHOWN);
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
    { CMD_LIGHT, RAID_OP_REVIVE, CHANNEL_TICKS_SHOWN }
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
    ({ CMD_LIGHT }) => {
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

      // Keep the rival on the downed squadmate until the squadmate is eliminated (bounded: 600 ticks).
      let eliminatedAfter = -1;
      for (let i = 0; i < 600 && eliminatedAfter < 0; i++) {
        abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
        if (alive() === false) eliminatedAfter = i + 1;
      }
      return { downed, eliminated: eliminatedAfter >= 0, eliminatedAfter, allyAlive: alive() };
    },
    { CMD_LIGHT }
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

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080, touch: false },
  { name: '1280x720', width: 1280, height: 720, touch: false },
  { name: '844x390-touch', width: 844, height: 390, touch: true },
];

for (const vp of VIEWPORTS) {
  test(`AC-15 (SPEC-0003): the stone ring and the downed state stay readable at ${vp.name}`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`/?map=citadel_grounds&trace=1${vp.touch ? '&touch=1' : ''}`);
    await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), undefined, {
      timeout: 20_000,
    });

    // A downed stranger beside a hero who carries a stone: the second prompt (desktop) or the Revive button (touch).
    const run = await page.evaluate((CMD_LIGHT) => {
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
      const stranger = abi.spawnPlayer('player', 2, hero.x + 1.2, hero.z, 180, true);
      abi.spawnPlayer('player', 2, hero.x + 8, hero.z, 90, true); // the stranger's squadmate stands: it goes down
      const striker = abi.spawnPlayer('player', 1, hero.x + 2.7, hero.z, 90, true);
      step(1);
      abi.setHp(stranger, 1);
      for (let i = 0; i < 180 && !abi.down(stranger).down; i++) {
        abi.queueInput(striker, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 << CMD_LIGHT : 0 });
        step(1);
      }
      step(60);
      abi.place(striker, hero.x + 20, hero.z);
      abi.giveItem(hero.id, 'healing_stone');
      step(12); // the client reads its inventory again
      return { stranger, hero: hero.id, downed: Boolean(abi.down(stranger).down) };
    }, CMD_LIGHT);
    expect(run.downed, 'the stranger was knocked down').toBe(true);
    await page.waitForTimeout(600);

    const offer = page.locator(vp.touch ? '.hud-revive-btn' : '.stranger-prompt:not(.hidden)');
    await expect(offer).toBeVisible();
    await expect(offer).toContainText('Revive');
    const under = await page.locator(vp.touch ? '.hud-belt' : '.hud-kit').boundingBox();
    const offerBox = await offer.boundingBox();
    expect(offerBox && under, 'the offer and the bar under it are laid out').toBeTruthy();
    expect(offerBox!.y + offerBox!.height, `offer ${JSON.stringify(offerBox)} vs ${JSON.stringify(under)}`).toBeLessThanOrEqual(under!.y);
    await page.screenshot({ path: path.join(SHOT_DIR, `gate11-stone-offer-${vp.name}.png`) });

    // The stranger stone revive: the dim stone ring about half full.
    const channel = await page.evaluate(
      ({ RAID_OP_REVIVE, stranger }) => {
        const api = window.__riftide!;
        api.raidAction!(RAID_OP_REVIVE, -1, stranger);
        for (let i = 0; i < 150; i++) api.stepTicks(1);
        const t = api.getTelemetry();
        const rings = (window.__riftideTrace!.entries() as Array<{ id: string; data?: Record<string, unknown> }>)
          .filter((e) => e.id === 'revive_ring')
          .map((e) => e.data);
        return { progress: t.raidStatus?.heroRevivingProgress ?? -1, rings };
      },
      { RAID_OP_REVIVE: RAID_OP_REVIVE, stranger: run.stranger }
    );
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(SHOT_DIR, `gate11-stone-ring-${vp.name}.png`) });
    expect(channel.rings).toMatchObject([{ stone: true, dim: true, channelTicks: 300, color: '#4cc9f0' }]);
    expect(channel.progress).toBeGreaterThan(0.3);
    expect(channel.progress).toBeLessThan(0.7);
    expect(errors).toEqual([]);
  });
}
