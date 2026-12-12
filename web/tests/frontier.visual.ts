import { expect, test } from '@playwright/test';

// SPEC-0020 AC-3. Enter through the same card and Dive button that players use.
for (const [map, room, width, height] of [
  ['sunken_bazaar', 'Caravan Gate 12', 1920, 1080],
  ['frostfall_crossing', 'Rimewatch 12', 1280, 720],
  ['ironworks', 'Shift Gate 12', 844, 390],
] as const) {
  test(`Frontier destination: ${map}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.setViewportSize({ width, height });
    await page.goto(width === 844 ? '/?touch=1' : '/');
    await page.waitForFunction(() => Boolean(window.__riftide?.ready));
    await page.locator('[data-dive-step="map"]').click();
    const card = page.locator(`.dive-map-card[data-map-id="${map}"]`);
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('img')).toHaveJSProperty('complete', true);
    expect(await card.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.map-dropdown-select')).toHaveValue(map);
    await page.locator('#dive-quick-btn').click();
    const drop = page.locator('#deploy-drop-btn');
    if (await drop.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) await drop.click();
    await expect(page.locator('#deploy-veil')).toBeHidden();
    const state = await page.evaluate(() => {
      const api = window.__riftide!;
      api.setManualStep(true);
      api.stepTicks(6);
      api.renderNow();
      return api.getTelemetry();
    });
    expect(state.phase).toBe('playing');
    expect(state.roomName).toBe(room);
    expect(state.hero).not.toBeNull();
    await page.screenshot({ path: `qa-screenshots/frontier-${map}-${width}x${height}.png` });
    await page.evaluate(() => window.__riftide!.setCameraOverview(true));
    await page.screenshot({ path: `qa-screenshots/frontier-${map}-overview.png` });
    expect(errors).toEqual([]);
  });
}
