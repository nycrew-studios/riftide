import { expect, type Page } from '@playwright/test';
import { ofKind, readTrace } from './trace';

export async function knockDownHero(page: Page, { holdBeforeDown = false, solo = false } = {}) {
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
  });
  if (holdBeforeDown) await page.keyboard.down('f');
  return page.evaluate(solo => {
    const api = window.__riftide!;
    const abi = api.scenario!()!;
    const hero = api.getTelemetry().hero!;
    const rival = abi.spawnPlayer('player', 2, hero.x, hero.z - 1.5, 180, true);
    if (!solo) abi.spawnPlayer('player', 1, hero.x + 8, hero.z, 0, true);
    api.stepTicks(1);
    abi.setHp(hero.id, 1);
    for (let i = 0; i < 180 && !abi.down(hero.id).down; i++) {
      abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i % 20 === 0 ? 1 : 0 });
      api.stepTicks(1);
    }
    api.stepTicks(60);
    if (!abi.down(hero.id).down) throw new Error('Expected a downed hero');
    return rival;
  }, solo);
}

/** SPEC-0027 AC-4. Keep the Help delay unused so it cannot mask a spectator request. */
export async function checkHelpRestrictions(page: Page) {
  const rival = await knockDownHero(page, { solo: true });
  const help = page.locator('#squad-help-btn');
  const checkBlocked = async () => {
    await page.keyboard.press('g');
    await page.evaluate(() => window.__riftide!.stepTicks(4));
    expect(ofKind(await readTrace(page), 'banner', 'HELP · POSITION MARKED')).toHaveLength(0);
    await expect(page.locator('[data-squad-ping="help"]')).toHaveCount(0);
  };
  await expect(help).toBeVisible();
  await expect(help).toBeDisabled();
  await checkBlocked();

  // Add a living ally to the same raid. The downed player can now ask for help or give up.
  const duration = await page.evaluate(rival => {
    const api = window.__riftide!;
    const abi = api.scenario!()!;
    const { hero, raidStatus } = api.getTelemetry();
    abi.place(rival, hero!.x + 20, hero!.z);
    abi.spawnPlayer('player', 1, hero!.x + 8, hero!.z, 0, true);
    api.stepTicks(1);
    return raidStatus!.giveUpHoldTicks;
  }, rival);
  await expect(help).toBeEnabled();
  await page.keyboard.down('f');
  await page.evaluate(n => window.__riftide!.stepLiveInputTicks(n), duration);
  await page.keyboard.up('f');
  await expect(page.locator('#spectator-panel')).toBeVisible();
  await expect(help).toBeHidden();
  await checkBlocked();
}
