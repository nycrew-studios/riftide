// Downed & revive presentation numbers and banner text (src/feedback/downedText.ts): the revive ring's fill (AC-4)
// and the truthful down-out and interrupt banners (AC-5). Pure.
import { describe, expect, it } from 'vitest';
import {
  downOutBanner,
  REVIVE_CHANNEL_TICKS,
  REVIVE_REACH_M,
  reviveEndBanner,
  reviveFill,
} from '../src/feedback/downedText';

describe('downed & revive presentation', () => {
  it('the revive ring fills with elapsed ticks over the 5 s channel (AC-4)', () => {
    expect(REVIVE_CHANNEL_TICKS).toBe(300);
    expect(reviveFill(0)).toBe(0);
    expect(reviveFill(75)).toBeCloseTo(0.25, 10);
    expect(reviveFill(150)).toBeCloseTo(0.5, 10);
    expect(reviveFill(300)).toBe(1);
    expect(reviveFill(400)).toBe(1); // clamped, never overfull
    expect(reviveFill(-5)).toBe(0); // clamped, never negative
    expect(reviveFill(10, 0)).toBe(0); // no channel length: no fill, no division by zero
  });

  it('a stranger is in revive reach too (the sim allows any standing player within 2 m)', () => {
    expect(REVIVE_REACH_M).toBe(2);
  });

  it('a completed revive has no interrupt banner', () => {
    expect(reviveEndBanner(0)).toBeNull();
  });

  it('an interrupted revive names its cause (REVIVE_END detail)', () => {
    expect(reviveEndBanner(3)).toBe('REVIVE INTERRUPTED · MOVED');
    expect(reviveEndBanner(2)).toBe('REVIVE INTERRUPTED · HIT');
    expect(reviveEndBanner(5)).toBe('REVIVE INTERRUPTED · OUT OF REACH');
    expect(reviveEndBanner(99)).toBe('REVIVE INTERRUPTED'); // unknown detail: still says it was cut
  });

  it('a finished down names the killer (AC-5)', () => {
    expect(downOutBanner(0, 'Rival Ash')).toBe('FINISHED BY RIVAL ASH');
    expect(downOutBanner(0, null)).toBe('FINISHED BY AN ENEMY');
  });

  it('the other down-out causes are told truthfully (AC-5)', () => {
    expect(downOutBanner(1, 'Ash')).toBe('BLED OUT · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(4, null)).toBe('GAVE UP · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(3, null)).toBe('RAID OVER · SAFE POCKET ITEMS SECURED');
  });
});
