import { describe, expect, it } from 'vitest';
import { nextSpectateTarget } from '../src/sim/spectate';

describe('Spectate switcher (playtest: Prev sent the camera to the map start)', () => {
  it('cycles both ways and wraps around the living squad', () => {
    expect(nextSpectateTarget(4, [4, 7, 9], 1, true)).toBe(7);
    expect(nextSpectateTarget(4, [4, 7, 9], -1, true)).toBe(9);
    expect(nextSpectateTarget(9, [4, 7, 9], 1, true)).toBe(4);
  });

  it('keeps the current target when nobody is left to switch to', () => {
    expect(nextSpectateTarget(7, [], -1, true)).toBe(7);
    expect(nextSpectateTarget(null, [], -1, true)).toBeNull();
  });

  it('starts at the first living squadmate when the current one is gone or unset', () => {
    expect(nextSpectateTarget(5, [4, 7], -1, true)).toBe(4);
    expect(nextSpectateTarget(null, [4, 7], -1, true)).toBe(4);
  });

  it('never moves a living hero into spectate', () => {
    expect(nextSpectateTarget(null, [4, 7], 1, false)).toBeNull();
  });
});
