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
