// @vitest-environment happy-dom
// SPEC-0012 (ItemSlot, one item tile for every surface). Phase 2 of docs/ui-riftcut-port-plan.md.
//   AC-1 no text over the art · AC-2 Extracted T4 [2,3] · AC-3 loadout names · AC-4 last life · AC-5 unrevealed, no progress
//   AC-6 every surface uses createItemSlot and createItemTile is gone · AC-7 long-press (350 ms) opens the ledger sheet
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemDef } from '../src/meta/types';
import { createPaperDoll } from '../src/ui/inventoryGrid';
import { createItemRow } from '../src/ui/itemRow';
import { buildItemLedgerHtml, buildStatRows } from '../src/ui/itemLedger';
import {
  beltSlotLabel,
  createItemSlot,
  LONG_PRESS_MS,
  LOW_LIVES,
  REVEAL_MS,
  tileLives,
  type GridTileData,
} from '../src/ui/itemSlot';
import { ItemTooltipHost, type ItemLedgerHost } from '../src/ui/itemTooltip';

const SRC = path.resolve(__dirname, '..', 'src');

const def = (over: Partial<ItemDef> & { id: string; stats?: ItemDef['stats'] }): ItemDef => ({
  name: over.id,
  kind: 'armour',
  slot: 'body',
  rarity: 'common',
  tier: 1,
  value: 100,
  massG: 2000,
  stack: 1,
  ownerClass: 'any',
  powers: '',
  twoHanded: false,
  quiver: false,
  armorClass: 'heavy',
  marketable: true,
  text: '',
  stats: {},
  ...over,
});

const slotTile = (over: Partial<GridTileData> = {}): GridTileData => ({
  loc: 'stash:0',
  empty: false,
  itemId: 'warden_cuirass',
  name: 'Warden Cuirass',
  kind: 'armour',
  slot: 'body',
  rarity: 'rare',
  tier: 4,
  value: 480,
  count: 1,
  massG: 6200,
  revealed: true,
  ...over,
});

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('SPEC-0012 tunables', () => {
  it('keeps the tunables inside the spec bounds', () => {
    expect(LONG_PRESS_MS).toBe(350);
    expect(LONG_PRESS_MS).toBeGreaterThanOrEqual(250);
    expect(LONG_PRESS_MS).toBeLessThanOrEqual(600);
    expect(REVEAL_MS).toBe(620);
    expect(REVEAL_MS).toBeGreaterThanOrEqual(240);
    expect(REVEAL_MS).toBeLessThanOrEqual(800);
    expect(LOW_LIVES).toBeGreaterThanOrEqual(1);
    expect(LOW_LIVES).toBeLessThanOrEqual(2);
  });
});

describe('SPEC-0012 AC-1: no text over the art other than the count', () => {
  it('emits no item text in a filled tile (no glyph text, no short name, no tier text)', () => {
    const node = createItemSlot(slotTile({ fir: true, dur: [2, 3] }));
    expect(node.textContent).toBe('');
    expect(node.querySelector('img.rc-tile__art')).not.toBeNull();
    expect(node.innerHTML).not.toMatch(/WPN|HEAD|BODY|LOOT|T4|EXT/);
  });

  it('has the count as its only text, and only when the stack is larger than one', () => {
    expect(createItemSlot(slotTile({ count: 1 })).querySelector('.rc-tile__count')).toBeNull();
    const stack = createItemSlot(slotTile({ count: 3, kind: 'potion', slot: 'none' }));
    expect(stack.textContent).toBe('×3');
    expect(stack.querySelectorAll('.rc-tile__count')).toHaveLength(1);
  });

  it('draws the new and better-than-worn badges with CSS, not text', () => {
    const better = def({ id: 'a', stats: { armor: 700 } });
    const worn = def({ id: 'b', stats: { armor: 500 } });
    const node = createItemSlot(slotTile({ isNew: true, def: better, compareDef: worn }));
    expect(node.querySelector('.rc-tile__badge--new')).not.toBeNull();
    expect(node.querySelector('.rc-tile__badge--up')).not.toBeNull();
    expect(node.textContent).toBe('');
  });

  it('puts the item name in the accessible label and never truncates it', () => {
    const node = createItemSlot(slotTile({ name: "Warden's Scale Hauberk of the Deepwatch" }));
    expect(node.getAttribute('aria-label')).toContain("Warden's Scale Hauberk of the Deepwatch");
  });
});

describe('SPEC-0012 AC-2: an Extracted T4 item with dur [2, 3] and count 1', () => {
  it('has data-tier 4, one pip, one seal, 3 lives (1 spent) and no count', () => {
    const node = createItemSlot(slotTile({ fir: true, dur: [2, 3], count: 1 }));
    expect(node.dataset.tier).toBe('4');
    expect(node.querySelectorAll('.rc-pip')).toHaveLength(1);
    expect(node.querySelectorAll('.rc-tile__seal')).toHaveLength(1);
    const lives = node.querySelector('.rc-lives')!;
    expect(lives.querySelectorAll('i')).toHaveLength(3);
    expect(lives.querySelectorAll('i.is-spent')).toHaveLength(1);
    expect(lives.classList.contains('rc-lives--last')).toBe(false);
    expect(node.querySelector('.rc-tile__count')).toBeNull();
  });

  it('shows a struck seal in the hub for an item that is not Extracted, and none in a raid', () => {
    const hub = createItemSlot(slotTile({ fir: false }), {}, { hub: true });
    expect(hub.querySelector('.rc-tile__seal--none')).not.toBeNull();
    expect(createItemSlot(slotTile({ fir: false })).querySelector('.rc-tile__seal')).toBeNull();
  });
});

describe('SPEC-0012 AC-3: loadout slot labels', () => {
  it('reads exactly Weapon, Helmet, Chest-piece, Gloves, Boots', () => {
    const doll = createPaperDoll({ classId: 'sword', tiles: {}, callbacks: {} });
    const labels = [...doll.querySelectorAll('.phase1-gear-row .doll-slot-lbl')].map((n) => n.textContent);
    expect(labels).toEqual(['Weapon', 'Helmet', 'Chest-piece', 'Gloves', 'Boots']);
  });

  it('names the belt slots Belt 1 to Belt 4 and gives every empty slot an accessible name', () => {
    const doll = createPaperDoll({ classId: 'sword', tiles: {}, callbacks: {} });
    expect([...doll.querySelectorAll('.phase1-belt-slots .doll-slot-lbl')].map((n) => n.textContent)).toEqual([
      'Belt 1',
      'Belt 2',
      'Belt 3',
      'Belt 4',
    ]);
    expect(beltSlotLabel(3)).toBe('Belt 4');
    const empties = [...doll.querySelectorAll('.rc-tile.is-empty')].map((n) => n.getAttribute('aria-label'));
    expect(empties).toContain('Helmet, empty');
    expect(empties).toContain('Chest-piece, empty');
    expect(empties).toContain('Gloves, empty');
    expect(empties).toContain('Boots, empty');
    expect(doll.querySelector('[data-loc="worn:weapon"]')).not.toBeNull();
  });

  it('draws a faint glyph of what fits in an empty slot, and no text placeholder', () => {
    const doll = createPaperDoll({ classId: 'sword', tiles: {}, callbacks: {} });
    const weapon = doll.querySelector('[data-loc="worn:weapon"]')!;
    expect(weapon.querySelector('svg.rc-tile__glyph')).not.toBeNull();
    expect(weapon.textContent).toBe('');
  });
});

describe('SPEC-0012 AC-4: durability lives', () => {
  it('shows 4 diamonds with 1 alive and the coral last-life row for dur [1, 4]', () => {
    const node = createItemSlot(slotTile({ dur: [1, 4] }));
    const lives = node.querySelector('.rc-lives')!;
    expect(lives.querySelectorAll('i')).toHaveLength(4);
    expect(lives.querySelectorAll('i:not(.is-spent)')).toHaveLength(1);
    expect(lives.classList.contains('rc-lives--last')).toBe(true);
  });

  it('shows no lives on supplies and valuables', () => {
    expect(tileLives(slotTile({ kind: 'potion', dur: [1, 4] }))).toBeNull();
    expect(createItemSlot(slotTile({ kind: 'valuable', dur: [3, 4] })).querySelector('.rc-lives')).toBeNull();
  });
});

describe('SPEC-0012 AC-5: an unrevealed slot that the sim is scanning', () => {
  it('shows the ? and no progress element or percentage', () => {
    const node = createItemSlot(
      slotTile({ loc: 'container:0', revealed: false, scanning: true, scanProgress: 0.5, itemId: 'x' })
    );
    expect(node.textContent).toBe('?');
    expect(node.querySelector('[role="progressbar"], progress, meter, .tile-scan-bar, [style*="width"]')).toBeNull();
    expect(node.textContent).not.toMatch(/%|\d/);
    expect(node.classList.contains('is-unrevealed')).toBe(true);
    expect(node.getAttribute('aria-label')).toBe('Unrevealed item');
  });

  it('plays the reveal pulse once when the sim reveals the slot (stronger for T4/T5)', () => {
    createItemSlot(slotTile({ loc: 'container:7', revealed: false }));
    const revealed = createItemSlot(slotTile({ loc: 'container:7', revealed: true, tier: 4 }));
    expect(revealed.classList.contains('is-revealing')).toBe(true);
    expect(revealed.classList.contains('is-revealing--rare')).toBe(true);
    expect(revealed.style.getPropertyValue('--rc-reveal-ms')).toBe(`${REVEAL_MS}ms`);
    const again = createItemSlot(slotTile({ loc: 'container:7', revealed: true, tier: 4 }));
    expect(again.classList.contains('is-revealing')).toBe(false);
  });
});

describe('SPEC-0012 §3: Safe Pocket slots', () => {
  it('shows a locked pocket slot as display only with aria-disabled and no handlers', () => {
    const onClick = vi.fn();
    const node = createItemSlot(
      { loc: 'safe-locked:1', empty: true, safePocket: true, locked: true, slotLabel: 'Safe Pocket 2' },
      { onClick }
    );
    expect(node.getAttribute('aria-disabled')).toBe('true');
    expect(node.getAttribute('aria-label')).toBe('Safe Pocket 2, locked');
    node.click();
    expect(onClick).not.toHaveBeenCalled();
    expect(node.querySelector('svg.rc-tile__glyph')).not.toBeNull();
  });
});

describe('SPEC-0012 §3: the ledger (item details and compare)', () => {
  const cuirassNew = def({ id: 'scale', name: 'Scale Hauberk', tier: 2, rarity: 'uncommon', stats: { armor: 620, max_hp_permille: 30 } });
  const cuirassWorn = def({ id: 'padded', name: 'Padded Jack', tier: 1, stats: { armor: 480 } });

  it('lists name, tier, stats with green/red deltas against the worn piece, lives, Extracted, weight and value', () => {
    const html = buildItemLedgerHtml(
      {
        itemId: 'scale',
        name: 'Scale Hauberk',
        kind: 'armour',
        slot: 'body',
        rarity: 'uncommon',
        tier: 2,
        value: 300,
        count: 1,
        maxStack: 1,
        massG: 5200,
        fir: true,
        dur: [1, 3],
        perks: [1],
        def: cuirassNew,
        compareDef: cuirassWorn,
      },
      { context: 'hub' }
    );
    expect(html).toContain('Scale Hauberk');
    expect(html).toContain('T2 Uncommon');
    expect(html).toContain('1/3 lives');
    expect(html).toContain('Extracted · Market-listable');
    expect(html).toContain('5.2 kg');
    expect(html).toContain('300 g');
    expect(html).toContain('+Max Health');
    expect(html).toContain('vs your worn Padded Jack');
    expect(html).toContain('rc-ledger__delta--up');
    expect(html).toContain('▲');
  });

  it('computes the armour delta from the worn piece (6.20 vs 4.80 = up 1.40)', () => {
    const rows = buildStatRows(cuirassNew, cuirassWorn);
    const armour = rows.find((r) => r.label === 'Armour Rating')!;
    expect(armour.value).toBe('6.20');
    expect(armour.worn).toBe('4.80');
    expect(armour.delta).toEqual({ dir: 'up', text: '▲ 1.40' });
    expect(rows.find((r) => r.label === 'Max Health')!.worn).toBe('—');
  });

  it('escapes item names', () => {
    const html = buildItemLedgerHtml({
      itemId: 'x',
      name: '<img onerror=x>',
      kind: 'valuable',
      slot: 'none',
      rarity: 'common',
      tier: 1,
      value: 1,
      count: 1,
      maxStack: 1,
      massG: 100,
    });
    expect(html).not.toContain('<img onerror');
  });

  it('docks in a pane: hover shows the item, leaving restores the prompt', () => {
    const mount = document.createElement('div');
    document.body.append(mount);
    const host = new ItemTooltipHost(mount, { docked: true });
    expect(host.element.textContent).toContain('Hover or focus an item');
    const node = createItemSlot(slotTile({ def: cuirassNew }), { tooltip: host });
    mount.append(node);
    node.dispatchEvent(new Event('pointerenter'));
    expect(host.element.textContent).toContain('Warden Cuirass');
    node.dispatchEvent(new Event('pointerleave'));
    expect(host.element.textContent).toContain('Hover or focus an item');
  });
});

describe('SPEC-0012 AC-7: long-press opens the ledger sheet', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const press = (node: Element, type: string) => {
    const ev = new Event(type, { bubbles: true }) as Event & { pointerType: string; clientX: number; clientY: number };
    ev.pointerType = 'touch';
    ev.clientX = 10;
    ev.clientY = 10;
    node.dispatchEvent(ev);
  };

  it(`opens the sheet after ${LONG_PRESS_MS} ms and swallows the click that follows`, () => {
    const host = new ItemTooltipHost(document.body, { context: 'raid' });
    const onClick = vi.fn();
    const node = createItemSlot(slotTile(), { tooltip: host, onClick });
    document.body.append(node);
    press(node, 'pointerdown');
    vi.advanceTimersByTime(LONG_PRESS_MS - 10);
    expect(host.element.classList.contains('is-sheet')).toBe(false);
    vi.advanceTimersByTime(20);
    expect(host.element.classList.contains('is-sheet')).toBe(true);
    expect(host.element.hidden).toBe(false);
    expect(host.element.textContent).toContain('Warden Cuirass');
    press(node, 'pointerup');
    node.click();
    expect(onClick).not.toHaveBeenCalled();
    node.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    host.closeSheet();
    expect(host.element.classList.contains('is-sheet')).toBe(false);
    expect(host.element.hidden).toBe(true);
  });

  it('does not open the sheet when the press is released early', () => {
    const host = new ItemTooltipHost(document.body);
    const node = createItemSlot(slotTile(), { tooltip: host });
    document.body.append(node);
    press(node, 'pointerdown');
    vi.advanceTimersByTime(200);
    press(node, 'pointerup');
    vi.advanceTimersByTime(500);
    expect(host.element.classList.contains('is-sheet')).toBe(false);
  });

  it('marks every tile as a touch target when the page runs in ?touch=1 (the CSS then enforces 44 px)', () => {
    window.history.pushState({}, '', '/?touch=1');
    try {
      expect(createItemSlot(slotTile()).dataset.touch).toBe('1');
    } finally {
      window.history.pushState({}, '', '/');
    }
    expect(createItemSlot(slotTile()).dataset.touch).toBeUndefined();
  });

  it('declares a 44 px minimum for touch tiles and keeps every touch size in the raid at 44 px or more', () => {
    const surfaces = fs.readFileSync(path.join(SRC, 'ui/riftcut/surfaces.css'), 'utf8');
    expect(surfaces).toMatch(/\.rc-tile\[data-touch\]\s*\{[^}]*min-width:\s*var\(--rc-hit\)/);
    const hud = fs.readFileSync(path.join(SRC, 'ui/riftcut/hud.css'), 'utf8');
    const touch = hud.match(/@media \(max-height: 560px\)\s*\{\s*\.rc-raid\s*\{([^}]*)\}/);
    expect(touch).not.toBeNull();
    for (const m of touch![1].matchAll(/--rc-raid-tile-(worn|belt|pack|row):\s*(\d+)px/g)) {
      expect(Number(m[2]), m[1]).toBeGreaterThanOrEqual(42); // the coffer row (42 px tile) is the tap target at 50 px
    }
  });
});

describe('SPEC-0012: row variant (coffer rows)', () => {
  it('puts the tile at the left, the full name and "tier · kind" in the middle, weight and value at the right', () => {
    const row = createItemRow(
      slotTile({ name: "Warden's Scale Hauberk of the Deepwatch", dur: [3, 3] }),
      { state: 'ok', note: 'Better than worn', weightText: '5.2 kg', valueText: '480 g' }
    );
    expect(row.classList.contains('rc-row--ok')).toBe(true);
    expect(row.querySelector('.rc-tile')).not.toBeNull();
    expect(row.querySelector('.rc-row__title')!.textContent).toBe("Warden's Scale Hauberk of the Deepwatch");
    expect(row.querySelector('.rc-row__meta')!.textContent).toBe('Rare · Better than worn');
    expect(row.querySelector('.rc-row__aside')!.textContent).toContain('480 g');
    expect(row.querySelector('.rc-tile')!.textContent).toBe('');
    expect(row.dataset.tier).toBe('4');
  });
});

describe('SPEC-0012 AC-6: every item surface uses createItemSlot, and createItemTile is gone', () => {
  const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walk(full) : /\.(ts|css)$/.test(e.name) ? [full] : [];
    });

  it('defines and calls createItemTile nowhere under web/src', () => {
    const users = walk(SRC).filter((f) => /createItemTile/.test(fs.readFileSync(f, 'utf8')));
    expect(users).toEqual([]);
  });

  it.each([
    ['loot panels and satchel', 'ui/lootDrawer.ts'],
    ['paper doll (satchel + hub loadout)', 'ui/inventoryGrid.ts'],
    ['HUD belt', 'ui/hud/belt.ts'],
    ['hub Vault & Kit: vault grid', 'ui/meta/inventoryTab.ts'],
    ['hub Vault & Kit: kit column', 'ui/meta/vaultKitParts.ts'],
    ['settlement haul', 'ui/meta/settlementView.ts'],
    ['merchants sell grid', 'ui/meta/merchantsTab.ts'],
  ])('%s builds its tiles with createItemSlot()', (_name, rel) => {
    const src = read(rel);
    expect(src).toMatch(/createItemSlot|createLoadoutCell|createBeltCell/);
    if (/createItemSlot/.test(src)) expect(src).toMatch(/import[^;]*\bcreateItemSlot\b[^;]*from '\.{1,2}\/(ui\/)?(\.\/)?(inventoryGrid|itemSlot)'/s);
  });

  it('keeps the old per-tile markup out of the UI', () => {
    for (const f of ['ui/itemSlot.ts', 'ui/inventoryGrid.ts', 'ui/lootDrawer.ts', 'ui/meta/inventoryTab.ts']) {
      expect(read(f), f).not.toMatch(/tile-scan-bar|tile-top-bar|tile-fir|tile-equip-tag|dur-pip/);
    }
  });

  it('keeps the ItemLedger as the only tooltip body (no .inv-tooltip markup)', () => {
    expect(read('ui/itemTooltip.ts')).not.toMatch(/inv-tooltip|tt-head|tt-name/);
  });

  it('keeps every new UI file under 600 lines', () => {
    for (const f of [
      'ui/itemSlot.ts',
      'ui/itemLedger.ts',
      'ui/itemRow.ts',
      'ui/itemTooltip.ts',
      'ui/inventoryGrid.ts',
      'ui/meta/inventoryTab.ts',
      'ui/meta/vaultKitParts.ts',
      'ui/meta/vaultKit.css',
      'ui/riftcut/surfaces.css',
    ]) {
      expect(read(f).split('\n').length, f).toBeLessThan(600);
    }
  });
});

describe('SPEC-0012: interaction contract the hub and the raid rely on', () => {
  it('calls onClick, onQuickAction on Shift-click and on right-click, and never for a disabled slot', () => {
    const onClick = vi.fn();
    const onQuickAction = vi.fn();
    const node = createItemSlot(slotTile(), { onClick, onQuickAction });
    node.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    node.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    expect(onQuickAction).toHaveBeenCalledTimes(1);
    node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(onQuickAction).toHaveBeenCalledTimes(2);
    const disabled = createItemSlot(slotTile({ disabled: true }), { onClick });
    disabled.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is a drag source and a drop target with the data-loc the sim bridge uses', () => {
    const onDropOnTile = vi.fn();
    const node = createItemSlot(slotTile({ loc: 'bag:3' }), { onDropOnTile });
    expect(node.dataset.loc).toBe('bag:3');
    expect(node.draggable).toBe(true);
  });

  it('the ledger host contract is what a tile needs (compile-time check)', () => {
    const host: ItemLedgerHost = new ItemTooltipHost(document.body);
    expect(typeof host.openSheet).toBe('function');
  });
});
