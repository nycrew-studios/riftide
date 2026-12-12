import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const views = [
  { width: 1920, height: 1080, id: 'sunken_bazaar' },
  { width: 1280, height: 720, id: 'frostfall_crossing' },
  { width: 844, height: 390, id: 'ironworks' },
];

for (const { width, height, id } of views) {
  test(`Map art follows the selected destination at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(width === 844 ? '/?touch=1' : '/');
    await page.waitForFunction(() => window.__riftide?.ready);
    await page.click('.hub-step[data-dive-step="map"]');
    const cards = page.locator('.dive-map-card');
    await expect(cards).toHaveCount(12); // Eight original maps, Frostveil, and three Frontier maps.
    await expect(cards.locator('img[src$="/maps/frostveil.webp"]')).toHaveCount(1);
    await expect.poll(() => cards.evaluateAll(nodes => nodes.every(card => {
      const img = card.querySelector('img');
      return img?.complete && img.naturalWidth >= 960 && img.naturalHeight >= 540 &&
        Math.abs(img.naturalWidth / img.naturalHeight - 16 / 9) < 0.01 &&
        img.src.endsWith('/ui/maps/' + card.getAttribute('data-map-id') + '.webp');
    }))).toBe(true);

    const selected = page.locator(`.dive-map-card[data-map-id="${id}"]`);
    await selected.click();
    await expect(page.locator('.map-dropdown-select')).toHaveValue(id, { timeout: 15000 });
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    const preview = page.locator('.hub-side .rc-ledger__stamp img');
    const src = './ui/maps/' + id + '.webp';
    await expect(preview).toHaveAttribute('src', src);
    await expect(preview).toBeInViewport({ ratio: 0.98 });
    const scene = await preview.boundingBox();
    const thumb = await selected.locator('img').boundingBox();
    expect(scene!.width).toBeGreaterThan(thumb!.width * 1.35);
    expect(scene!.height).toBeGreaterThan(thumb!.height);
    await expect(page.locator('#dive-quick-btn')).toBeInViewport({ ratio: 1 });
    if (width === 844) {
      await expect(page.locator('.hub-bots')).toBeInViewport({ ratio: 1 });
      expect(await page.locator('.hub-bots').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.screenshot({
      path: fileURLToPath(new URL(`../qa-screenshots/map-art-${width}x${height}.png`, import.meta.url)),
      animations: 'disabled',
    });
    await page.click('.hub-step[data-dive-step="dive"]');
    await expect(page.locator('.hub-map-recap img')).toHaveAttribute('src', src);
    await page.click('.rc-row[data-dive-step="map"]');
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    await expect(preview).toHaveAttribute('src', src);
    await expect(page.locator('.hub-side')).not.toContainText('docs/maps/');
    await page.evaluate(() => window.__riftide!.selectClass('player',
      { allyCount: 0, rivalCount: 0, difficulty: 'normal' }, { deploy: true }));
    const sceneView = page.locator('#deploy-veil .hud-veil__view');
    await expect(sceneView).toHaveAttribute('src', src);
    await expect(sceneView).toBeInViewport({ ratio: 0.98 });
    await expect(page.locator('#deploy-orders .hud-orders__col')).toHaveCount(5);
    await expect(page.locator('.hud-veil__drop')).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: fileURLToPath(new URL(`../qa-screenshots/map-veil-${width}x${height}.png`, import.meta.url)),
      animations: 'disabled',
    });
  });
}
