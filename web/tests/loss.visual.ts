// SPEC-0021 AC-78. The local raid must settle from its actual death, even after spectating.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { MetaSaveState } from '../src/meta/types';
import { CMD, RAID_OP, RAID_PLACE, WORN_SLOT } from '../src/sim/types';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');

async function preparePack(page: Page) {
  const kit = await page.evaluate(({ op, worn, slots }) => {
    const api = window.__riftide!;
    api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.stepTicks(1);
    const abi = api.scenario!()!;
    const start = api.getTelemetry();
    const hero = start.hero!;
    const { x, z } = hero;
    abi.setHp(hero.id, 300);
    api.useConsumable(0);
    api.stepTicks(360); // Wait out the drink and its regeneration before the duel.
    const remaining = api.getTelemetry().inventory!.wornItems!.utility_1.count;
    abi.act(hero.id, op.UNEQUIP, { place: worn, index: slots.UTILITY_1, slot: 0 });
    api.stepTicks(1);
    abi.act(hero.id, op.DROP, { place: worn, index: slots.HEAD });
    api.stepTicks(6);
    const pack = api.getTelemetry().inventory!;
    // The Southeast Alcove Crate in the Sunken Vault. The normal search reveals its contents.
    api.teleportHero(27.05, 13.45);
    const opened = api.openNearestChestDrawer!();
    api.stepTicks(120);
    return {
      x, z, opened, remaining,
      initial: start.inventory!.wornItems!.utility_1.count,
      head: pack.worn.head, safe: pack.bag.find(item => item.slot === 0),
    };
  }, { op: RAID_OP, worn: RAID_PLACE.WORN, slots: WORN_SLOT });
  expect(kit).toMatchObject({ opened: true, initial: 2, remaining: 1, safe: { name: 'healing_potion', count: 1 } });
  expect(kit.head).toBeFalsy();
  return { x: kit.x, z: kit.z };
}

async function defeat(page: Page, origin: { x: number; z: number }) {
  // Same real attack and downed state as feel/helpScene.ts. Reuse this raid and its pack.
  const before = await page.evaluate(({ x, z, light }) => {
    const api = window.__riftide!;
    const abi = api.scenario!()!;
    api.teleportHero(x, z);
    api.stepTicks(6);
    const { hero, inventory } = api.getTelemetry();
    const rival = abi.spawnPlayer('player', 2, x, z - 1.5, 180, true);
    const ally = abi.spawnPlayer('player', 1, x + 8, z, 0, true);
    if (!hero || !inventory || rival < 0 || ally < 0) throw new Error('Missing participant in the Vault');
    api.stepTicks(1);
    abi.setHp(hero.id, 1);
    for (let i = 0; i < 180 && !abi.down(hero.id).down; i++) {
      abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i % 20 === 0 ? 1 << light : 0 });
      api.stepTicks(1);
    }
    if (!abi.down(hero.id).down) throw new Error('The rival did not down the hero');
    abi.place(rival, x + 20, z);
    api.stepTicks(60);
    return {
      ticks: api.getTelemetry().raidStatus!.giveUpHoldTicks,
      dropped: [...Object.values(inventory.wornItems!), ...inventory.bag.filter(item => item.slot !== 0)]
        .map(item => ({ name: item.name, count: item.count })),
      found: inventory.bag.filter(item => item.slot !== 0).map(item => item.name),
    };
  }, { ...origin, light: CMD.LIGHT });
  expect(before.found.length).toBeGreaterThan(0);
  await page.keyboard.down('f');
  await page.evaluate(n => window.__riftide!.stepLiveInputTicks(n), before.ticks);
  await page.keyboard.up('f');
  await expect(page.locator('#spectator-panel')).toBeVisible();
  return before;
}

async function savedInventory(page: Page) {
  return page.evaluate(() => {
    const save: MetaSaveState = JSON.parse(localStorage.getItem('riftide_meta_save_v1')!).save;
    return {
      worn: Object.values(save.worn).filter(Boolean),
      pack: save.bag.filter(Boolean),
      potions: save.stash.reduce((sum, item) => sum + (item?.id === 'healing_potion' ? item.count : 0), 0),
    };
  });
}

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  const touch = width === 844;
  test.describe(`Fallen at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch });
    test('SPEC-0021 AC-78 final losses and protected potion survive a spectator exit', async ({ page }) => {
      const press = (selector: string) => touch ? page.tap(selector) : page.click(selector);
      await page.goto('/?map=sunken_vault&trace=1' + (touch ? '&touch=1' : ''));
      await page.waitForFunction(() => window.__riftide?.ready);
      const origin = await preparePack(page);
      await expect(page.locator('#loot-take-all-btn')).toBeEnabled();
      await press('#loot-take-all-btn');
      await page.evaluate(() => window.__riftide!.stepTicks(6));
      if (await page.locator('.loot-close').isVisible()) await press('.loot-close');
      const before = await defeat(page, origin);
      await press('#spectate-leave-btn');
      const report = await page.evaluate(() => {
        const api = window.__riftide!;
        api.renderNow();
        const { phase, inventory } = api.getTelemetry();
        return { phase, receipt: inventory?.localLoss };
      });
      expect(report.phase).toBe('fallen');
      await expect(page.locator('.settle-banner')).toHaveCSS('opacity', '1');
      await page.locator('.settle-painting').evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: path.join(shots, `loss-${width}x${height}.png`) });

      const ledger = page.locator('.settle-ledger');
      await expect(ledger).toContainText('Dropped on death');
      await expect(ledger).not.toContainText(/can omit|incomplete|server lists returned/i);
      const lost = ledger.locator('.settle-cell.is-lost');
      const safe = ledger.locator('.settle-cell.is-safe');
      expect(report.receipt?.shattered).toEqual([]);
      const dropped = report.receipt!.dropped.map(({ name, count }) => ({ name, count }));
      expect(dropped).toHaveLength(before.dropped.length);
      expect(dropped).toEqual(expect.arrayContaining(before.dropped));
      await expect(lost).toHaveCount(dropped.length);
      for (const item of report.receipt!.dropped) {
        const cell = lost.filter({ has: page.locator(`[data-loc="haul:${item.name}"]`) }).first();
        await expect(cell).toBeVisible();
        if (item.count > 1) await expect(cell).toContainText(`×${item.count}`);
        if (item.maxLives) await expect(cell).toContainText(`${item.livesRemaining}/${item.maxLives} lives`);
      }
      await expect(lost.locator('[data-loc="haul:pot_helm"], [data-loc="haul:healing_potion"]')).toHaveCount(0);
      await expect(safe).toHaveCount(1);
      await expect(safe.locator('[data-loc="haul:healing_potion"]')).toBeVisible();
      await expect(safe).toContainText(/not extracted/i);
      if (touch) {
        const details = ledger.locator('.settle-details');
        await expect(details.locator('.rc-bar')).toBeInViewport({ ratio: 1 });
        // Force overflow on a shorter screen to exercise the bottom of the paper.
        await page.setViewportSize({ width, height: 335 });
        await details.evaluate(el => { el.scrollTop = el.scrollHeight; });
        expect(await details.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        expect(await ledger.evaluate(el => el.scrollTop)).toBe(0);
        await expect(details.locator('.rc-bar')).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: path.join(shots, 'loss-touch-xp.png') });
        await page.setViewportSize({ width, height });
      }
      // Resume the hub render loop after the deterministic raid steps.
      await page.evaluate(() => window.__riftide!.setManualStep(false));
      await press('#settle-inv-btn');
      await expect(page.locator('.meta-nav-btn[data-meta-tab="inventory"]')).toHaveAttribute('aria-current', 'page');
      // Five potions in the initial Vault plus the one protected dose. No restored starter stack.
      const saved = await savedInventory(page);
      expect(saved).toEqual({ worn: [], pack: [], potions: 6 });
      await page.reload();
      await expect(page.locator('#dive-quick-btn')).toBeVisible();
      expect(await savedInventory(page)).toEqual(saved);
    });
  });
}
