// Feel harness, sim side: today's healing consumables, pinned through the WASM bridge. SPEC-0002
// (docs/specs/0002-heal-over-time-consumables.md) changes the utility potion from instant to heal-over-time: its
// ACs replace the "instant" case below and add theirs as one-liners over Scenario.
import { describe, expect, it } from 'vitest';
import { Scenario } from './scenario';

const DROP_FULL_HEALTH = 5; // combat/events.h DropDetail
const CMD_TONIC = 22;

describe('feel harness · healing (current rules)', () => {
  it('drink_tonic heals 300 on its frame 30 (move_start + 29 ticks)', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    s.setHp(a, 500);
    s.drinkTonic(a);
    const start = s.waitFor('move_start', { actor: a }, 2);
    expect(s.sim.getMoveName(start.move)).toBe('drink_tonic');
    const heal = s.waitFor('heal', { actor: a }, 60);
    expect(heal.tick - start.tick).toBe(29);
    expect(heal).toMatchObject({ move: start.move, value: 300 });
    expect(s.actor(a).hp).toBe(800);
  });

  it('drink_tonic at full health is refused: command_dropped full_health, no move, no heal', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    expect(s.actor(a).hp).toBe(s.actor(a).maxHp);
    s.drinkTonic(a);
    const ticks = s.step(60);
    expect(ticks.find((e) => e.type === 'command_dropped' && e.actor === a)).toMatchObject({
      value: CMD_TONIC,
      detail: DROP_FULL_HEALTH,
    });
    expect(ticks.some((e) => e.actor === a && (e.type === 'move_start' || e.type === 'heal'))).toBe(false);
  });

  it('utility-slot healing potion heals 300 instantly, on the tick the action lands (pre-SPEC-0002)', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    s.setHp(a, 500);
    s.useUtility(a, 0);
    const [first] = s.step(1).filter((e) => e.actor === a && e.type === 'heal');
    expect(first).toMatchObject({ value: 300 });
    expect(s.actor(a).hp).toBe(800);
  });
});
