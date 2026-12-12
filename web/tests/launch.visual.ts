import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const ready = (page: Page) => page.waitForFunction(() => window.__riftide?.ready);
const phase = (page: Page) => page.evaluate(() => window.__riftide!.getTelemetry().phase);
const notice = '.meta-notice-bar';
const committed = '.map-dropdown-select';
const saved = 'riftide_meta_save_v1';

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

test('SPEC-0021 AC-49: failed startup keeps the URL and retries from the keyboard', async ({ page }) => {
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

test('SPEC-0021 AC-50: late map response cannot change a deployed raid', async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const slow = '**/maps/sunken_vault.visual.json';
  await page.route(slow, async route => { await wait; await route.continue(); });
  await page.goto('/');
  await ready(page);
  await page.click('.hub-step[data-dive-step="map"]');
  const started = page.waitForRequest(slow);
  await page.click('.dive-map-card[data-map="sunken_vault"]');
  await started;
  await page.click('#dive-quick-btn');
  await expect(page.locator(notice)).toContainText('Loading');
  expect(await phase(page)).toBe('pick');
  await page.click('.dive-map-card[data-map="rupture_camp"]');
  await expect.poll(() => phase(page), { timeout: 15000 }).toBe('playing');
  await expect(page.locator(committed)).toHaveValue('rupture_camp');
  const late = page.waitForResponse(slow);
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await phase(page)).toBe('playing');
  await expect(page.locator(committed)).toHaveValue('rupture_camp');
});

test('SPEC-0021 AC-50: failed Quick Dive keeps the previous scene until a normal Dive retries', async ({ page }) => {
  await page.route('**/maps/sunken_vault.arena.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/');
  await ready(page);
  await page.evaluate(() => window.__riftide!.quickDive('player', 'sunken_vault'));
  await expect(page.locator(notice)).toContainText('retry');
  expect(await phase(page)).toBe('pick');
  await expect(page.locator(committed)).toHaveValue('citadel_grounds');
  await page.click('#dive-quick-btn');
  await expect.poll(() => phase(page), { timeout: 15000 }).toBe('playing');
  await expect(page.locator(committed)).toHaveValue('sunken_vault');
});

test('SPEC-0021 AC-52: blocked storage still reaches the touch hub', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Access denied', 'SecurityError'); } });
  });
  await page.goto('/?touch=1');
  await ready(page);
  await expect(page.locator(notice)).toContainText('only this session');
  await expect(page.locator('#dive-quick-btn')).toBeInViewport({ ratio: 1 });
  await page.click('.hub-step[data-dive-step="map"]');
  const warning = await page.locator(notice).boundingBox();
  const steps = await page.locator('.hub-steps').boundingBox();
  expect(warning!.x).toBeGreaterThan(steps!.x + steps!.width);
  await expect(page.locator('.hub-side .rc-ledger__title')).toBeInViewport({ ratio: 1 });
});

test('SPEC-0021 AC-52: corrupt saves survive a full launch and map change', async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, '{"save":'), saved);
  await page.goto('/');
  await ready(page);
  await expect(page.locator(notice)).toContainText('Cannot read your save');
  await page.evaluate(() => window.__riftide!.setMap('sunken_vault'));
  expect(await page.evaluate(key => localStorage.getItem(key), saved)).toBe('{"save":');
});
