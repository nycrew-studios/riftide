// @vitest-environment happy-dom
// SPEC-0018 (raid loot side panels). Phase 6 of docs/ui-riftcut-port-plan.md.
//   AC-3 Take all on F (not E), in slot order · guard over the carry limit · "Satchel full · N left in the coffer"
//   AC-4 the Safe Pocket drag preview comes from the shared contract; the client never blocks the drop
//   AC-8 every file under web/src/ui/loot and inventoryGrid.ts is under 600 lines
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChestContainerInfo, HeroInventoryInfo, ItemSlotInfo } from '../src/sim/types';
import { LootDrawer, checkSafePocketItem, type LootDrawerActions } from '../src/ui/loot/lootPanels';
import { isTakeAllKey, isTextTarget, itemMassG, leftInCofferText, planTakeAll } from '../src/ui/loot/takeAll';
import { resetRevealPulses } from '../src/ui/itemSlot';

const slot = (n: number, over: Partial<ItemSlotInfo> = {}): ItemSlotInfo => ({
  slot: n,
  itemId: n + 1,
  name: 'arming_sword',
  displayName: `Item ${n}`,
  kind: 'weapon',
  wornSlot: 'weapon',
  tier: 2,
  value: 50,
  count: 1,
  revealed: true,
  massG: 1000,
  ...over,
});
const chest = (slots: ItemSlotInfo[], over: Partial<ChestContainerInfo> = {}): ChestContainerInfo => ({ index: 1, x: 0, z: 0, opened: true, scanning: false, slots, ...over });
const inv = (over: Partial<HeroInventoryInfo> = {}): HeroInventoryInfo => ({
  worn: { weapon: 'charter_longsword' },
  wornItems: { weapon: slot(0, { name: 'charter_longsword' }) },
  bag: [],
  bagSlots: 50,
  safeSlot: 0,
  potions: 0,
  damagePermille: 1000,
  armourPermille: 1000,
  haulValue: 0,
  carriedGrams: 0,
  weightLimitGrams: 30000,
  ...over,
});
const actions = () => ({
  onTakeChestItem: vi.fn(),
  onTakeBodyItem: vi.fn(),
  onTakePileItem: vi.fn(),
  onEquipBagSlot: vi.fn(),
  onUnequipWornSlot: vi.fn(),
  onDropBagSlot: vi.fn(),
  onDropWornSlot: vi.fn(),
  onSplitBagSlot: vi.fn(),
  onMergeBagSlot: vi.fn(),
  onSortBag: vi.fn(),
  onClose: vi.fn(),
  onNotice: vi.fn(),
});
const key = (target: EventTarget, code: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent('keydown', { code, key: code.replace('Key', '').toLowerCase(), bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(ev);
  return ev;
};
const takenSlots = (a: ReturnType<typeof actions>) => a.onTakeChestItem.mock.calls.map((c) => c[1]);

describe('SPEC-0018 AC-3: the take-all planner', () => {
  it('plans every revealed slot in slot order and skips unrevealed ones', () => {
    const plan = planTakeAll([slot(3), slot(1, { revealed: false }), slot(0), slot(2)], 0, 30000);
    expect(plan.all).toEqual([0, 2, 3]);
    expect(plan.overLimit).toBe(false);
    expect(plan.totalMassG).toBe(3000);
    expect(plan.totalValue).toBe(150);
  });

  it('counts a stack as count x mass', () => {
    expect(itemMassG(slot(0, { count: 4, massG: 250 }))).toBe(1000);
  });

  it('flags over the carry limit from carriedGrams + the items mass', () => {
    expect(planTakeAll([slot(0), slot(1)], 28500, 30000).overLimit).toBe(true); // 28.5 + 2.0 > 30
    expect(planTakeAll([slot(0), slot(1)], 28000, 30000).overLimit).toBe(false); // 30.0 is at the limit, not over
  });

  it('"Take what fits" keeps slot order and lets a lighter slot after a heavy one still fit', () => {
    const plan = planTakeAll([slot(0, { massG: 4000 }), slot(1, { massG: 9000 }), slot(2, { massG: 500 })], 24000, 30000);
    expect(plan.fit).toEqual([0, 2]); // 24 + 4 = 28; 9 would cross; 28 + .5 fits
    expect(plan.all).toEqual([0, 1, 2]);
  });
});

describe('SPEC-0018 AC-3: the F key rule', () => {
  it('accepts F and rejects E, modifiers, repeats and text fields', () => {
    const base = { ctrlKey: false, metaKey: false, altKey: false, repeat: false, target: null };
    expect(isTakeAllKey({ ...base, code: 'KeyF', key: 'f' })).toBe(true);
    expect(isTakeAllKey({ ...base, code: 'KeyE', key: 'e' })).toBe(false);
    expect(isTakeAllKey({ ...base, code: 'KeyF', key: 'f', ctrlKey: true })).toBe(false);
    expect(isTakeAllKey({ ...base, code: 'KeyF', key: 'f', repeat: true })).toBe(false);
    const input = document.createElement('input');
    input.type = 'text';
    expect(isTextTarget(input)).toBe(true);
    expect(isTakeAllKey({ ...base, code: 'KeyF', key: 'f', target: input })).toBe(false);
    expect(isTextTarget(document.createElement('button'))).toBe(false);
  });
});

describe('SPEC-0018 AC-3: Take all on the open coffer', () => {
  let drawer: LootDrawer;
  let a: ReturnType<typeof actions>;
  beforeEach(() => {
    resetRevealPulses();
    a = actions();
    drawer = new LootDrawer(document.body, a as LootDrawerActions);
  });
  afterEach(() => {
    drawer.destroy();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('F sends one take per revealed slot, in slot order', () => {
    drawer.render(true, chest([slot(2), slot(0), slot(1, { revealed: false }), slot(3)]), null, null, inv(), "Warden's coffer");
    key(window, 'KeyF');
    expect(takenSlots(a)).toEqual([0, 2, 3]);
  });

  it('E sends no take (E is an ability)', () => {
    drawer.render(true, chest([slot(0), slot(1)]), null, null, inv());
    key(window, 'KeyE');
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
  });

  it('F inside a text field sends no take', () => {
    drawer.render(true, chest([slot(0)]), null, null, inv());
    const input = document.createElement('input');
    input.type = 'text';
    document.body.append(input);
    key(input, 'KeyF');
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
  });

  it('F with the panels closed or only the satchel open sends no take', () => {
    drawer.render(false, chest([slot(0)]), null, null, inv());
    key(window, 'KeyF');
    drawer.render(true, null, null, null, inv()); // pack-only view
    key(window, 'KeyF');
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
  });

  it('F does nothing while the coffer is being searched; the button reads "Searching…" and is disabled', () => {
    drawer.render(true, chest([slot(0), slot(1, { revealed: false })], { scanning: true, scanningSlot: 1 }), null, null, inv());
    key(window, 'KeyF');
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
    const btn = drawer.element.querySelector<HTMLButtonElement>('#loot-take-all-btn')!;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toContain('Searching…');
  });

  it('shows a skeleton row with a dim ? for each unrevealed slot and no scan-progress element', () => {
    drawer.render(true, chest([slot(0), slot(1, { revealed: false }), slot(2, { revealed: false })], { scanning: true, scanningSlot: 1 }), null, null, inv());
    expect(drawer.element.querySelectorAll('.loot-coffer .loot-skel')).toHaveLength(2);
    expect(drawer.element.querySelectorAll('.loot-coffer .rc-row:not(.loot-skel)')).toHaveLength(1);
    expect(drawer.element.querySelector('[class*="scan-progress"]')).toBeNull();
  });

  it('over the carry limit it asks first and sends nothing until a choice', () => {
    const heavy = [slot(0, { massG: 6000 }), slot(1, { massG: 6000 }), slot(2, { massG: 500 })];
    drawer.render(true, chest(heavy), null, null, inv({ carriedGrams: 20000 }));
    key(window, 'KeyF');
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
    const guard = drawer.element.querySelector('.loot-guard')!;
    expect(guard).not.toBeNull();
    expect(guard.getAttribute('role')).toBe('alertdialog');
    const labels = [...guard.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Take what fits', 'Take all anyway', 'Cancel']);
  });

  it('Take what fits sends the slots that fit, in slot order; Cancel sends nothing; Take all anyway sends everything', () => {
    const heavy = [slot(0, { massG: 6000 }), slot(1, { massG: 6000 }), slot(2, { massG: 500 })];
    const open = () => {
      drawer.render(true, chest(heavy), null, null, inv({ carriedGrams: 20000 }));
      key(window, 'KeyF');
    };
    open();
    drawer.element.querySelector<HTMLElement>('[data-act="guard-cancel"]')!.click();
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
    expect(drawer.element.querySelector('.loot-guard')).toBeNull();

    open();
    drawer.element.querySelector<HTMLElement>('[data-act="take-fit"]')!.click();
    expect(takenSlots(a)).toEqual([0, 2]); // 20 + 6 = 26 fits; + 6 = 32 crosses 30, so slot 1 is skipped; + 0.5 fits
    a.onTakeChestItem.mockClear();

    open();
    drawer.element.querySelector<HTMLElement>('[data-act="take-anyway"]')!.click();
    expect(takenSlots(a)).toEqual([0, 1, 2]);
  });

  it('after a Take all that only partly fit, the Take all button gets "Satchel full · N left in the coffer"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    const slots = [slot(0), slot(1), slot(2)];
    drawer.render(true, chest(slots), null, null, inv());
    key(window, 'KeyF');
    expect(takenSlots(a)).toEqual([0, 1, 2]);
    vi.advanceTimersByTime(600);
    // The sim took slot 0 only; two revealed slots are still in the coffer.
    drawer.render(true, chest([slot(1), slot(2)]), null, null, inv());
    expect(a.onNotice).toHaveBeenCalledTimes(1);
    const [anchor, text] = a.onNotice.mock.calls[0];
    expect((anchor as HTMLElement).id).toBe('loot-take-all-btn');
    expect(text).toBe('Satchel full · 2 left in the coffer');
    expect(leftInCofferText(1)).toBe('Satchel full · 1 left in the coffer');
  });

  it('raises no notice when the coffer is empty after Take all', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    drawer.render(true, chest([slot(0)]), null, null, inv());
    key(window, 'KeyF');
    vi.advanceTimersByTime(600);
    drawer.render(true, chest([]), null, null, inv());
    expect(a.onNotice).not.toHaveBeenCalled();
  });
});

describe('SPEC-0018 AC-4: the client previews the Safe Pocket rule and never blocks the drop', () => {
  it('the preview comes from the shared contract', () => {
    expect(checkSafePocketItem({ kind: 'weapon' }).allowed).toBe(false);
    expect(checkSafePocketItem({ kind: 'armour' }).allowed).toBe(false);
    expect(checkSafePocketItem({ kind: 'valuable' }).allowed).toBe(true);
    expect(checkSafePocketItem(null).allowed).toBe(true);
  });
});

describe('SPEC-0018 AC-8: file sizes', () => {
  const SRC = path.resolve(__dirname, '../src/ui');
  it('keeps every file under web/src/ui/loot, and inventoryGrid.ts, under 600 lines', () => {
    const files = [...fs.readdirSync(path.join(SRC, 'loot')).map((f) => path.join(SRC, 'loot', f)), path.join(SRC, 'inventoryGrid.ts')];
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(fs.readFileSync(f, 'utf8').split('\n').length, f).toBeLessThan(600);
  });

  it('has removed the old drawer, the scan progress bar and the client-side Safe Pocket banner', () => {
    expect(fs.existsSync(path.join(SRC, 'lootDrawer.ts'))).toBe(false);
    expect(fs.existsSync(path.join(SRC, 'lootDrawerParts.ts'))).toBe(false);
    const ui = fs.readdirSync(path.join(SRC, 'loot')).map((f) => fs.readFileSync(path.join(SRC, 'loot', f), 'utf8')).join('\n');
    expect(ui).not.toMatch(/scan-progress|safe-pocket-reject/);
  });
});
