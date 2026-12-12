import { expect, test } from '@playwright/test';

test('Starfall lands at the original key press, not the next pointer sample', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=sunken_vault&models=base');
  await page.waitForFunction(() => window.__riftide?.ready);
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('wizard');
    api.setManualStep(true);
    api.setControlScheme('moba');
    api.teleportHero(3, 14);
    api.stepLiveInputTicks(3);
  });
  await page.mouse.move(763, 323);
  await page.keyboard.press('KeyQ');
  await page.mouse.move(512, 415);
  const cast = await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepLiveInputTicks(21);
    return api.getTelemetry().groundCastScreenPos;
  });
  expect(cast).not.toBeNull();
  expect(Math.hypot(cast!.x - 763, cast!.y - 323)).toBeLessThan(5);
  await page.screenshot({ path: 'qa-screenshots/combat-starfall.png' });
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.stepLiveInputTicks(21);
    for (let n = 0; n < 5; n++) api.renderNow();
  });
  await page.screenshot({ path: 'qa-screenshots/combat-starfall-impact.png' });

  for (const kind of ['player', 'z_archer', 'wizard'] as const) {
    const result = await page.evaluate((heroClass) => {
      const api = window.__riftide!;
      api.selectClass(heroClass);
      api.setManualStep(true);
      const enemy = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      api.teleportHero(enemy.x + (heroClass === 'player' ? 1.8 : 4.2), enemy.z + 0.5);
      api.stepLiveInputTicks(2);
      api.mobaRightClick(enemy.x, enemy.z);
      for (let i = 0; i < 9; i++) api.stepLiveInputTicks(1);
      return api.getTelemetry().hero!;
    }, kind);
    expect(result.moveFrame).toBeGreaterThan(0);
    expect(result.moveFrame).toBeLessThan(result.moveActiveStart);
    await page.screenshot({ path: `qa-screenshots/combat-${kind}-windup.png` });
    await page.keyboard.press('KeyS');
    expect(await page.evaluate(() => {
      const api = window.__riftide!;
      api.stepLiveInputTicks(3);
      return api.getTelemetry().hero!.moveId;
    })).toBe(-1);
  }
});

test('a basic can release into Q then a buffered R with no neutral frame', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=sunken_vault&models=base');
  await page.waitForFunction(() => window.__riftide?.ready);
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    document.getElementById('raid-brief-dismiss')?.click();
  });
  await page.mouse.move(640, 360);
  for (let i = 0; i < 7; ++i) await page.mouse.wheel(0, -120);
  for (const [kind, q, r, lock] of [
    ['player', 'gap_closer', 'spinning_attack', 18],
    ['z_archer', 'zz_bow_pierce', 'zz_bow_barrage', 36],
    ['wizard', 'wz_meteor', 'wz_nova', 18],
  ] as const) {
    const windup = await page.evaluate(heroClass => {
      const api = window.__riftide!;
      api.selectClass(heroClass);
      api.setManualStep(true);
      api.setControlScheme('moba');
      const enemy = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      api.teleportHero(enemy.x + (heroClass === 'player' ? 1.8 : 4.2), enemy.z + 0.5);
      api.stepLiveInputTicks(2);
      api.mobaRightClick(enemy.x, enemy.z);
      api.stepLiveInputTicks(1);
      const initial = api.getTelemetry().hero!.basicWindupLeft!;
      for (let n = 0; n < initial - 3; n++) api.stepLiveInputTicks(1);
      return api.getTelemetry().hero!.basicWindupLeft;
    }, kind);
    expect(windup).toBe(3);
    await page.mouse.move(535, 338);
    await page.keyboard.press('KeyQ');
    await page.mouse.move(741, 420);
    await page.keyboard.press('KeyR');
    const contact = await page.evaluate(() => {
      const api = window.__riftide!;
      for (let n = 0; n < 3; n++) api.stepLiveInputTicks(1);
      return api.getTelemetry().hero!;
    });
    expect(contact.moveFrame).toBe(contact.moveActiveStart);
    expect(contact.basicWindupLeft).toBe(0);
    await page.screenshot({ path: `qa-screenshots/combat-${kind}-release.png` });
    const handoff = await page.evaluate(ticks => {
      const api = window.__riftide!;
      api.stepLiveInputTicks(1);
      const start = api.getTelemetry().hero!;
      api.stepLiveInputTicks(ticks - 1);
      const last = api.getTelemetry().hero!;
      api.stepLiveInputTicks(1);
      return [start, last, api.getTelemetry().hero!];
    }, lock);
    expect(handoff.map(a => a.moveName)).toEqual([q, q, r]);
    expect(handoff[0].faceX).toBeLessThan(0);
    expect(handoff[2].moveFrame).toBe(1);
  }
});
