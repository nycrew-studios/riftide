import { expect, type Page } from '@playwright/test';
import { CMD } from '../../src/sim/types';
import { ofKind, readTrace } from './trace';

/** SPEC-0022 AC-11. Stop at the cast start, before the live hazard can supply a ring. */
export async function startNova(page: Page, x: number, z: number, caster: 'self' | 'ally' | 'rival') {
  const cast = await page.evaluate(({ x, z, caster, nova }) => {
    const api = window.__riftide!;
    const trace = window.__riftideTrace!;
    const self = caster === 'self';
    api.selectClass(self ? 'wizard' : 'player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.teleportHero(self ? x : x + 3, z);
    const aimYaw = self ? 0 : Math.PI / 2;
    api.stepTicks(1, { aimYaw });
    const hero = api.getTelemetry().hero!;
    const scene = api.scenario!()!;
    const owner = self ? hero.id : scene.spawnPlayer('wizard', caster === 'ally' ? hero.team : 2, x, z, 0, true);
    if (owner < 0) throw new Error('Could not spawn the Mage');
    api.stepTicks(1, { aimYaw });
    trace.clear();
    if (!self && !scene.queueInput(owner, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 1 << nova })) {
      throw new Error('Could not queue Nova');
    }
    api.stepTicks(1, { aimYaw, cmdMask: self ? 1 << nova : 0 });
    const state = api.getTelemetry();
    const mage = state.actors.find(a => a.id === owner)!;
    return { owner, tick: state.tick, move: mage.moveName, x: mage.x, z: mage.z, events: trace.events() };
  }, { x, z, caster, nova: CMD.SKILL_R });
  expect(cast.move).toBe('wz_nova');
  expect(cast.events).toContainEqual(expect.objectContaining({ type: 'MOVE_START', actor: cast.owner, tick: cast.tick }));
  expect(cast.events.some(e => e.actor === cast.owner && e.type === 'HAZARD')).toBe(false);
  const warnings = ofKind(await readTrace(page), 'vfx', 'nova_boundary');
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatchObject({ tick: cast.tick, data: { owner: cast.owner, phase: 'cast' } });
  expect(warnings[0].data?.x).toBeCloseTo(cast.x);
  expect(warnings[0].data?.z).toBeCloseTo(cast.z);
  expect(warnings[0].data?.radius).toBeCloseTo(4.5);
  return cast;
}
