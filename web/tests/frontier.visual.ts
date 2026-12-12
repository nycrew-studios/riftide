import { expect, test } from '@playwright/test';

test('SPEC-0021 AC-58: direct and switched raids share light, stone and sight settings', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text()); });
  page.on('response', res => { if (res.status() >= 400) failures.push(res.url()); });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=rupture_valley&trace=1');
  await page.waitForFunction(() => window.__riftide?.ready);
  const measure = () => page.evaluate(() => {
    const r = window.__riftide!;
    r.renderNow();
    return r.getTelemetry().lighting;
  });
  const direct = await measure();
  expect(direct).toMatchObject({ sky: 'c8e7ff', sun: 2.2, sight: 16.5 });
  await page.evaluate(() => window.__riftide!.setMap('obsidian_citadel'));
  const iron = await measure();
  expect(iron).toMatchObject({ sky: 'b1c4ed', sun: 1.83, sight: 16.5 });
  expect(iron?.torch).toBe(direct?.torch);
  await page.evaluate(() => window.__riftide!.setMap('rupture_reaches'));
  expect(await measure()).toEqual(direct);
  await page.evaluate(() => window.__riftide!.setMap('rupture_valley'));
  expect(await measure()).toEqual(direct);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => /torch_ink_(iron|meadow)\.png/.test(r.name))
    .map(r => r.name.split('/').pop()))).toEqual(expect.arrayContaining(['torch_ink_meadow.png', 'torch_ink_iron.png']));
  expect(failures).toEqual([]);
});

// SPEC-0020 AC-3. Enter through the same card and Dive button that players use.
for (const [map, room, width, height, stops] of [
  [
    'sunken_bazaar',
    'Caravan Gate 12',
    1920,
    1080,
    [
      ['Saffron Court', 68, -62],
      ['Well of Coins', 0, 3],
      ['Salt Market', -65, -62],
    ],
  ],
  [
    'frostfall_crossing',
    'Rimewatch 12',
    1280,
    720,
    [
      ['South Watchtower', 0, 26],
      ['Crown of Winter', 0, 1],
      ['North Crown Bastion', 0, -70],
    ],
  ],
  [
    'ironworks',
    'Shift Gate 12',
    844,
    390,
    [
      ['The Crucible', -8, -11],
      ['The Crucible', 9, 3],
      ['Foreman Office', 0, -50],
    ],
  ],
] as const) {
  test(`Frontier destination: ${map}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /WebGL|shader|GLSL/i.test(msg.text())) errors.push(msg.text());
    });
    await page.setViewportSize({ width, height });
    await page.goto(width === 844 ? '/?touch=1' : '/');
    await page.waitForFunction(() => Boolean(window.__riftide?.ready));
    await page.locator('[data-dive-step="map"]').click();
    const card = page.locator(`.dive-map-card[data-map-id="${map}"]`);
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('img')).toHaveJSProperty('complete', true);
    expect(await card.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.map-dropdown-select')).toHaveValue(map);
    await page.locator('#dive-quick-btn').click();
    const drop = page.locator('#deploy-drop-btn');
    if (
      await drop.waitFor({ state: 'visible', timeout: 1500 }).then(
        () => true,
        () => false
      )
    )
      await drop.click();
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
    // SPEC-0020 AC-6. Sample the main landmark, approach and an alternate view in the live raid.
    for (const [i, [name, x, z]] of stops.entries()) {
      const stop = await page.evaluate(
        ([px, pz]) => {
          const api = window.__riftide!;
          api.teleportHero(px, pz);
          api.stepTicks(4);
          api.renderNow();
          api.renderNow();
          return api.getTelemetry();
        },
        [x, z] as const
      );
      expect(stop.roomName).toBe(name);
      expect(stop.drawCalls, name).toBeLessThanOrEqual(60);
      expect(stop.triangles, name).toBeLessThan(400_000);
      await page.screenshot({ path: `qa-screenshots/frontier-${map}-landmark-${i}.png` });
    }
    await page.evaluate(() => window.__riftide!.setCameraOverview(true));
    await page.screenshot({ path: `qa-screenshots/frontier-${map}-overview.png` });
    expect(errors).toEqual([]);
  });
}
