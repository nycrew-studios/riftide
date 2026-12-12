import { describe, expect, it } from 'vitest';
import { LocalSteps } from '../src/feedback/localSteps';

const actor = { x: 0.1, z: 0, walkSpeed: 6, reactPhase: 0, moveName: '', active: true, ko: false };
const origin = { x: 0, z: 0 };
const forward = { moveX: 1, moveZ: 0 };
const frame = (phase: number, name = 'Running_A') => ({
  time: phase * 0.6, getClip: () => ({ name, duration: 0.6 }),
});
function moving(steps = new LocalSteps()) {
  steps.advance(origin, actor, forward, 1 / 60);
  return steps;
}

describe('SPEC-0021 AC-82 · local stride contacts', () => {
  it.each([30, 60, 144])('tracks both planted feet across four full cycles at %i Hz', hz => {
    for (const [name, seconds, left, right] of [
      ['Running_A', 19 / 30, 3.65 / 19, 13 / 19],
      ['Walking_A', 25 / 30, 0, 13 / 25],
    ] as const) {
      const s = moving();
      const step = 1 / (hz * seconds);
      const hits: number[] = [];
      for (let i = 0; i <= Math.ceil(4 / step); i++) {
        const phase = i * step;
        const action = frame(phase % 1, name);
        if (s.contact(action)) hits.push(phase);
        expect(s.contact(action)).toBe(false); // held mixer frame
      }
      const expected = [0, 1, 2, 3].flatMap(n => left === 0 ? [n + right, n + 1] : [n + left, n + right]);
      expect(hits).toHaveLength(expected.length);
      hits.forEach((t, i) => {
        expect(t).toBeGreaterThanOrEqual(expected[i] - 1e-6);
        expect(t).toBeLessThanOrEqual(expected[i] + step + 1e-6);
      });
    }
  });

  it('does not turn an attack, fall, skid, correction or stop into a stride', () => {
    for (const patch of [{ moveName: 'dash' }, { reactPhase: 1 }, { active: false }, { ko: true },
      { walkSpeed: 0 }, { x: 0 }, { x: -0.1 }, { x: 4 }]) {
      const s = moving();
      s.contact(frame(0.16));
      s.advance(origin, { ...actor, ...patch }, forward, 1 / 60);
      expect(s.contact(frame(0.21))).toBe(false);
    }
    const s = moving();
    s.contact(frame(0.16));
    s.advance(origin, actor, { moveX: 0, moveZ: 0 }, 1 / 60);
    expect(s.contact(frame(0.21))).toBe(false);
  });

  it('discards stale phases at interruptions, clip changes and jumps', () => {
    const s = moving();
    expect(s.contact(frame(0.17))).toBe(false);
    expect(s.contact(frame(0.78))).toBe(false);
    expect(s.contact(frame(0.92, 'Walking_A'))).toBe(false);
    expect(s.contact(frame(0.04, 'Walking_A'))).toBe(true);
    expect(s.contact(frame(0.2))).toBe(false);
    expect(s.contact(null)).toBe(false);
    expect(moving(s).contact(frame(0.23))).toBe(false);
    s.clear();
    expect(s.contact(frame(0.69))).toBe(false);
  });

  it('uses distance only on fallback rigs and clears it between raids', () => {
    const s = new LocalSteps();
    for (let i = 0; i < 18; i++) expect(moving(s).contact('fallback')).toBe(false);
    s.clear();
    for (let i = 0; i < 18; i++) expect(moving(s).contact('fallback')).toBe(false);
    expect(moving(s).contact('fallback')).toBe(true);
    expect(s.contact('fallback')).toBe(false);
  });
});
