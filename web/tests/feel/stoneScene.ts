import type { Page } from '@playwright/test';

/** SPEC-0003 AC-13/15. The victim watches a real revive from the ground. */
export async function stoneScene(page: Page, stranger = false) {
  return page.evaluate((stranger) => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
    const abi = api.scenario!()!;
    const hero = api.getTelemetry().hero!;
    const rival = abi.spawnPlayer('player', 2, hero.x, hero.z - 1.5, 180, true);
    const helper = abi.spawnPlayer('player', stranger ? 2 : 1, hero.x + 8, hero.z, 0, false, 'bag');
    if (stranger) abi.spawnPlayer('player', 1, hero.x - 8, hero.z);
    api.stepTicks(1);
    abi.setHp(hero.id, 1);
    for (let i = 0; i < 180 && !abi.down(hero.id).down; i++) {
      abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i % 20 === 0 ? 1 : 0 });
      api.stepTicks(1);
    }
    if (!abi.down(hero.id).down) throw new Error('Expected a downed hero');
    api.stepTicks(60);
    const v = api.getTelemetry().hero!;
    abi.place(rival, v.x - 20, v.z);
    abi.place(helper, v.x + 1.5, v.z);
    window.__riftideTrace!.clear();
    abi.act(helper, 5, { index: hero.id }); // RAID_OP.REVIVE
    for (let i = 0; i < (stranger ? 150 : 90); i++) api.stepTicks(1);
    return window.__riftideTrace!.entries().filter(e => e.cause?.type === 'REVIVE');
  }, stranger);
}
