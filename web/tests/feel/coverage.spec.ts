// Feel harness, coverage: every sim event the client receives has a declared presentation or an explicit silent
// mark (src/trace/eventPresentation.ts), the declarations match what main.ts's processEvents really does, and the
// events the bridge drops are listed too. Pure: reads sources, no WASM, no browser.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EV } from '../../src/sim/types';
import { DROP_DETAIL_NAMES, ITEM_REFUSAL_NAMES } from '../../src/sim/refusalCodes';
import { EVENT_PRESENTATION, UNFORWARDED_EVENTS, type EvKey } from '../../src/trace/eventPresentation';
import { forwardedEvents, unforwardedEvents } from './eventCatalog';

const MAIN_TS = fs.readFileSync(path.resolve(__dirname, '../../src/main.ts'), 'utf8');
const PRESENTATION_TS = fs.readFileSync(path.resolve(__dirname, '../../src/feedback/combatPresentation.ts'), 'utf8');
const EVENTS_H = fs.readFileSync(path.resolve(__dirname, '../../../combat_core/include/combat/events.h'), 'utf8');

/** An events.h enum's names in order, without `prefix` (each value implicit or `= 0`, as the refusal enums are). */
function coreEnum(name: string, prefix: string): string[] {
  const start = EVENTS_H.indexOf(`enum ${name}`);
  const body = EVENTS_H.slice(start, EVENTS_H.indexOf('};', start));
  return [...body.matchAll(new RegExp(`^\\s*${prefix}([A-Z0-9_]+)\\s*(?:=\\s*0\\s*)?,`, 'gm'))].map((m) => m[1]);
}

/** processEvents' `case EV.X:` blocks, key -> body text up to the next case or the switch's end. */
function processEventsCases(): Map<string, string> {
  const start = MAIN_TS.indexOf('const processEvents = ');
  const end = MAIN_TS.indexOf('const stepOneTick = ', start);
  const fn = MAIN_TS.slice(start, end);
  const marks = [...fn.matchAll(/case EV\.([A-Z_]+):/g)];
  const out = new Map<string, string>();
  marks.forEach((m, i) => out.set(m[1], fn.slice(m.index!, i + 1 < marks.length ? marks[i + 1].index : fn.length)));
  return out;
}

// What a case body must call for each declared channel (helpers that present are expanded first).
const HELPERS: Record<string, string> = {
  // The projectile callback dispatches the same release effect as close combat.
  'combat.projectile(': PRESENTATION_TS.match(/\n  projectile\([^]*?\n  \}/)?.[0].includes('this.release(actor, move)')
    ? MAIN_TS.match(/new CombatPresentation\(\s*\(actor, move\) => releaseEffect\(vfx,/)?.[0] ?? '' : '',
  'triggerPortalChargeAlert(': 'vfx.spawnShockwaveRing( audio.playWorld( showBanner(',
  // SPEC-0021 AC-45. Only extraction plays the success cue inside the shared settlement helper.
  "finalizeRaidOutcome('extracted')": MAIN_TS.match(
    /const finalizeRaidOutcome = [^]*?\n  \};/
  )?.[0].match(/if \(outcome === 'extracted'\)\s*audio\.play\('extract_success'/)?.[0] ?? '',
};
const CHANNEL_CALLS: Record<string, RegExp> = {
  banner: /showBanner\(/,
  sound: /audio\.play(World|PortalBeacon)?\(|tactical\.(reviveStart|reviveEnd|revived|seamStart|seamEnd|extracted|gadget|warn)\(/,
  float: /floatText\.spawn\(/,
  vfx: /vfx\.|releaseEffect\(vfx,|groundEffect\(vfx,|reviveRings\.|actorView\.trigger/,
  state: /cachedInventory|finalizeRaidOutcome\(/,
  anim: /actorView\.(startRevive|endRevive|markGetUp)\(/,
  hud: /raidFeedback\./, // SPEC-0017: refusal toasts and the action bar's end notes (ui/hud/raidFeedback.ts)
};

const evKeys = Object.keys(EV) as EvKey[];
const silent = evKeys.filter((k) => 'silent' in EVENT_PRESENTATION[k]);
const presented = evKeys.filter((k) => 'channels' in EVENT_PRESENTATION[k]);

describe('feel harness · event presentation coverage', () => {
  it('every EV the client receives is declared, and nothing else is', () => {
    expect(Object.keys(EVENT_PRESENTATION).sort()).toEqual([...evKeys].sort());
  });

  it("the client's EV codes are exactly what the bridge forwards (wasm/combat_wasm.cpp map_event_type)", () => {
    expect(Object.fromEntries(forwardedEvents())).toEqual({ ...EV });
  });

  it('a presented event has a processEvents case calling each declared channel; a silent one has no case', () => {
    const cases = processEventsCases();
    expect([...cases.keys()].sort()).toEqual([...presented].sort());
    for (const k of presented) {
      let body = cases.get(k)!;
      for (const [call, expands] of Object.entries(HELPERS)) if (body.includes(call)) body += expands;
      const p = EVENT_PRESENTATION[k] as { channels: string[]; heroOnly?: boolean };
      for (const ch of p.channels) {
        const re = CHANNEL_CALLS[ch];
        expect(re, `no call pattern for channel ${ch}`).toBeDefined();
        expect(re.test(body), `EV.${k} declares '${ch}' but its case never presents it`).toBe(true);
      }
      for (const [ch, re] of Object.entries(CHANNEL_CALLS)) {
        if (re.test(body)) expect(p.channels, `EV.${k} presents '${ch}' undeclared`).toContain(ch);
      }
      if (p.heroOnly) expect(body, `EV.${k} is heroOnly`).toMatch(/heroId/);
    }
  });

  it('every silent event says why, and gaps carry a TODO(SPEC-xxxx)', () => {
    for (const k of silent) {
      const why = (EVENT_PRESENTATION[k] as { silent: string }).silent;
      expect(why.length, `EV.${k}`).toBeGreaterThan(10);
    }
    // Today's silent events, visible in the test output; shrink this as SPEC-0001/0002/0003 land.
    const gaps = silent.filter((k) => /TODO\(SPEC-\d{4}/.test((EVENT_PRESENTATION[k] as { silent: string }).silent));
    expect(gaps).toEqual([
      'EVADE',
      'PHASE',
      'HAZARD',
      'BODY',
      'RAID_END',
      'PROJECTILE_END',
      'SEARCH_OPEN',
      'PASSIVE',
      'ITEM_SHATTER',
    ]);
    expect(silent).toContain('MARK');
    expect(silent).toContain('MARK_END');
    expect(silent.length).toBe(13);
  });

  it("SPEC-0017: the client's refusal codes mirror events.h's ItemRefusal and DropDetail in order", () => {
    expect([...ITEM_REFUSAL_NAMES]).toEqual(coreEnum('ItemRefusal', 'REFUSE_'));
    expect([...DROP_DETAIL_NAMES]).toEqual(coreEnum('DropDetail', 'DROP_'));
  });

  it('every event the bridge drops is listed with a reason (UNFORWARDED_EVENTS)', () => {
    expect(Object.keys(UNFORWARDED_EVENTS).sort()).toEqual([...unforwardedEvents()].sort());
    for (const [k, why] of Object.entries(UNFORWARDED_EVENTS)) expect(why.length, k).toBeGreaterThan(5);
  });
});
