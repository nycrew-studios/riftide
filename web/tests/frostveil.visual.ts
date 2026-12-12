import { expect, test } from '@playwright/test';

for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`Frostveil: open ice, elves and Keeper HUD at ${width}×${height}`, async ({ page }) => {
    test.setTimeout(100_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.setViewportSize({ width, height });
    await page.goto(`/?map=frostveil${width === 844 ? '&touch=1' : ''}`);
    await page.waitForFunction(() => window.__riftide?.ready);
    await page.evaluate(() => {
      const api = window.__riftide!;
      api.selectClass('player');
      api.setManualStep(true);
      api.stepTicks(6);
    });
    await expect(page.locator('.map-dropdown-select')).toHaveValue('frostveil');
    // The first-raid brief replaces the old centre banner. The selector is only shown on pause.
    await expect(page.locator('.map-dropdown')).toBeHidden();
    await expect(page.locator('.raid-banner.show')).toHaveCount(0);
    await expect(page.locator('#raid-hud')).toBeVisible();
    await page.screenshot({ path: `qa-screenshots/frostveil-${width}-landing.png` });
    for (const [label, x, z] of [
      ['forest', 3, 99], ['fangs', 39, 91], ['grotto', 71, 1], ['delve', -74, -42],
      ['mirror', -1, 6], ['court', 1, -25],
    ] as const) {
      const tel = await page.evaluate(({ x, z }) => {
        const api = window.__riftide!;
        api.teleportHero(x, z);
        api.stepTicks(4, { aimYaw: Math.PI });
        // Let the previous location's actor visibility fade finish after teleporting.
        for (let i = 0; i < 6; i++) api.renderNow();
        return api.getTelemetry();
      }, { x, z });
      expect(tel.phase).toBe('playing');
      expect(tel.actors.filter(a => a.team === 0)).toHaveLength(82);
      expect(tel.seams).toHaveLength(3);
      expect(tel.drawCalls, label).toBeLessThanOrEqual(50);
      expect(tel.triangles, label).toBeLessThan(400_000);
      if (label === 'court') {
        const boss = page.locator('.boss-bar');
        await expect(boss).toContainText('FROSTVEIL KEEPER');
        await expect(boss).toBeVisible();
        const bar = (await boss.boundingBox())!;
        expect(bar.y).toBeGreaterThanOrEqual(0);
        expect(bar.y + bar.height).toBeLessThan(height / 2);
        await expect(page.locator('.map-dropdown')).toBeHidden();
        await page.screenshot({ path: `qa-screenshots/frostveil-${width}-keeper.png` });
      } else {
        await expect(page.locator('.boss-bar')).toBeHidden();
      }
      if (width === 1920 || label === 'grotto') {
        await page.screenshot({
          path: `qa-screenshots/frostveil-${width === 1920 ? '' : `${width}-`}${label}.png`,
          style: '#ui-root, #float-layer, .map-dropdown { visibility: hidden !important }',
        });
      }
    }
    expect(errors).toEqual([]);
  });
}
