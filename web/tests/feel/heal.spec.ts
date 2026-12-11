// Feel harness, sim side: the healing consumables through the WASM bridge, as SPEC-0002
// (docs/specs/0002-heal-over-time-consumables.md) has them: one heal path (the belt key and a utility-slot potion both
// start drink_tonic), a commit on frame 30 that gives nothing at once, then the dose linearly over heal_ticks. The
// sim's own ACs live in combat_core/tests/regen_test.cpp; these pin what the client sees through the bridge.
import { describe, expect, it } from 'vitest';
import { Scenario, TICKS_PER_SECOND } from './scenario';

const DROP_FULL_HEALTH = 5; // combat/events.h DropDetail
const REGEN_DONE = 0; // combat/events.h RegenEnd
const REGEN_REPLACED = 2;
const CMD_TONIC = 22;
const DOSE = 300; // balance.json drink_tonic heal.amount, items.json healing_potion stats.heal
const DOSE_TICKS = 300; // heal.ticks, stats.heal_ticks: 5 s

describe('feel harness · healing (SPEC-0002, heal over time)', () => {
  it('drink_tonic commits on frame 30 with nothing at once, then 300 comes linearly over 300 ticks (AC-1)', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    s.setHp(a, 500);
    s.drinkTonic(a);
    const start = s.waitFor('move_start', { actor: a }, 2);
    expect(s.sim.getMoveName(start.move)).toBe('drink_tonic');
    const heal = s.waitFor('heal', { actor: a }, 60);
    expect(heal.tick - start.tick).toBe(29);
    expect(heal).toMatchObject({ move: start.move, value: 0, value2: DOSE, detail: DOSE });
    expect(s.actor(a).hp).toBe(500);
    expect(s.actor(a)).toMatchObject({ regenHp: DOSE, regenTicks: DOSE_TICKS });
    for (let k = 1; k <= DOSE_TICKS; k++) {
      s.step(1);
      const hp = s.actor(a).hp;
      expect(hp, `tick ${k}`).toBe(500 + Math.floor((DOSE * k) / DOSE_TICKS));
    }
    expect(s.actor(a)).toMatchObject({ hp: 800, regenHp: 0, regenTicks: 0 });
    const end = s.first('regen_end', { actor: a });
    expect(end).toMatchObject({ tick: heal.tick + DOSE_TICKS, detail: REGEN_DONE });
    // EV_REGEN_TICK once a second, not every tick, and forwarded to the client.
    const ticks = s.events('regen_tick', { actor: a });
    expect(ticks.map((e) => e.tick - heal.tick)).toEqual([60, 120, 180, 240]);
    expect(ticks.every((e) => e.ev !== undefined)).toBe(true);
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

  it('a utility-slot potion starts drink_tonic: no health on the press tick, the regen from the commit (AC-6)', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    s.setHp(a, 500);
    s.useUtility(a, 0);
    const press = s.step(1);
    expect(press.filter((e) => e.actor === a && e.type === 'heal')).toEqual([]);
    expect(s.actor(a).hp).toBe(500);
    const start = s.waitFor('move_start', { actor: a }, 2);
    expect(s.sim.getMoveName(start.move)).toBe('drink_tonic');
    const heal = s.waitFor('heal', { actor: a }, 60);
    expect(heal.tick - start.tick).toBe(29);
    expect(heal.value).toBe(0);
    s.step(DOSE_TICKS);
    expect(s.actor(a).hp).toBe(800);
  });

  it('a second drink replaces the rest of the regen instead of stacking (AC-4)', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    s.setHp(a, 100);
    s.drinkTonic(a);
    s.waitFor('heal', { actor: a }, 60);
    s.step(2 * TICKS_PER_SECOND);
    s.drinkTonic(a);
    const end = s.waitFor('regen_end', { actor: a }, 60);
    expect(end.detail).toBe(REGEN_REPLACED);
    expect(s.events('heal', { actor: a }).at(-1)?.tick, 'on the second commit').toBe(end.tick);
    expect(s.actor(a)).toMatchObject({ regenHp: DOSE, regenTicks: DOSE_TICKS });
  });
});
