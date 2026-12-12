// SPEC-0015 AC-1, AC-2, AC-3: the hub tab model. Pure module, no DOM.
import { describe, expect, it } from 'vitest';
import type { MetaTabId } from '../src/meta/types';
import { HUB_TABS, hubBadges, normalizeMetaTab, tabOfTarget, type HubBadgeSnapshot } from '../src/ui/meta/hubNav';

describe('SPEC-0015 AC-1: HUB_TABS', () => {
  it('lists the eight tabs in the decided order', () => {
    expect(HUB_TABS.map((t) => t.id)).toEqual([
      'dive',
      'inventory',
      'class',
      'sanctuary',
      'merchants',
      'market',
      'store',
      'settings',
    ]);
    expect(HUB_TABS.map((t) => t.label)).toEqual([
      'Dive',
      'Vault & Kit',
      'Class',
      'Sanctuary',
      'Merchants',
      'Market',
      'Store',
      'Settings',
    ]);
  });

  it('gives every tab a label, a short label and an icon, and none says guild, Locker or skill', () => {
    for (const t of HUB_TABS) {
      expect(t.label.length).toBeGreaterThan(0);
      expect(t.short.length).toBeGreaterThan(0);
      expect(t.icon.length).toBeGreaterThan(0);
      for (const text of [t.id, t.label, t.short]) {
        expect(text).not.toMatch(/guild|locker|skill/i);
      }
    }
  });

  it('keeps short labels short enough for the 844 px touch row', () => {
    expect(HUB_TABS.map((t) => t.short)).toEqual([
      'Dive',
      'Vault',
      'Class',
      'Sanctum',
      'Traders',
      'Market',
      'Store',
      'Settings',
    ]);
    for (const t of HUB_TABS) expect(t.short.length).toBeLessThanOrEqual(t.label.length);
  });
});

describe('SPEC-0015 AC-2: normalizeMetaTab', () => {
  it('maps the old ids to the current ones', () => {
    expect(normalizeMetaTab('hall')).toBe('dive');
    expect(normalizeMetaTab('skills')).toBe('sanctuary');
    expect(normalizeMetaTab('skins')).toBe('class');
  });

  it('keeps every current id as it is', () => {
    for (const t of HUB_TABS) expect(normalizeMetaTab(t.id)).toBe(t.id);
  });

  it('sends an unknown, empty or inherited key to dive', () => {
    expect(normalizeMetaTab('nope')).toBe('dive');
    expect(normalizeMetaTab('')).toBe('dive');
    expect(normalizeMetaTab(undefined)).toBe('dive');
    expect(normalizeMetaTab('toString')).toBe('dive');
  });

  it('reads the tab of a deep-link target, string or object', () => {
    expect(tabOfTarget('skills')).toBe('sanctuary');
    expect(tabOfTarget({ tab: 'skins', classId: 'archer' })).toBe('class');
    expect(tabOfTarget({ tab: 'dive', step: 'party', sub: 'kit' })).toBe('dive');
  });
});

describe('SPEC-0015 AC-3: hubBadges', () => {
  const NOW = 1_000_000;
  const contract = (completed: boolean, claimed: boolean) => ({ completed, claimed }) as never;
  const snapshot = (over: Partial<{ contracts: unknown[]; tasks: Record<string, unknown[]>; scout: unknown; mailbox: number }> = {}): HubBadgeSnapshot =>
    ({
      contracts: over.contracts ?? [],
      tasks: over.tasks ?? {},
      market: { mailbox: Array.from({ length: over.mailbox ?? 0 }, () => ({})) },
      save: { scoutDispatch: over.scout },
    }) as unknown as HubBadgeSnapshot;

  it('counts 2 unclaimed done contracts, a finished scout mission and 3 mailbox entries', () => {
    const snap = snapshot({
      contracts: [contract(true, false), contract(true, false), contract(true, true), contract(false, false)],
      scout: { active: true, durationHours: 2, completesAtMs: NOW - 1 },
      mailbox: 3,
    });
    const badges = hubBadges(snap, NOW);
    expect(badges.dive).toBe(2);
    expect(badges.sanctuary).toBe(1);
    expect(badges.market).toBe(3);
    const others: MetaTabId[] = ['inventory', 'class', 'merchants', 'store', 'settings'];
    for (const id of others) expect(badges[id]).toBe(0);
  });

  it('SPEC-0021 AC-23 counts unclaimed completed tasks across vendors separately from Dive contracts', () => {
    const badges = hubBadges(snapshot({ tasks: {
      hob_tallow: [contract(true, false), contract(false, false)],
      seren_vey: [contract(true, true), contract(true, false)],
    } }), NOW);
    expect(badges.merchants).toBe(2);
    const automatic = hubBadges({ ...snapshot({ tasks: {
      seren_vey: [{ completed: true, claimed: false }],
    } }), mode: 'online' }, NOW);
    expect(automatic.merchants).toBe(0);
    expect(badges.dive).toBe(0);
  });

  it('shows no Sanctuary badge while the mission still runs, or when none is active', () => {
    expect(hubBadges(snapshot({ scout: { active: true, durationHours: 8, completesAtMs: NOW + 1 } }), NOW).sanctuary).toBe(0);
    expect(hubBadges(snapshot({ scout: { active: false, durationHours: 2, completesAtMs: NOW - 5 } }), NOW).sanctuary).toBe(0);
    expect(hubBadges(snapshot(), NOW).sanctuary).toBe(0);
  });

  it('returns 0 for every tab on an empty snapshot', () => {
    const badges = hubBadges(snapshot(), NOW);
    expect(Object.values(badges).every((n) => n === 0)).toBe(true);
    expect(Object.keys(badges)).toEqual(HUB_TABS.map((t) => t.id));
  });
});
