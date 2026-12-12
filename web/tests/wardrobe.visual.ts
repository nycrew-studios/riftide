// SPEC-0021 AC-72, AC-73, AC-75. Exercise the real offline hub and saved equipment.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectHubNavFits, expectLedgerLayout } from './helpers/hubLayout';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
const skin = 'sword:ash_revenant';
const url = '/?map=sunken_vault&models=base&trace=1';
const tab = (page: Page, id: string) => page.locator(`.meta-nav-btn[data-meta-tab="${id}"]`);

async function waitForHub(page: Page) {
  // The Dive button can appear before startup finishes selecting the initial tab.
  await page.waitForFunction(() => window.__riftide?.ready);
  await expect(page.locator('#launch')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('#dive-quick-btn')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function openHub(page: Page, touch = false) {
  await page.goto(url + (touch ? '&touch=1' : ''));
  await waitForHub(page);
}

async function preview(page: Page, id: string) {
  const stage = page.locator(`.wardrobe-stage[data-skin="${id}"][data-ready="true"]:visible`);
  await expect(stage).toHaveRole('slider', { timeout: 15_000 });
  const canvas = stage.locator('canvas');
  await expect(canvas).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator('.wardrobe-stage:visible')).toHaveCount(1);
  return stage;
}

async function turn(page: Page, stage: Locator) {
  await expect(stage).toHaveAttribute('aria-valuenow', '0');
  await stage.press('Enter');
  await expect(page.locator('.meta-store-page .rc-row[aria-selected=true]')).toHaveAttribute('data-state', 'ok');
  await stage.press('ArrowRight');
  await expect(stage).toHaveAttribute('aria-valuenow', '15');
  await stage.press('Home');
  await expect(stage).toHaveAttribute('aria-valuenow', '0');
  const box = await stage.boundingBox();
  if (!box) throw new Error('Missing the wardrobe turntable');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, y, { steps: 6 });
  await page.mouse.up();
  const angle = Number(await stage.getAttribute('aria-valuenow'));
  expect(angle).toBeGreaterThan(0);
  expect(angle).toBeLessThan(360);
  await stage.press('Home');
  await expect(stage).toHaveAttribute('aria-valuenow', '0');
}

// A held Enter must not activate the control that receives focus on the next screen.
async function followLink(page: Page, control: Locator, touch: boolean) {
  if (touch) return control.tap();
  await expect(control).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
}

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  const touch = width === 844;
  const size = `${width}x${height}`;
  test.describe(`Wardrobe at ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch });
    test('SPEC-0021 AC-72/73/75 preview, unlock, equip and deploy after reload', async ({ page }) => {
      const activate = (control: Locator) => touch ? control.tap() : control.press('Enter');
      const capture = (screen: string) => page.screenshot({
        path: path.join(shots, `wardrobe-${screen}-${size}.png`), animations: 'disabled',
      });
      const cls = page.locator('.meta-class-page');
      const store = page.locator('.meta-store-page');
      const tile = cls.locator(`.rc-ll__skintile[data-skin="${skin}"]`);
      const row = store.locator(`.rc-row[data-row-id="${skin}"]`);
      const verb = store.locator('.rc-ll__verb');
      const gold = page.locator('.hub-gold');
      await openHub(page, touch);
      const initialGold = await gold.getAttribute('aria-label');
      expect(initialGold).toMatch(/^Gold \d+$/);
      await activate(tab(page, 'class'));
      await preview(page, 'sword:default');
      await expect(tile).toHaveClass(/is-locked/);
      await expectHubNavFits(page);
      await expectLedgerLayout(page, 'Class', touch);
      if (!touch) {
        await tile.focus();
        await preview(page, skin);
        await expect(cls.locator('.rc-ll__worn')).toContainText('Charter Vanguard');
      }
      await followLink(page, tile, touch);
      // Ashen Revenant is the second Store skin. A broken deep link selects the first one.
      await expect(row).toHaveAttribute('aria-selected', 'true');
      await expect(row).toHaveAttribute('data-state', 'ok');
      await expect(row).toBeFocused();
      const stage = await preview(page, skin);
      await expectLedgerLayout(page, 'Store', touch);
      await expect(verb).toBeInViewport();
      if (!touch) await turn(page, stage);
      await expect(row).toHaveAttribute('aria-selected', 'true');
      await expect(row).toHaveAttribute('data-state', 'ok');
      await capture('store');

      // Obtaining a skin changes the row order. It must not silently equip it.
      await activate(verb);
      await expect(row).toHaveAttribute('aria-selected', 'true');
      await expect(row).toHaveAttribute('data-state', 'maxed');
      const notice = store.locator('.rc-ll__toast');
      await expect(notice).toBeInViewport({ ratio: 1 });
      await expect(row).toBeFocused();
      await expect(row).toBeInViewport();
      await expect(verb).toContainText(/Equip in Class/i);
      await expect(gold).toHaveAttribute('aria-label', initialGold!);
      await followLink(page, touch ? verb : row, touch);
      await expect(tile).toBeFocused();
      await expect(tile).toHaveAttribute('aria-pressed', 'false');
      await expect(cls.locator('.rc-ll__worn')).toContainText('Charter Vanguard');
      await preview(page, skin);
      await activate(tile);
      await expect(tile).toHaveAttribute('aria-pressed', 'true');
      await expect(tile.locator('.rc-tile__badge')).toHaveText('✓');
      await expect(cls.locator('.rc-ll__worn')).toContainText('Ashen Revenant');

      await activate(tab(page, 'store'));
      await activate(store.locator('[role="tab"][data-tab="extra"]'));
      await expect(store.locator('.rc-ll__empty')).toBeVisible();
      await expect(notice).toBeHidden();
      await expect(page.locator('.wardrobe-stage:visible')).toHaveCount(0);
      await expect(verb).toBeHidden();
      await expect(store.locator('.rc-ll__prompts [data-key="Esc"]')).toBeInViewport();
      await capture('empty');
      await activate(store.locator('[role="tab"][data-tab="hero"]'));
      await expect(store.locator('.rc-row[aria-selected="true"]')).toBeVisible();

      await page.reload();
      await waitForHub(page);
      await expect(gold).toHaveAttribute('aria-label', initialGold!);
      await activate(tab(page, 'class'));
      await preview(page, skin);
      await expect(tile).toHaveAttribute('aria-pressed', 'true');
      await expect(cls.locator('.rc-ll__worn')).toContainText('Ashen Revenant');
      await capture('equipped');

      await activate(tab(page, 'dive'));
      await expect(page.locator('.wardrobe-stage:visible')).toHaveCount(0);
      await activate(page.locator('#dive-quick-btn'));
      await expect(page.locator('#picker-screen')).not.toHaveClass(/show/, { timeout: 15_000 });
      await expect(page.locator('#deploy-veil')).toBeHidden({ timeout: 10_000 });
      await expect.poll(() => page.evaluate(() => {
        const state = window.__riftide!.getTelemetry();
        return { phase: state.phase, kind: state.hero?.kind, skin: state.heroSkinId };
      }), { timeout: 15_000 }).toEqual({ phase: 'playing', kind: 'player', skin });
      await capture('raid');
    });
  });
}

test('SPEC-0021 AC-72 painted fallback after a model failure', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route(/\/knight(?:_heroic)?\.glb(?:\?.*)?$/, route => route.abort());
  await openHub(page);
  await tab(page, 'class').click();
  const art = page.locator('.wardrobe-stage[data-ready="fallback"]:visible img');
  await expect(art).toBeVisible({ timeout: 15_000 });
  await art.evaluate((img: HTMLImageElement) => img.decode());
  await expect(page.locator('.meta-class-page .rc-ll__skintile.is-locked').first()).toBeInViewport();
  await page.screenshot({ path: path.join(shots, 'wardrobe-fallback-1280x720.png') });
  // A direct link to a later hero must move the selection and scroll its row into view.
  await page.evaluate(() => window.__riftide!.openMetaTab!({ tab: 'store', skinId: 'archer:frostpine' }));
  await preview(page, 'archer:frostpine');
  const selected = page.locator('.meta-store-page .rc-row[aria-selected=true]');
  await expect(selected).toHaveAttribute('data-row-id', 'archer:frostpine');
  await expect(selected).toBeInViewport();
});
