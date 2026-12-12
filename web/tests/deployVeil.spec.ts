// @vitest-environment happy-dom
// SPEC-0014 (deploy veil and First Raid Brief): AC-2, AC-3, AC-4, AC-6 and the timing/state model behind them.
// AC-1 (nothing top-centre or middle) and AC-5 (contrast under the brief text) are Playwright gates in visual.spec.ts.
import fs from 'node:fs';
import { DEFAULT_KEYBINDS } from '../src/meta/settingsStore';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import type { RaidSettlementReport, RewardTarget } from '../src/meta/types';
import type { PlayerRosterEntry } from '../src/sim/types';
import { SettlementOverlay } from '../src/ui/meta/settlementView';
import { BRIEF_COLUMNS, squadLine, squadWord } from '../src/ui/deploy/briefData';
import {
  BRIEF_FOLD_MS,
  BriefModel,
  DeployModel,
  FIRST_RAID_MIN_MS,
  LOCAL_DROP_S,
  WIPE_MS,
  formatFinding,
} from '../src/ui/deploy/deployModel';
import { DeployVeil, allyNames, type DeployHudState } from '../src/ui/deployVeil';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => fs.readFileSync(path.resolve(here, '..', rel), 'utf8');

function mate(actorId: number, name: string, team = 1): PlayerRosterEntry {
  return { actorId, playerSlot: actorId, name, team, isBot: true, botLevel: 'normal', kind: 'player', weaponId: '', x: 0, z: 0, hp: 100, maxHp: 100, alive: true, downed: false, extracted: false, botGoal: '' };
}

describe('SPEC-0014 tunables', () => {
  it('keeps the defaults and bounds of the spec table', () => {
    expect(FIRST_RAID_MIN_MS).toBe(4000);
    expect(LOCAL_DROP_S).toBe(5);
    expect(WIPE_MS).toBe(320);
    expect(BRIEF_FOLD_MS).toBe(9000);
    expect(FIRST_RAID_MIN_MS).toBeGreaterThanOrEqual(0);
    expect(FIRST_RAID_MIN_MS).toBeLessThanOrEqual(8000);
    expect(LOCAL_DROP_S).toBeLessThanOrEqual(10);
    expect(WIPE_MS).toBeGreaterThanOrEqual(200);
    expect(WIPE_MS).toBeLessThanOrEqual(1000);
    expect(BRIEF_FOLD_MS).toBeGreaterThanOrEqual(4000);
    expect(BRIEF_FOLD_MS).toBeLessThanOrEqual(20000);
  });
});

describe('DeployModel, local raid', () => {
  it('counts whole seconds from LOCAL_DROP_S down to 0, holds the sim, and refuses input until the wipe', () => {
    const m = new DeployModel({ mode: 'local', firstRaid: true, startMs: 1000 });
    const f0 = m.update(1000, true);
    expect(f0.countS).toBe(LOCAL_DROP_S);
    expect(f0.held).toBe(true);
    expect(f0.inputEnabled).toBe(false);
    expect(m.update(1001, true).countS).toBe(5);
    expect(m.update(2001, true).countS).toBe(4);
    expect(m.update(5999, true).countS).toBe(1);
    expect(m.update(5999, true).inputEnabled).toBe(false);
  });

  it('AC-2: the veil is gone within WIPE_MS and input is accepted on the tick the hero becomes controllable', () => {
    const m = new DeployModel({ mode: 'local', firstRaid: true, startMs: 0 });
    const release = Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS);
    const before = m.update(release - 1, true);
    expect(before.inputEnabled).toBe(false);
    const at = m.update(release, true);
    expect(at.phase).toBe('wipe');
    expect(at.inputEnabled).toBe(true);
    expect(at.held).toBe(false);
    expect(at.veilGone).toBe(false);
    expect(m.update(release + WIPE_MS - 1, true).veilGone).toBe(false);
    const gone = m.update(release + WIPE_MS, true);
    expect(gone.veilGone).toBe(true);
    expect(gone.phase).toBe('done');
  });

  it('Drop now skips the count (and the first-raid minimum) and starts the wipe on that tick', () => {
    const m = new DeployModel({ mode: 'local', firstRaid: true, startMs: 0 });
    expect(m.update(500, true).canDrop).toBe(true);
    expect(m.skip(500)).toBe(true);
    const f = m.update(500, true);
    expect(f.phase).toBe('wipe');
    expect(f.inputEnabled).toBe(true);
    expect(m.skip(600)).toBe(false); // already handing over
  });

  it('holds max(LOCAL_DROP_S, FIRST_RAID_MIN_MS) on a first raid, and nothing on a later raid (SPEC-0014 §3)', () => {
    const hold = Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS);
    expect(hold).toBeGreaterThanOrEqual(FIRST_RAID_MIN_MS);
    const first = new DeployModel({ mode: 'local', firstRaid: true, startMs: 0 });
    expect(first.update(hold - 1, true).held).toBe(true);
    expect(first.update(hold, true).held).toBe(false);
    // A local raid has no load time: a later raid hands over on the first step, with no hold.
    const later = new DeployModel({ mode: 'local', firstRaid: false, startMs: 0 });
    const f = later.update(0, true);
    expect(f.held).toBe(false);
    expect(f.inputEnabled).toBe(true);
    expect(f.phase).toBe('wipe');
  });
});

describe('DeployModel, online raid', () => {
  it('reads "Finding raid…" with Drop now disabled until a start time exists', () => {
    const m = new DeployModel({ mode: 'online', firstRaid: false, startMs: 0 });
    const f = m.update(12_400, false);
    expect(f.finding).toBe(true);
    expect(f.countS).toBeNull();
    expect(f.canDrop).toBe(false);
    expect(f.held).toBe(false); // an online raid is never held
    expect(formatFinding(f.elapsedMs)).toBe('0:12');
    expect(m.skip(12_400)).toBe(false);
  });

  it('hands over the moment the hero is controllable when the server sends no start time', () => {
    const m = new DeployModel({ mode: 'online', firstRaid: true, startMs: 0 });
    expect(m.update(3000, false).phase).toBe('veil');
    const f = m.update(3100, true);
    expect(f.phase).toBe('wipe');
    expect(f.inputEnabled).toBe(true);
  });

  it('counts down to a start time once one is known, and Drop now then works', () => {
    const m = new DeployModel({ mode: 'online', firstRaid: false, startMs: 0 });
    m.setStartAt(9000);
    const f = m.update(5000, false);
    expect(f.finding).toBe(false);
    expect(f.countS).toBe(4);
    expect(f.canDrop).toBe(true);
    expect(m.update(5000, true).phase).toBe('veil'); // controllable, but the start time has not come
    expect(m.skip(5000)).toBe(true);
    expect(m.update(5000, true).phase).toBe('wipe');
  });
});

describe('BriefModel', () => {
  it('lands open on desktop, folded on touch, hidden when dismissed', () => {
    const a = new BriefModel();
    a.land(0, { dismissed: false, touch: false });
    expect(a.state).toBe('open');
    const b = new BriefModel();
    b.land(0, { dismissed: false, touch: true });
    expect(b.state).toBe('closed');
    const c = new BriefModel();
    c.land(0, { dismissed: true, touch: false });
    expect(c.state).toBe('hidden');
    c.toggle(10);
    expect(c.state).toBe('hidden');
  });

  it('folds itself after BRIEF_FOLD_MS on desktop only', () => {
    const a = new BriefModel();
    a.land(0, { dismissed: false, touch: false });
    a.tick(BRIEF_FOLD_MS - 1, false);
    expect(a.state).toBe('open');
    a.tick(BRIEF_FOLD_MS, false);
    expect(a.state).toBe('closed');
    const t = new BriefModel();
    t.land(0, { dismissed: false, touch: true });
    t.toggle(100);
    t.tick(BRIEF_FOLD_MS * 3, true);
    expect(t.state).toBe('open'); // touch: only input folds it
  });

  it('toggles and folds on move or attack input', () => {
    const a = new BriefModel();
    a.land(0, { dismissed: false, touch: false });
    a.toggle(10);
    expect(a.state).toBe('closed');
    a.toggle(20);
    expect(a.state).toBe('open');
    a.onMoveOrAttack();
    expect(a.state).toBe('closed');
  });
});

describe('banner copy', () => {
  it('writes the squad line the spec shows', () => {
    expect(squadLine([])).toBe('Solo');
    expect(squadLine(['Sera'])).toBe('Duo with Sera');
    expect(squadLine(['Sera', 'Odile'])).toBe('Trio with Sera and Odile');
    expect(squadLine(['A', 'B', 'C'])).toBe('Squad of 4 with A, B and C');
    expect(squadWord(2)).toBe('Trio');
  });

  it('lists allies of the hero team, not the hero or rivals', () => {
    const roster = [mate(1, 'You'), mate(2, 'Sera'), mate(3, 'Odile'), mate(4, 'Kestrel', 2)];
    expect(allyNames(roster, 1, 1)).toEqual(['Sera', 'Odile']);
  });
});

describe('DeployVeil DOM', () => {
  const veils: DeployVeil[] = [];
  afterEach(() => {
    // Veils listen on window for good: end any raid a test left up so it cannot swallow the next test's keys.
    for (const v of veils.splice(0)) v.update({ phase: 'pick', paused: false, elapsedSec: 0, mapName: '', heroId: -1, heroTeam: 1, players: [] });
  });

  function makeVeil(opts: { touch?: boolean; dismissed?: boolean; first?: boolean } = {}) {
    let t = 0;
    const input = { setEnabled: vi.fn(), holdKeys: vi.fn() };
    const veil = new DeployVeil({
      input,
      touch: opts.touch ?? false,
      isDismissed: () => opts.dismissed ?? false,
      onDismiss: () => undefined,
      now: () => t,
      isFirstRaid: () => opts.first ?? true,
      markFirstRaid: () => undefined,
    });
    document.body.append(veil.element, veil.brief.element);
    veils.push(veil);
    const state = (over: Partial<DeployHudState> = {}): DeployHudState => ({
      phase: 'playing',
      paused: false,
      elapsedSec: 0,
      mapName: 'The Sunken Vault',
      heroId: 1,
      heroTeam: 1,
      players: [mate(1, 'You'), mate(2, 'Sera'), mate(3, 'Odile'), ...Array.from({ length: 9 }, (_, i) => mate(10 + i, `R${i}`, 2))],
      ...over,
    });
    // `startRaid` order: the sim starts (phase playing), `raidStarting` holds, then the first HUD frame renders.
    const dive = (skip = false) => {
      veil.update(state({ phase: 'pick' }));
      veil.raidStarting({ skip });
      veil.update(state());
    };
    return { veil, input, state, dive, advance: (ms: number) => (t += ms), clock: () => t };
  }

  it('AC-3: the banner count and the Drop now chip show the same whole seconds, and there is no ring', () => {
    const { veil, dive, state, advance } = makeVeil();
    dive();
    expect(veil.element.hidden).toBe(false);
    for (let i = 0; i < 5; i++) {
      const banner = veil.element.querySelector('#deploy-veil-count b')?.textContent;
      const chip = veil.element.querySelector('#deploy-drop-num')?.textContent;
      expect(banner).toBe(String(LOCAL_DROP_S - i));
      expect(chip).toBe(banner);
      advance(1000);
      veil.update(state({ elapsedSec: i + 1 }));
    }
    expect(veil.element.querySelector('.rc-ring, svg, circle, [role="progressbar"], canvas, progress')).toBeNull();
    const sub = veil.element.querySelector('.rc-banner__sub')?.textContent ?? '';
    expect(sub).toContain('Trio with Sera and Odile');
    expect(sub).toContain('12 raiders');
  });

  it('AC-2: input is enabled on the hand-over tick and the veil is hidden WIPE_MS later', () => {
    const { veil, dive, input, state, advance } = makeVeil({ first: true });
    dive();
    expect(input.setEnabled).toHaveBeenLastCalledWith(false);
    expect(veil.held).toBe(true);
    advance(Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS));
    veil.update(state({ elapsedSec: 5 }));
    expect(input.setEnabled).toHaveBeenLastCalledWith(true);
    expect(veil.held).toBe(false);
    expect(veil.element.classList.contains('is-out')).toBe(true);
    advance(WIPE_MS);
    veil.update(state({ elapsedSec: 5.4 }));
    expect(veil.element.hidden).toBe(true);
    expect(veil.brief.element.hidden).toBe(false);
    expect(veil.brief.element.dataset.state).toBe('open');
  });

  it('keeps the map preview in front of the scrim and replaces stale art without delaying deployment', () => {
    const { veil, state } = makeVeil({ touch: true });
    const first = './ui/maps/sunken_vault.webp', next = './ui/maps/citadel_grounds_2.webp';
    const scene = veil.element.querySelector('.hud-veil__scrim + .hud-veil__inner .hud-veil__scene')!;
    const preview = () => scene.querySelector<HTMLImageElement>('.hud-veil__view')!;
    const backdrop = veil.element.querySelector<HTMLImageElement>('.hud-veil__art')!;
    veil.raidStarting();
    veil.update(state({ mapArt: first }));
    const stale = preview();
    expect(stale.getAttribute('src')).toBe(first);
    veil.update(state({ mapName: 'Drowned Parish', mapArt: next }));
    stale.dispatchEvent(new Event('load'));
    expect(backdrop.hasAttribute('src')).toBe(false);
    const current = preview();
    expect(current.getAttribute('src')).toBe(next);
    current.dispatchEvent(new Event('load'));
    expect(current.hidden).toBe(false);
    expect(backdrop.getAttribute('src')).toBe(next);
    veil.update(state({ mapArt: next }));
    expect(preview()).toBe(current);
    veil.update(state({ mapArt: undefined }));
    expect(preview()).toBeNull();
    expect(backdrop.hasAttribute('src')).toBe(false);
    expect(veil.drop()).toBe(true);
  });

  it('keeps the online banner available on an image error and never shows the veil on rejoin', () => {
    const { veil, state } = makeVeil();
    const pending = state({ phase: 'pick', lobbyStatus: 'in_raid', mapArt: './ui/maps/rupture_valley.webp' });
    veil.update(pending);
    veil.element.querySelector('.hud-veil__view')!.dispatchEvent(new Event('error'));
    expect(veil.element.querySelector<HTMLElement>('.hud-veil__panorama')?.hidden).toBe(true);
    expect(veil.element.hidden).toBe(false);
    expect(veil.drop()).toBe(false);
    veil.update({ ...pending, rejoining: true });
    expect(veil.element.hidden).toBe(true);
    veil.update({ ...pending, phase: 'playing', rejoining: true });
    expect(veil.element.hidden).toBe(true);
    expect(veil.brief.element.hidden).toBe(true);
  });

  it('Space is Drop now, and no key reaches the game while the veil is up', () => {
    const { veil, dive, input } = makeVeil();
    dive();
    const ev = new KeyboardEvent('keydown', { code: 'Space', cancelable: true, bubbles: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(input.setEnabled).toHaveBeenLastCalledWith(true);
    expect(veil.held).toBe(false);
  });

  it('online with no start time: "Finding raid…", chip hidden, Drop now disabled', () => {
    const { veil, state, advance } = makeVeil();
    veil.update(state({ phase: 'pick', players: [], lobbyStatus: 'connected' }));
    veil.update(state({ phase: 'pick', players: [], lobbyStatus: 'in_raid', lobbySquad: ['Sera'] }));
    advance(12_000);
    veil.update(state({ phase: 'pick', players: [], lobbyStatus: 'in_raid', lobbySquad: ['Sera'] }));
    expect(veil.element.hidden).toBe(false);
    expect(veil.element.querySelector('#deploy-veil-count')?.textContent).toBe('Finding raid… 0:12');
    expect((veil.element.querySelector('#deploy-drop-num') as HTMLElement).hidden).toBe(true);
    const btn = veil.element.querySelector('#deploy-drop-btn') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toContain('Waiting for raid');
    expect(veil.held).toBe(false);
    // the raid arrives: the hero is controllable, the veil hands over and the sim was never held
    advance(100);
    veil.update(state({ lobbyStatus: 'in_raid' }));
    expect(veil.element.classList.contains('is-out')).toBe(true);
  });

  it('SPEC-0021 AC-9: the veil and brief name the protected slot and explain key loss', () => {
    const { veil, dive } = makeVeil();
    dive();
    for (const root of [veil.element, veil.brief.element]) {
      const text = root.querySelector('[data-brief="satchel"]')?.textContent;
      expect(text).toContain('Only slot 1 protects valuables and consumables');
      expect(text).toContain('You drop keys');
    }
  });

  it('SPEC-0021 AC-43/46 shows the selected hero and active bindings on both brief views', () => {
    const { veil, dive } = makeVeil();
    dive();
    const kb = { ...DEFAULT_KEYBINDS, interact: 'KeyJ', bag: 'KeyI', skillW: 'KeyU', moveUp: 'KeyZ' };
    veil.configureBrief('wizard', 'moba', kb, true);
    expect(veil.element.querySelector('.rc-ledger__stamp img')?.getAttribute('src')).toContain('wizard_portrait');
    expect(veil.element.querySelectorAll('.hud-orders__art')).toHaveLength(5);
    for (const root of [veil.element, veil.brief.element]) {
      expect(root.querySelector('[data-brief="search"]')?.textContent).toContain('Tap J to search a chest. Hold J');
      expect(root.querySelector('[data-brief="satchel"] .rc-key')?.textContent).toBe('I');
      expect(root.querySelector('[data-brief="extraction"]')?.textContent).toContain('tap J again');
      const keys = [...root.querySelectorAll('[data-brief="kit"] .rc-key')].map(key => key.textContent);
      expect(keys).toEqual(['A/LMB', 'U', 'Space', 'Q', 'E', 'R']);
    }
    veil.configureBrief('z_archer', 'wasd', kb, false);
    expect(veil.element.querySelector('[data-brief="kit"] img')?.getAttribute('src')).toContain('bow.webp');
    for (const root of [veil.element, veil.brief.element]) {
      expect(root.querySelector('[data-brief="kit"]')?.textContent).toContain('ZASD');
      expect(root.querySelector('[data-brief="extraction"]')?.textContent).toContain('then step inside');
    }
  });

  it('SPEC-0021 AC-43 teaches both sticks, the Gear panel and USE on touch', () => {
    const { veil, dive } = makeVeil({ touch: true });
    dive();
    for (const root of [veil.element, veil.brief.element]) {
      expect(root.querySelector('[data-brief="kit"]')?.textContent).toMatch(/left stick.*attack button/);
      expect(root.querySelector('[data-brief="search"]')?.textContent).toMatch(/Tap USE.*Hold USE/);
      expect(root.querySelector('[data-brief="satchel"]')?.textContent).toContain('Tap Gear');
      expect(root.querySelector('[data-brief="extraction"]')?.textContent).toContain('tap USE again');
      expect(root.querySelector('[data-brief] .rc-key')).toBeNull();
    }
  });

  it('AC-4: five columns, one teaches F to revive, one teaches extraction is found by sound, no "guild"', () => {
    const { veil, dive } = makeVeil();
    dive();
    const cols = [...veil.element.querySelectorAll<HTMLElement>('.hud-orders__col')];
    expect(cols).toHaveLength(5);
    expect(BRIEF_COLUMNS).toHaveLength(5);
    const revive = cols.find((c) => c.dataset.brief === 'search') as HTMLElement;
    expect([...revive.querySelectorAll('.rc-key')].map((k) => k.textContent)).toEqual(['F']);
    expect(revive.textContent).toMatch(/revive/i);
    expect(revive.textContent).toMatch(/downed squadmate/i);
    const ext = cols.find((c) => c.dataset.brief === 'extraction') as HTMLElement;
    expect(ext.textContent).toMatch(/follow the hum or arrow/i);
    expect(ext.textContent).toMatch(/never on your map/i);
    expect(ext.querySelector('.rc-tag--teal')?.textContent).toBe('Listen');
    const all = `${veil.element.textContent} ${veil.brief.element.textContent}`;
    expect(all.toLowerCase()).not.toContain('guild');
    // one ledger sheet, one teal banner, one primary button
    expect(veil.element.querySelectorAll('.rc-ledger')).toHaveLength(1);
    expect(veil.element.querySelectorAll('.rc-banner.rc-banner--teal')).toHaveLength(1);
    expect(veil.element.querySelector('.rc-btn--primary.rc-btn--lg .rc-key')?.textContent).toBe('Space');
  });

  it('SPEC-0021 AC-16: both brief views teach activation and the second action at an open rift', () => {
    const { veil, dive } = makeVeil();
    dive();
    for (const root of [veil.element, veil.brief.element]) {
      const text = root.querySelector('[data-brief="extraction"]')?.textContent;
      expect(text).toMatch(/tap F to activate a rift.*when it opens, tap F again and stand still/i);
    }
  });

  it('AC-6: F1 opens the folded card and the next move input folds it', () => {
    const { veil, dive, state, advance } = makeVeil({ touch: true });
    dive();
    advance(Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS));
    veil.update(state({ elapsedSec: 5 }));
    advance(WIPE_MS);
    veil.update(state({ elapsedSec: 5.4 }));
    const card = veil.brief.element;
    expect(card.dataset.state).toBe('closed'); // touch starts folded
    const f1 = new KeyboardEvent('keydown', { code: 'F1', cancelable: true, bubbles: true });
    window.dispatchEvent(f1);
    expect(f1.defaultPrevented).toBe(true);
    expect(card.dataset.state).toBe('open');
    expect(card.querySelector('#raid-brief-toggle')?.getAttribute('aria-expanded')).toBe('true');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
    expect(card.dataset.state).toBe('closed');
    // a tap on the title toggles it too
    (card.querySelector('#raid-brief-toggle') as HTMLElement).click();
    expect(card.dataset.state).toBe('open');
  });

  it('"Don\'t show the brief" hides the field orders and the card but keeps the map and squad line', () => {
    const { veil, dive, state, advance } = makeVeil({ dismissed: true });
    dive();
    expect(veil.element.querySelector<HTMLElement>('#deploy-orders')?.hidden).toBe(true);
    expect(veil.element.querySelector('#deploy-veil-title')?.textContent).toBe('The Sunken Vault');
    expect(veil.element.querySelector('.rc-banner__sub')?.textContent).toContain('Trio with Sera and Odile');
    advance(5000);
    veil.update(state({ elapsedSec: 5 }));
    expect(veil.brief.element.hidden).toBe(true);
  });

  it('a first raid holds from the raidStarting call: the sim is held and input is off before any HUD frame', () => {
    const { veil, input, state } = makeVeil({ first: true });
    veil.update(state({ phase: 'pick' }));
    veil.raidStarting();
    expect(veil.held).toBe(true); // main.ts advanceFixed reads this before the first render, so 0 ticks run under the veil
    expect(veil.active).toBe(true);
    expect(input.setEnabled).toHaveBeenLastCalledWith(false);
    expect(veil.raidCount).toBe(1);
  });

  it('SPEC-0014 §3: a later local raid has no hold and no veil; the brief card lands at once', () => {
    const { veil, input, state, advance } = makeVeil({ first: false });
    veil.update(state({ phase: 'pick' }));
    veil.raidStarting();
    expect(veil.held).toBe(false);
    expect(veil.active).toBe(false);
    expect(input.setEnabled).not.toHaveBeenCalledWith(false);
    veil.update(state());
    advance(10);
    veil.update(state({ elapsedSec: 0.01 }));
    expect(veil.element.hidden).toBe(true);
    expect(veil.brief.element.hidden).toBe(false);
  });

  it('skip (QA entry points) starts with no veil, even on a first raid, and still lands the brief', () => {
    const { veil, input, dive } = makeVeil({ first: true });
    dive(true);
    expect(veil.element.hidden).toBe(true);
    expect(veil.held).toBe(false);
    expect(input.setEnabled).not.toHaveBeenCalledWith(false);
    expect(veil.brief.element.hidden).toBe(false);
  });

  it('a new raid is the raidStarting counter, not the elapsed time: a restart after hand-over needs no clock edge', () => {
    let first = true;
    const { veil, input, state, advance } = makeVeil({ first: true });
    // swap the account flag between raids: markFirstRaid is a stub here, so drive the flag ourselves
    (veil as unknown as { opts: { isFirstRaid: () => boolean } }).opts.isFirstRaid = () => first;
    veil.update(state({ phase: 'pick' }));
    veil.raidStarting();
    veil.update(state());
    advance(Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS));
    veil.update(state({ elapsedSec: 5 }));
    advance(WIPE_MS);
    veil.update(state({ elapsedSec: 5.4 }));
    expect(veil.active).toBe(false);
    expect(veil.raidCount).toBe(1);
    // elapsed time going backwards (a restart seen from the HUD's side) must not start a veil by itself
    veil.update(state({ elapsedSec: 0 }));
    expect(veil.active).toBe(false);
    expect(veil.raidCount).toBe(1);
    // an explicit second raid on a no-longer-first account hands over at once
    first = false;
    input.setEnabled.mockClear();
    veil.raidStarting();
    expect(veil.raidCount).toBe(2);
    expect(veil.held).toBe(false);
    expect(veil.active).toBe(false);
    expect(input.setEnabled).not.toHaveBeenCalledWith(false);
  });

  it('a raid restarted under the veil begins a fresh count', () => {
    const { veil, state, advance } = makeVeil({ first: true });
    veil.update(state({ phase: 'pick' }));
    veil.raidStarting();
    veil.update(state());
    advance(3000);
    veil.update(state({ elapsedSec: 3 }));
    expect(veil.element.querySelector('#deploy-veil-count b')?.textContent).toBe('2');
    veil.raidStarting();
    veil.update(state());
    expect(veil.element.querySelector('#deploy-veil-count b')?.textContent).toBe(String(LOCAL_DROP_S));
    expect(veil.raidCount).toBe(2);
  });

  it('a key held through hand-over reaches Input: the veil seeds it, and never swallows keys after hand-over', () => {
    const { veil, input, dive } = makeVeil({ first: true });
    dive();
    const down = new KeyboardEvent('keydown', { code: 'KeyW', cancelable: true, bubbles: true });
    window.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true); // swallowed: Input is off, and any key skips the first-raid hold
    expect(veil.held).toBe(false);
    expect(input.setEnabled).toHaveBeenLastCalledWith(true);
    const seeded = input.holdKeys.mock.calls.at(-1)?.[0] as Set<string>;
    expect([...seeded]).toContain('KeyW');
    // after hand-over (during the fade) a keydown is not swallowed
    const after = new KeyboardEvent('keydown', { code: 'KeyA', cancelable: true, bubbles: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
    // a key released before hand-over is not seeded
    const b = makeVeil({ first: true });
    b.dive();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', bubbles: true }));
    b.advance(6000);
    b.veil.update(b.state({ elapsedSec: 6 }));
    const seeded2 = b.input.holdKeys.mock.calls.at(-1)?.[0] as Set<string> | undefined;
    expect(seeded2 ? [...seeded2] : []).not.toContain('KeyD');
  });

  it('the pause menu freezes a local count, and the count resumes after', () => {
    const { veil, state, dive, advance } = makeVeil({ first: true });
    dive();
    advance(2000);
    veil.update(state({ elapsedSec: 2 }));
    const num = () => veil.element.querySelector('#deploy-veil-count b')?.textContent;
    expect(num()).toBe('3');
    veil.update(state({ paused: true }));
    advance(20_000);
    veil.update(state({ paused: true }));
    expect(veil.held).toBe(true);
    expect(num()).toBe('3');
    veil.update(state({ paused: false }));
    expect(num()).toBe('3');
    advance(3000);
    veil.update(state({ elapsedSec: 5 }));
    expect(veil.held).toBe(false);
  });

  it('aborts and releases the hold if the raid ends while the veil is up', () => {
    const { veil, dive, state } = makeVeil();
    dive();
    expect(veil.held).toBe(true);
    veil.update(state({ phase: 'pick' }));
    expect(veil.element.hidden).toBe(true);
    expect(veil.held).toBe(false);
  });
});

describe('deploy sources', () => {
  const cssRaw = read('src/ui/deploy/deploy.css');
  const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, ''); // comments may name what the file avoids
  const files = ['src/ui/deployVeil.ts', 'src/ui/deploy/briefData.ts', 'src/ui/deploy/briefCard.ts', 'src/ui/deploy/deployModel.ts', 'src/ui/deploy/deploy.css'];

  it('has no guild wording, no ring, no backdrop-filter and no raw colour', () => {
    for (const f of files) expect(read(f).toLowerCase(), f).not.toContain('guild');
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).not.toMatch(/conic-gradient/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?)\(\s*[-+.\d]/);
    expect(read('src/ui/deployVeil.ts')).not.toMatch(/rc-ring/);
  });

  it('keeps the veil scrim at >= 90 % (AC-5) through the kit tokens', () => {
    const tokens = read('src/ui/riftcut/tokens.css');
    const centre = tokens.match(/--rc-scrim-veil:\s*rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([.\d]+)\s*\)/);
    const edge = tokens.match(/--rc-scrim-veil-edge:\s*rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([.\d]+)\s*\)/);
    expect(Number(centre?.[1])).toBeGreaterThanOrEqual(0.9);
    expect(Number(edge?.[1])).toBeGreaterThanOrEqual(Number(centre?.[1]));
    expect(css).toMatch(/--hud-scrim-veil:\s*var\(--rc-scrim-veil\)/);
  });

  it('keeps text at 12 px or more and touch controls at 44 px', () => {
    for (const m of css.matchAll(/font(?:-size)?:\s*(?:\d{3}\s+)?(\d+)px/g)) expect(Number(m[1]), m[0]).toBeGreaterThanOrEqual(12);
    expect(css).toMatch(/\.hud-veil\.touch-mode \.hud-veil__drop \{[^}]*min-height: 48px/);
    expect(css).toMatch(/\.touch-mode \.hud-brief__toggle \{[^}]*min-height: 44px/);
  });

  it('is gone from the top centre: the old strip is retired', () => {
    expect(fs.existsSync(path.resolve(here, '../src/ui/onboardingStrip.ts'))).toBe(false);
    for (const f of ['src/style.css', 'src/styleBase.css', 'src/styleOverlays.css']) expect(read(f), f).not.toContain('onboarding-strip');
  });
});

describe('Extracted / Fallen settlement (phase 7)', () => {
  const catalog = parseMetaCatalog(fs.readFileSync(path.resolve(here, '../public/poses-bundle.json'), 'utf8'));
  const report: RaidSettlementReport = {
    outcome: 'extracted', mapId: 'sunken_vault', classId: 'sword', elapsedSec: 822, kills: 3, playerKills: 0, damageDealt: 100,
    xpEarned: 620, xpBefore: 0, xpAfter: 620, levelBefore: 1, levelAfter: 2, skillPointsGained: 1,
    keptItems: [{ id: 'arming_sword', count: 1, fir: true }], safePocketItems: [{ id: 'healing_potion', count: 2 }],
    lostItems: [{ id: 'marrow_shard', count: 1 }], goldValueKept: 1350, durabilityWorn: false,
    contractUpdates: [{ title: 'Clear the vault', before: 1, after: 2, target: 3, completedNow: false }],
  };
  const mount = (r: RaidSettlementReport) => {
    document.body.replaceChildren();
    const calls = { hall: 0, opened: [] as RewardTarget[] };
    const overlay = new SettlementOverlay(document.body, { onOpenReward: t => calls.opened.push(t), onReturnToHall: () => void calls.hall++, onOpenInventory: () => undefined, onDiveAgain: () => undefined });
    overlay.render(true, r, catalog);
    return { overlay, calls };
  };

  it('SPEC-0021 AC-21/22: routes completed tasks by ID and shows the exact reward', () => {
    const targets: RewardTarget[] = [
      { kind: 'contract', cadence: 'daily', id: catalog.dailyContracts[0].id },
      { kind: 'contract', cadence: 'weekly', id: catalog.weeklyContracts[0].id },
      { kind: 'task', vendor: 'seren_vey', id: 'seren_1' },
      { kind: 'task', vendor: 'seren_vey', id: 'missing' },
      { kind: 'task', vendor: 'hob_tallow', id: 'hob_1' },
    ];
    const { overlay, calls } = mount({ ...report, contractUpdates: targets.map((destination, i) => ({
      destination, title: 'A shared title', before: 0, after: 1, target: i === 4 ? 2 : 1, completedNow: i !== 4,
    })) });
    const links = [...overlay.element.querySelectorAll<HTMLButtonElement>('[data-reward]')];
    expect(links.map(b => b.dataset.reward)).toEqual(targets.slice(0, 3).map(t => t.id));
    expect(links[0].textContent).toContain(catalog.dailyContracts[0].gold.toLocaleString('en-US') + ' g');
    expect(links[2].textContent).toMatch(/healing potion/i);
    expect(calls.opened).toEqual([]);
    links.forEach(b => b.click());
    expect(calls).toEqual({ hall: 0, opened: targets.slice(0, 3) });
  });
  it('SPEC-0021 AC-78: separates dropped stacks, worn lives and shatter scrap from protected items', () => {
    const fallen = { ...report, outcome: 'fallen' as const, lossRecorded: true };
    const lostItems = [{ id: 'marrow_shard', count: 3 }, { id: 'iron_barbute', count: 1, livesRemaining: 2, maxLives: 3 }];
    const screen = mount({ ...fallen, lostItems, shatteredItems: ['Foundry blade'], shatterGold: 37 }).overlay.element;
    const dropped = screen.querySelector('.settle-sect.lost')!.textContent!;
    expect(dropped).toContain('Dropped on death · 2');
    expect(dropped).toContain('×3');
    expect(dropped).toContain('2/3 lives');
    expect(dropped).not.toMatch(/potion|Foundry/i);
    const value = catalog.items.get('marrow_shard')!.value * 3 + catalog.items.get('iron_barbute')!.value;
    expect(screen.querySelector('.settle-stats')?.textContent).toContain(value + ' gDropped value');
    expect(screen.querySelector('.settle-scrap')?.textContent).toContain('Foundry blade+37 g in scrap');
    expect(screen.textContent).not.toContain('can omit');
    expect(mount({ ...fallen, lostItems: [] }).overlay.element.textContent).toContain('No items dropped');
    const online = mount({ ...fallen, serverResult: 'confirmed' }).overlay.element;
    expect(online.textContent).toContain('The server lists returned items only.');
    expect(online.textContent).not.toMatch(/Dropped value|Dropped on death/);
  });

  it('SPEC-0021 AC-42 distinguishes an empty loss record from proof that the kit survived', () => {
    for (const lostItems of [[], report.lostItems]) {
      const screen = mount({ ...report, outcome: 'fallen', lostItems }).overlay.element;
      expect(screen.textContent).toContain('Recorded losses');
      expect(screen.textContent).toContain('This list can omit items you found during the raid.');
      expect(screen.textContent?.includes('No losses recorded')).toBe(!lostItems.length);
      expect(screen.textContent).not.toMatch(/No unsecured gear lost|Items lost/);
      expect(screen.querySelector('.settle-stats')?.textContent).toContain('3Slain');
    }
  });

  it('SPEC-0021 AC-27: shows no payout, progress bar or loss estimate before confirmation', () => {
    for (const serverResult of ['pending', 'unconfirmed'] as const) {
      const screen = mount({ ...report, outcome: 'fallen', serverResult, lostItems: [] }).overlay.element;
      expect(screen.textContent).toContain(serverResult === 'pending' ? 'Awaiting server XP' : 'did not confirm');
      expect(screen.textContent).not.toMatch(/620|No unsecured gear lost|Items lost/);
      expect(screen.querySelector('.rc-bar')).toBeNull();
    }
  });

  it('keeps the gate selectors and says "Return to Sanctuary"', () => {
    const { overlay, calls } = mount(report);
    expect(overlay.element.id).toBe('outcome-screen');
    expect(overlay.element.classList.contains('show')).toBe(true);
    const hall = overlay.element.querySelector('#settle-hall-btn') as HTMLButtonElement;
    expect(hall.textContent).toContain('Return to Sanctuary');
    hall.click();
    expect(calls.hall).toBe(1);
    expect(overlay.element.querySelector('#settle-inv-btn')).not.toBeNull();
    expect(overlay.element.querySelector('#dive-again-btn')).not.toBeNull();
  });

  it('draws one kit banner (teal when extracted, coral when fallen), one ledger and five plates (Rivals and Damage kept), with no guild copy and no ring', () => {
    for (const outcome of ['extracted', 'fallen'] as const) {
      const { overlay } = mount({ ...report, outcome });
      const banners = overlay.element.querySelectorAll('.rc-banner');
      expect(banners).toHaveLength(1);
      expect(banners[0].classList.contains(outcome === 'extracted' ? 'rc-banner--teal' : 'rc-banner--coral')).toBe(true);
      expect(banners[0].querySelector('.rc-banner__title')?.textContent).toBe(outcome === 'extracted' ? 'Extracted' : 'Fallen');
      expect(overlay.element.querySelectorAll('.rc-ledger')).toHaveLength(1);
      const plates = [...overlay.element.querySelectorAll('.settle-stat')];
      expect(plates).toHaveLength(5);
      const label = (name: string) => plates.find((p) => p.querySelector('.rc-label')?.textContent === name)?.querySelector('.rc-num')?.textContent;
      expect(label('Rivals')).toBe(String(report.playerKills));
      expect(label('Damage')).toBe(String(Math.round(report.damageDealt)));
      expect(overlay.element.textContent?.toLowerCase()).not.toContain('guild');
      expect(overlay.element.querySelector('.rc-ring, .modal-card, .settlement-card')).toBeNull();
    }
  });

  it('lists the haul with createItemSlot tiles: kept when extracted, safe pocket and lost when fallen', () => {
    const ext = mount(report).overlay.element;
    expect(ext.querySelectorAll('.rc-tile[data-slot-v="1"]')).toHaveLength(1);
    const fell = mount({ ...report, outcome: 'fallen' }).overlay.element;
    expect(fell.querySelectorAll('.rc-tile[data-slot-v="1"]')).toHaveLength(2);
    expect(fell.querySelector('.settle-cell.is-lost')).not.toBeNull();
  });

  it('keeps the CSS to tokens, solid fills and the text and touch floors', () => {
    const css = read('src/ui/meta/settlement.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/backdrop-filter/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?)\(\s*[-+.\d]/);
    for (const m of css.matchAll(/font(?:-size)?:\s*(?:\d{3}\s+)?(\d+)px/g)) expect(Number(m[1]), m[0]).toBeGreaterThanOrEqual(12);
    expect(css).toMatch(/\.settle-screen \.rc-btn \{ min-height: 44px/);
  });
});
