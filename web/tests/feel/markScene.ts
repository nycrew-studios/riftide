import { expect, type Page } from '@playwright/test';
import { CMD } from '../../src/sim/types';

/** SPEC-0022 AC-14. Stop on the first tick that the rival Ranger marks the local hero. */
export async function markHero(page: Page): Promise<number> {
  await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
  });
  await expect(page.locator('#marked-status')).toBeHidden();
  return page.evaluate(light => {
    const api = window.__riftide!;
    const abi = api.scenario!()!;
    const { x, z, hp } = api.getTelemetry().hero!;
    const ranger = abi.spawnPlayer('z_archer', 2, x, z - 3, 180, true);
    api.stepTicks(1);
    for (let i = 0; i < 60; i++) {
      abi.queueInput(ranger, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i === 0 ? 1 << light : 0 });
      api.stepTicks(1);
      const state = api.getTelemetry();
      if (state.raidStatus?.marks?.marked && state.hero!.hp < hp) return ranger;
    }
    throw new Error('The Ranger shot did not damage and mark the local hero within 60 ticks');
  }, CMD.LIGHT);
}
