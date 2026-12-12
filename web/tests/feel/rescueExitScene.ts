import { expect, test } from '@playwright/test';
import { RAID_OP } from '../../src/sim/types';
import { ofKind, readTrace, saveTrace, waitForRiftide } from './trace';

test('SPEC-0026 AC-1: a downed player hears both rescue and exit progress', async ({ page }, info) => {
  await page.goto('/?map=sunken_vault&trace=1&allies=0&rivals=0');
  await waitForRiftide(page);
  await page.evaluate(async ({ TEAR, REVIVE }) => {
    const api = window.__riftide!;
    api.selectClass('player');
    api.setManualStep(true);
    api.stepTicks(1);
    const abi = api.scenario!()!;
    const { actors, hero, seams } = api.getTelemetry();
    const player = hero!.id;
    const seam = seams[0];
    for (const a of actors) if (a.id !== player) abi.place(a.id, seams[1].x, seams[1].z);
    api.teleportHero(seam.x, seam.z);
    const tear = () => api.raidAction!(TEAR, -1, 0, -1, seam.index);
    tear();
    api.stepTicks(1);
    api.stepTicks(api.getTelemetry().seams[0].chargeTicksLeft!);
    const ally = abi.spawnPlayer('player', 1, seam.x + 4, seam.z, 0, true);
    const rival = abi.spawnPlayer('player', 2, seam.x, seam.z - 1.5, 180, true);
    abi.setHp(player, 1);
    for (let i = 0; i < 180 && !abi.down(player).down; i++) {
      abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI, cmdMask: i % 20 ? 0 : 1 });
      api.stepTicks(1);
    }
    if (!abi.down(player).down) throw new Error('Expected a downed player at the portal');
    abi.place(rival, seams[1].x, seams[1].z);
    api.stepTicks(60);
    abi.place(player, seam.x, seam.z);
    abi.place(ally, seam.x + 1.5, seam.z);
    window.__riftideTrace!.clear();
    tear();
    api.stepTicks(10);
    abi.act(ally, REVIVE, { index: player });
    api.stepTicks(30);
    // Allow the audio clock to advance between consecutive breaths.
    await new Promise(resolve => setTimeout(resolve, 500));
    api.stepTicks(35);
    // The patient moves. The rescuer stays still and within reach.
    api.stepTicks(1, { moveX: 1 });
  }, { TEAR: RAID_OP.TEAR, REVIVE: RAID_OP.REVIVE });
  const trace = await readTrace(page);
  await saveTrace(info, 'client-rescue-exit', trace);
  const cues = ofKind(trace, 'sound').filter(e => /^(exit_|rescue_)/.test(e.id));
  expect(cues.map(e => e.id)).toEqual(['exit_latch', 'rescue_start', 'rescue_breath', 'exit_tick', 'rescue_breath', 'exit_cut']);
  for (const cue of cues) expect(cue.data?.played, cue.id).toBe(true);
});
