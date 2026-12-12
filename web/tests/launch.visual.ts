import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const ready = (page: Page) => page.waitForFunction(() => window.__riftide?.ready);
const committed = '.map-dropdown-select';

for (const { width, height, url, id, title } of [
  { width: 1920, height: 1080, url: '/', id: 'citadel_grounds', title: 'CITADEL GROUNDS' },
  { width: 1280, height: 720, url: '/?map=obsidian_citadel_solos', id: 'obsidian_citadel', title: 'OBSIDIAN CITADEL' },
  { width: 844, height: 390, url: '/?map=citadel2_trios&touch=1', id: 'citadel_grounds_2', title: 'THE DROWNED PARISH' },
]) {
  test(`Launch shows the destination while loading ${id} at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const manifest = `**/maps/${id}.visual.json`;
    await page.route(manifest, async route => { await hold; await route.continue(); });
    const started = page.waitForRequest(manifest);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await started;
      const launch = page.locator('#launch');
      const art = launch.locator('.launch-map-art');
      await expect(launch.locator('.launch-map-name')).toHaveText(title);
      await expect(art).toHaveAttribute('src', `./ui/maps/${id}.webp`);
      await expect(art).toHaveCSS('object-fit', 'cover');
      expect(await art.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      expect(await art.boundingBox()).toEqual({ x: 0, y: 0, width, height });
      await expect(launch.locator('[role=status]')).toBeInViewport({ ratio: 1 });
      await expect(launch.locator('h1')).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: fileURLToPath(new URL(`../qa-screenshots/launch-${id}-${width}x${height}.png`, import.meta.url)),
        animations: 'disabled',
      });
    } finally {
      release();
    }
    await ready(page);
    await expect(page.locator(committed)).toHaveValue(id);
    await expect(page.locator('#launch')).toHaveCount(0);
  });
}

test('Failed startup keeps the URL and retries from the keyboard', async ({ page }) => {
  await page.route('**/ui/maps/sunken_vault.webp', route => route.abort(), { times: 1 });
  await page.route('**/poses-bundle.json', route => route.fulfill({ status: 503, body: '<b>Untrusted response</b>' }), { times: 1 });
  await page.goto('/?map=sunken_vault&touch=1');
  await expect(page.locator('#launch [role=status]')).toContainText('could not start');
  await expect(page.locator('#launch .launch-map-name')).toHaveText('THE SUNKEN VAULT');
  await expect(page.locator('#launch .launch-map-art')).toHaveCount(0);
  await expect(page.locator('#launch')).toHaveCSS('background-image', /bg\/title\.webp/);
  await expect(page.getByText('Untrusted response')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toBeFocused();
  await Promise.all([page.waitForEvent('domcontentloaded'), page.keyboard.press('Enter')]);
  await ready(page);
  await expect(page).toHaveURL(/\?map=sunken_vault&touch=1$/);
  await expect(page.locator(committed)).toHaveValue('sunken_vault');
  await expect(page.locator('#launch')).toHaveCount(0);
});
