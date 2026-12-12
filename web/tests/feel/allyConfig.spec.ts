import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SimBridge } from '../../src/sim/types';
import { createWasmSimBridge } from '../../src/sim/wasmBridge';

// SPEC-0023 §4. Exercise the real loader before any bot can enter a raid.
describe('SPEC-0023 · practice ally rules', () => {
  let sim: SimBridge;
  const bundle = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/poses-bundle.json'), 'utf8'));
  const raid = JSON.parse(bundle.raid);
  const defaults = raid.bots.ally;

  beforeAll(async () => {
    sim = await createWasmSimBridge({ nodeMode: true });
  });

  function load(ally: unknown) {
    const rules = { ...raid, bots: { ...raid.bots, ally } };
    sim.init(JSON.stringify({ ...bundle, raid: JSON.stringify(rules) }));
  }

  it('accepts the inclusive lower and upper bounds', () => {
    for (const upper of [false, true]) {
      expect(() => load({
        enabled: upper,
        rival_squads: false,
        retreat_below_permille: upper ? 1000 : 0,
        revive_seek_m: upper ? 60 : 0,
        revive_safe_m: upper ? 30 : 0,
        revive_abort_m: upper ? 30 : 0,
        revive_clear_ticks: upper ? 600 : 0,
        protect_m: upper ? 60 : 0,
        protect_radius_m: upper ? 20 : 0,
        protect_recent_ticks: upper ? 600 : 0,
        protect_below_permille: upper ? 1000 : 0,
        follow_max_m: upper ? 100 : 5,
        rally_stand_m: upper ? 10 : 0.5,
        rally_ticks: upper ? 3600 : 60,
        resume_after_ticks: upper ? 1800 : 0,
      })).not.toThrow();
    }
  });

  it.each([
    ['enabled', 1],
    ['rival_squads', 'false'],
    ['retreat_below_permille', 1001],
    ['revive_seek_m', -0.1],
    ['revive_safe_m', 30.1],
    ['revive_abort_m', 10.01],
    ['revive_clear_ticks', 1.5],
    ['protect_m', 60.1],
    ['protect_radius_m', 21],
    ['protect_recent_ticks', 601],
    ['protect_below_permille', -1],
    ['follow_max_m', 4.99],
    ['rally_stand_m', 0.49],
    ['rally_ticks', 59],
    ['resume_after_ticks', 1801],
    ['resume_after_ticks', undefined],
  ] as const)('rejects %s = %s even when disabled', (key, value) => {
    expect(() => load({ ...defaults, enabled: false, revive_safe_m: 10, [key]: value })).toThrow('raid.bots.ally.' + key);
  });

  it('rejects missing blocks and unknown settings', () => {
    expect(() => load(undefined)).toThrow('raid.bots.ally');
    expect(() => load({ ...defaults, unknown_rule: 1 })).toThrow('unknown_rule');
  });
});
