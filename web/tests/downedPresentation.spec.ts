// Downed & revive presentation numbers and banner text (src/feedback/downedText.ts, downedTuning.ts): the revive
// ring's fill (AC-4), the tuning read from the poses bundle, the stranger-revive gate, and the truthful down-out and
// interrupt banners (AC-5). Pure: the tuning comes from poses/*.json, the same files the sim reads.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { downOutBanner, reviveEndBanner, reviveFill, reviveLive } from '../src/feedback/downedText';
import { parseDownedTuning, STRANGER_REVIVE_ITEM, strangerReviveAllowed } from '../src/feedback/downedTuning';

const poses = (name: string) => fs.readFileSync(path.resolve(__dirname, '../../poses', name), 'utf8');

/** A bundle shaped like the one main.ts fetches: balance and raid are JSON text under their keys. */
const bundleJson = (balance = poses('balance.json'), raid = poses('raid.json')) =>
  JSON.stringify({ balance, raid });

describe('downed tuning from the poses bundle', () => {
  it('reads the revive channel, reach and crawl speed from the same JSON the sim reads', () => {
    expect(parseDownedTuning(bundleJson())).toEqual({ reviveChannelTicks: 300, reviveReachM: 2, crawlSpeedMps: 0.45 });
  });

  it('throws on a missing value rather than falling back to a copied number', () => {
    const balance = JSON.parse(poses('balance.json')) as { raid: Record<string, unknown> };
    delete balance.raid['down.revive_ticks'];
    expect(() => parseDownedTuning(bundleJson(JSON.stringify(balance)))).toThrow(/down\.revive_ticks/);
    const raid = JSON.parse(poses('raid.json')) as { down: Record<string, unknown> };
    delete raid.down.revive_reach_m;
    expect(() => parseDownedTuning(bundleJson(undefined, JSON.stringify(raid)))).toThrow(/revive_reach_m/);
  });
});

describe('stranger revive gate', () => {
  it('no stranger-revive item is named yet, so strangers cannot be revived from the client', () => {
    expect(STRANGER_REVIVE_ITEM).toBeNull();
    expect(strangerReviveAllowed(['Charter Longsword', 'Healing Potion'])).toBe(false);
  });
});

describe('downed & revive presentation', () => {
  it('the revive ring fills with elapsed ticks over the channel (AC-4)', () => {
    expect(reviveFill(0, 300)).toBe(0);
    expect(reviveFill(75, 300)).toBeCloseTo(0.25, 10);
    expect(reviveFill(150, 300)).toBeCloseTo(0.5, 10);
    expect(reviveFill(300, 300)).toBe(1);
    expect(reviveFill(400, 300)).toBe(1); // clamped, never overfull
    expect(reviveFill(-5, 300)).toBe(0); // clamped, never negative
    expect(reviveFill(10, 0)).toBe(0); // no channel length: no fill, no division by zero
  });

  it('a revive stays live for its channel plus the stale margin, then is over', () => {
    expect(reviveLive(100, 100, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 60, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 61, 300)).toBe(false);
    expect(reviveLive(100, 99, 300)).toBe(false);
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
