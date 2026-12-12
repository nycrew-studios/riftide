import { expect, type Page } from '@playwright/test';
import { CMD, type PlayerClassId } from '../../src/sim/types';

type Cast = [hero: PlayerClassId, command: number, move: string, timing?: 'mobility' | 'ground' | 'projectiles'];
const casts: Cast[] = [
  ['player', CMD.LIGHT, 'light_1'],
  ['player', CMD.SKILL_Q, 'gap_closer'],
  ['player', CMD.SKILL_E, 'zzz_sw_judgement'],
  ['player', CMD.SKILL_R, 'spinning_attack'],
  ['z_archer', CMD.LIGHT, 'zz_bow_1'],
  ['z_archer', CMD.SKILL_Q, 'zz_bow_pierce', 'projectiles'],
  ['z_archer', CMD.SKILL_E, 'zz_bow_leap', 'mobility'],
  ['z_archer', CMD.SKILL_R, 'zz_bow_barrage', 'projectiles'],
  ['wizard', CMD.LIGHT, 'staff_1'],
  ['wizard', CMD.SKILL_Q, 'wz_meteor', 'ground'],
  ['wizard', CMD.SKILL_E, 'zzz_wz_step', 'mobility'],
  ['wizard', CMD.SKILL_R, 'wz_nova', 'ground'],
];

/** SPEC-0021 AC-7. Each case starts from idle. Compare effect ticks to the live simulation. */
export async function checkClassRelease(page: Page): Promise<void> {
  const results = await page.evaluate((cases) => {
    const api = window.__riftide!;
    const trace = window.__riftideTrace!;
    api.setManualStep(true);
    return cases.map(([hero, command, move, timing]) => {
      api.selectClass(hero);
      const dummy = api.getTelemetry().actors.find(a => a.kind === 'dummy')!;
      const basic = command === 0;
      if (basic) api.teleportHero(dummy.x + 1.8, dummy.z);
      else api.teleportHero(3.2, 14.6);
      const aimYaw = Math.PI / 4;
      api.stepTicks(5, { aimYaw });
      trace.clear();
      if (basic) {
        api.setControlScheme('moba');
        api.mobaRightClick(dummy.x, dummy.z);
        api.stepLiveInputTicks(1);
      } else api.stepTicks(1, { aimYaw, cmdMask: 1 << command });
      const started = api.getTelemetry();
      const actor = started.hero!;
      if (actor.moveName !== move) throw new Error(`${hero} expected ${move}, got ${actor.moveName || 'idle'}`);

      const toActive = actor.basicWindupLeft || (actor.moveActiveStart - actor.moveFrame);
      if (basic) api.stepLiveInputTicks(toActive);
      else if (toActive > 1) api.stepTicks(toActive - 1, { aimYaw });
      if (!basic && toActive > 0) api.stepTicks(1, { aimYaw });
      const active = api.getTelemetry();
      api.stepTicks(actor.moveDuration - actor.moveActiveStart + 1, { aimYaw });
      // Charged shots can hold the windup. Hitstop can also extend a swing.
      const tail = api.getTelemetry().hero!;
      if (tail.moveName === move) api.stepTicks(tail.moveDuration - tail.moveFrame + 1, { aimYaw });

      const events = () => trace.events().filter(e => e.actor === actor.id);
      const hazards = events().filter(e => e.type === 'HAZARD');
      if (timing === 'ground' && hazards.length) {
        // Barrage can burst after the cast ends. The event value carries the fuse in ticks.
        const end = Math.max(...hazards.map(e => e.tick + e.value));
        const remaining = end - api.getTelemetry().tick;
        if (remaining > 0) api.stepTicks(remaining, { aimYaw });
      }
      const bursts = events().filter(e => e.type === 'HAZARD_BURST').map(e => e.tick);
      const shots = events().filter(e => e.type === 'PROJECTILE').map(e => e.tick);
      const releases = trace.entries()
        .filter(e => e.actor === actor.id && e.kind === 'vfx' && e.id === `class_skill:${move}`)
        .map(e => e.tick);
      let expected = [active.tick];
      if (timing === 'mobility') expected = [started.tick];
      if (timing === 'ground') expected = bursts;
      if (timing === 'projectiles') expected = shots;
      return {
        move, timing, releases, expected, hazards: hazards.length,
        firstActive: actor.moveActiveStart, sampled: active.hero!.moveFrame,
        finished: api.getTelemetry().hero!.moveName !== move,
      };
    });
  }, casts);

  for (const result of results) {
    expect(result.finished, result.move).toBe(true);
    if (result.timing === 'projectiles') {
      if (result.move === 'zz_bow_pierce') expect(result.sampled, 'Ranger Q still holds the charge').toBeLessThan(result.firstActive);
      expect(result.expected, result.move).toHaveLength(result.move === 'zz_bow_barrage' ? 4 : 5);
    } else {
      expect(result.sampled, result.move).toBe(result.firstActive);
    }
    if (result.timing === 'ground') {
      expect(result.hazards, result.move).toBeGreaterThan(0);
      expect(result.expected, result.move).toHaveLength(result.hazards);
    }
    // Exact equality also catches an early windup cue or a second release during recovery.
    expect(result.releases, result.move).toEqual(result.expected);
  }
}
