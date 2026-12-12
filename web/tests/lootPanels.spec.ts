// @vitest-environment happy-dom
// SPEC-0018 (raid loot side panels). Phase 6 of docs/ui-riftcut-port-plan.md.
//   AC-3 Take all on F (not E), in slot order · guard over the carry limit · "Satchel full · N left in the coffer"
//   AC-4 the Safe Pocket drag preview comes from the shared contract; the client never blocks the drop
//   AC-8 every file under web/src/ui/loot and inventoryGrid.ts is under 600 lines
//   Phase 6 review: drops send their target slot, the event-driven "Satchel full" summary, toast re-anchoring, focus and Esc,
//   double-click never drops, Take all on the interact binding.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EV, RAID_OP, RAID_PLACE, WORN_SLOT, type BodyContainerInfo, type ChestContainerInfo, type HeroInventoryInfo, type ItemSlotInfo, type SimEvent } from '../src/sim/types';
import { ITEM_REFUSAL } from '../src/sim/refusalCodes';
import { RefusalToasts } from '../src/ui/hud/refusalToast';
import { RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { BELT_WRONG_SLOT_TEXT, ITEM_REFUSAL_TEXT } from '../src/ui/hud/refusalReasons';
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
    expect(isTakeAllKey({ ...base, code: 'KeyF' })).toBe(true);
    expect(isTakeAllKey({ ...base, code: 'KeyE' })).toBe(false);
    expect(isTakeAllKey({ ...base, code: 'KeyF', ctrlKey: true })).toBe(false);
    expect(isTakeAllKey({ ...base, code: 'KeyF', repeat: true })).toBe(false);
    const input = document.createElement('input');
    input.type = 'text';
    expect(isTextTarget(input)).toBe(true);
    expect(isTakeAllKey({ ...base, code: 'KeyF', target: input })).toBe(false);
    expect(isTextTarget(document.createElement('button'))).toBe(false);
  });

  it('follows the interact binding by ev.code: rebound to G, F is free and G is Take all (review finding 7)', () => {
    const base = { ctrlKey: false, metaKey: false, altKey: false, repeat: false, target: null };
    expect(isTakeAllKey({ ...base, code: 'KeyG' }, 'KeyG')).toBe(true);
    expect(isTakeAllKey({ ...base, code: 'KeyF' }, 'KeyG')).toBe(false);
    const a = actions();
    const d = new LootDrawer(document.body, { ...a, interactCode: () => 'KeyG' } as LootDrawerActions);
    d.render(true, chest([slot(0)]), null, null, inv());
    const f = key(window, 'KeyF');
    expect(f.defaultPrevented, 'F is not blocked when interact is rebound').toBe(false);
    expect(a.onTakeChestItem).not.toHaveBeenCalled();
    key(window, 'KeyG');
    expect(a.onTakeChestItem).toHaveBeenCalledTimes(1);
    d.destroy();
    document.body.replaceChildren();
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

  it('SPEC-0021 AC-14 distinguishes a stopped search from an empty chest and a partial reveal', () => {
    const hidden = slot(0, { revealed: false });
    const button = () => drawer.element.querySelector<HTMLButtonElement>('#loot-take-all-btn');
    drawer.render(true, chest([hidden]), null, null, inv());
    expect(button()?.disabled).toBe(true);
    expect(button()?.textContent).toContain('Close and reopen to continue');
    expect(button()?.querySelector('.loot-takeall__key')).toBeNull();
    key(window, 'KeyF');
    expect(takenSlots(a)).toEqual([]);
    drawer.render(true, chest([hidden, slot(1)]), null, null, inv());
    expect(button()?.textContent).toContain('Take revealed items');
    expect(button()?.disabled).toBe(false);
    drawer.render(true, chest([]), null, null, inv());
    expect(button()).toBeNull();
    expect(drawer.element.textContent).toContain('The chest is empty');
  });

  it('SPEC-0021 AC-14 updates the visible shortcut when the interact key changes', () => {
    drawer.destroy();
    let code = 'KeyF';
    drawer = new LootDrawer(document.body, { ...a, interactCode: () => code } as LootDrawerActions);
    for (code of ['KeyF', 'KeyG']) {
      drawer.render(true, chest([slot(0)]), null, null, inv());
      expect(drawer.element.querySelector('.loot-takeall__key')?.textContent).toBe(code.slice(-1));
    }
    key(window, 'KeyF');
    expect(takenSlots(a)).toEqual([]);
    key(window, 'KeyG');
    expect(takenSlots(a)).toEqual([0]);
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

  it('after a REFUSE_FULL of the batch, Take all gets "Satchel full · N left in the coffer", N = the batch slots still there', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    drawer.render(true, chest([slot(0), slot(1), slot(2)]), null, null, inv());
    key(window, 'KeyF');
    expect(takenSlots(a)).toEqual([0, 1, 2]);
    // Online the answers come a round trip later (well past the old 500 ms): the batch still collects them.
    vi.advanceTimersByTime(1200);
    expect(drawer.absorbTakeRefusal(ITEM_REFUSAL.FULL, 1), 'a FULL of the batch has no row toast').toBe(true);
    expect(drawer.absorbTakeRefusal(ITEM_REFUSAL.FULL, 2)).toBe(true);
    expect(drawer.absorbTakeRefusal(ITEM_REFUSAL.REACH, 2), 'another reason keeps its own toast').toBe(false);
    expect(drawer.absorbTakeRefusal(ITEM_REFUSAL.FULL, 9), 'a slot outside the batch').toBe(false);
    drawer.render(true, chest([slot(1), slot(2)]), null, null, inv()); // the sim took slot 0 only
    expect(a.onNotice).toHaveBeenCalledTimes(1);
    const [anchor, text] = a.onNotice.mock.calls[0];
    expect((anchor as HTMLElement).id).toBe('loot-take-all-btn');
    expect(text).toBe('Satchel full · 2 left in the coffer');
    expect(leftInCofferText(1)).toBe('Satchel full · 1 left in the coffer');
    vi.advanceTimersByTime(2100); // past the SPEC-0017 op memo window: the batch is over
    drawer.render(true, chest([slot(1), slot(2)]), null, null, inv());
    expect(drawer.absorbTakeRefusal(ITEM_REFUSAL.FULL, 1)).toBe(false);
  });

  it('raises no "Satchel full" when no REFUSE_FULL arrived, even with slots left in the coffer', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    drawer.render(true, chest([slot(0), slot(1)]), null, null, inv());
    key(window, 'KeyF');
    vi.advanceTimersByTime(600);
    drawer.render(true, chest([slot(1)]), null, null, inv()); // e.g. refused out of reach: that has its own toast
    drawer.render(true, chest([]), null, null, inv());
    expect(a.onNotice).not.toHaveBeenCalled();
  });

  it('sends a body of more than 16 slots in chunks of 16, 400 ms apart (the online queue holds 32)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    const slots = Array.from({ length: 40 }, (_, i) => slot(i, { massG: 10 }));
    const body: BodyContainerInfo = { index: 2, x: 0, z: 0, ownerName: 'Vex', isMonster: false, scanning: false, slots } as BodyContainerInfo;
    drawer.render(true, null, body, null, inv());
    key(window, 'KeyF');
    expect(a.onTakeBodyItem).toHaveBeenCalledTimes(16);
    drawer.render(true, null, body, null, inv());
    expect(a.onTakeBodyItem).toHaveBeenCalledTimes(16);
    vi.advanceTimersByTime(400);
    drawer.render(true, null, body, null, inv());
    expect(a.onTakeBodyItem).toHaveBeenCalledTimes(32);
    vi.advanceTimersByTime(400);
    drawer.render(true, null, body, null, inv());
    expect(a.onTakeBodyItem.mock.calls.map((c) => c[1])).toEqual(slots.map((s) => s.slot));
  });

  it('the guard takes focus; Esc closes the guard and focus goes back to Take all; the next Esc is left to the screen', () => {
    const heavy = [slot(0, { massG: 6000 }), slot(1, { massG: 6000 })];
    drawer.render(true, chest(heavy), null, null, inv({ carriedGrams: 20000 }));
    drawer.element.querySelector<HTMLElement>('#loot-take-all-btn')!.focus();
    key(window, 'KeyF');
    expect(document.activeElement?.closest('.loot-guard')).not.toBeNull();
    const first = key(window, 'Escape');
    expect(first.defaultPrevented).toBe(true);
    expect(drawer.element.querySelector('.loot-guard')).toBeNull();
    expect(document.activeElement?.id).toBe('loot-take-all-btn');
    expect(key(window, 'Escape').defaultPrevented, 'the second Esc closes the loot screen (main.ts)').toBe(false);
  });

  it('a rebuild keeps keyboard focus on the same control', () => {
    drawer.render(true, chest([slot(0), slot(1)]), null, null, inv());
    drawer.element.querySelector<HTMLElement>('#loot-take-all-btn')!.focus();
    drawer.render(true, chest([slot(1)]), null, null, inv());
    expect(document.activeElement?.id).toBe('loot-take-all-btn');
  });
});

describe('Phase 6 review: drops send the slot they were dropped on; the sim refuses (findings 1, 2, 6, 9)', () => {
  let drawer: LootDrawer;
  let a: ReturnType<typeof actions>;
  const tile = (loc: string) => drawer.element.querySelector<HTMLElement>(`#loot-satchel .rc-tile[data-loc="${loc}"]`)!;
  const move = (from: string, to: string) => {
    tile(from).click();
    tile(to).click();
  };
  beforeEach(() => {
    a = actions();
    drawer = new LootDrawer(document.body, a as LootDrawerActions);
  });
  afterEach(() => {
    drawer.destroy();
    document.body.replaceChildren();
  });

  it('a pack weapon dropped on the Safe Pocket (bag:0) is sent as a split to slot 0', () => {
    drawer.render(true, null, null, null, inv({ bag: [slot(3, { count: 1 })] }));
    move('bag:3', 'bag:0');
    expect(a.onSplitBagSlot).toHaveBeenCalledWith(3, 0, 1);
  });

  it('the worn weapon dropped on the Safe Pocket is an unequip aimed at bag 0 (the sim answers REFUSE_SAFE_SLOT)', () => {
    drawer.render(true, null, null, null, inv());
    move('worn:weapon', 'bag:0');
    expect(a.onUnequipWornSlot).toHaveBeenCalledWith(WORN_SLOT.WEAPON, 0);
  });

  it('a pack item dropped on a belt slot is an equip aimed at that slot', () => {
    const potion = slot(4, { name: 'healing_potion', kind: 'consumable', wornSlot: 'utility_1' });
    drawer.render(true, null, null, null, inv({ bag: [potion] }));
    move('bag:4', 'worn:utility_2');
    expect(a.onEquipBagSlot).toHaveBeenCalledWith(4, WORN_SLOT.UTILITY_2);
  });

  it('double-click never drops on the floor; right-click keeps its drop', () => {
    const gem = slot(5, { name: 'odd_rock', kind: 'material', wornSlot: undefined });
    drawer.render(true, null, null, null, inv({ bag: [gem] }));
    tile('bag:5').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(a.onDropBagSlot).not.toHaveBeenCalled();
    tile('bag:5').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(a.onDropBagSlot).toHaveBeenCalledWith(5);
  });

  it('SPEC-0021 AC-39 keeps the key warning above both tabs and marks a pocketed key at risk', () => {
    const sigil = slot(0, { name: 'bell_sigil_castle', kind: 'key', wornSlot: undefined });
    drawer.render(true, null, null, null, inv({ bag: [sigil] }));
    expect(drawer.element.querySelector('.loot-pocket .rc-tilecell__cap')?.textContent).toBe('At risk');
    for (const id of ['gear', 'pack']) {
      drawer.element.querySelector<HTMLElement>(`.loot-tabs [data-tab="${id}"]`)!.click();
      expect(drawer.element.querySelector('.loot-sat__head .loot-key-warning')?.textContent).toContain('Keys drop on death');
    }
  });

  it('SPEC-0021 AC-39 Shift-click equips or moves a valuable and never drops when the pocket is full', () => {
    const gem = slot(5, { name: 'marrow_shard', kind: 'valuable', wornSlot: undefined, count: 2 });
    const shift = (loc: string) => tile(loc).dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    drawer.render(true, null, null, null, inv({ bag: [slot(2), gem] }));
    shift('bag:2');
    shift('bag:5');
    expect(a.onEquipBagSlot).toHaveBeenCalledWith(2);
    expect(a.onSplitBagSlot).toHaveBeenCalledWith(5, 0, 2);

    const held = slot(0, { name: 'bell_relic', kind: 'valuable', wornSlot: undefined });
    drawer.render(true, null, null, null, inv({ bag: [held, gem] }));
    shift('bag:0');
    shift('bag:5');
    expect(a.onSplitBagSlot).toHaveBeenCalledTimes(1);
    expect(a.onDropBagSlot).not.toHaveBeenCalled();
    tile('bag:0').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(a.onDropBagSlot).toHaveBeenCalledWith(0);
  });

  it('SPEC-0021 AC-39 Shift-click leaves a selection intact on the drop zone and a plain click drops it', () => {
    drawer.render(true, null, null, null, inv({ bag: [slot(3)] }));
    tile('bag:3').click();
    const zone = drawer.element.querySelector<HTMLElement>('.loot-dropzone')!;
    zone.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    expect(a.onDropBagSlot).not.toHaveBeenCalled();
    zone.click();
    expect(a.onDropBagSlot).toHaveBeenCalledWith(3);
  });
});

describe('Phase 6 review: refusals pin on the slot used, and keep it across a rebuild (findings 1, 2, 3, 4)', () => {
  let root: HTMLElement;
  let toasts: RefusalToasts;
  let absorb: ReturnType<typeof vi.fn>;
  let fb: RaidFeedback;
  const tileAt = (loc: string) => {
    const t = document.createElement('div');
    t.className = 'rc-tile';
    t.dataset.loc = loc;
    root.append(t);
    return t;
  };
  const refused = (op: number, detail: number): SimEvent => ({ tick: 1, type: EV.ITEM_REFUSED, actor: 1, other: -1, move: -1, value: op, detail } as SimEvent);
  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement('div');
    document.body.append(root);
    toasts = new RefusalToasts(root, document.createElement('div'));
    absorb = vi.fn(() => false);
    const kit = document.createElement('div');
    const hud = {
      kitBar: { element: kit, plateEl: () => kit, cellEl: () => kit, skillName: () => 'Skill' },
      tacticalBelt: { element: kit, cellEl: () => kit, tileEl: () => kit },
      promptEl: kit,
      refusals: toasts,
      actionStack: { noteEnd() {}, reviverName: null },
      absorbTakeRefusal: absorb,
    } as unknown as FeedbackHud;
    fb = new RaidFeedback({ hud, root, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [], className: () => 'Swordmaster', touch: false });
  });
  afterEach(() => {
    toasts.clear();
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('an unequip aimed at the Safe Pocket refused SAFE_SLOT pins the table text on the pocket slot', () => {
    const pocket = tileAt('bag:0');
    fb.noteRaidOp(RAID_OP.UNEQUIP, RAID_PLACE.WORN, WORN_SLOT.WEAPON, 0);
    fb.itemRefused(refused(RAID_OP.UNEQUIP, ITEM_REFUSAL.SAFE_SLOT));
    expect(toasts.toastFor(pocket)?.textContent).toBe(ITEM_REFUSAL_TEXT.SAFE_SLOT);
  });

  it('a sword dropped on a belt slot refused WRONG_SLOT reads "Only consumables go on the belt" on that slot', () => {
    const belt = tileAt('worn:utility_2');
    fb.noteRaidOp(RAID_OP.EQUIP, RAID_PLACE.BAG, 3, WORN_SLOT.UTILITY_2);
    fb.itemRefused(refused(RAID_OP.EQUIP, ITEM_REFUSAL.WRONG_SLOT));
    expect(toasts.toastFor(belt)?.textContent).toBe(BELT_WRONG_SLOT_TEXT);
  });

  it('a take refusal goes to the loot batch first; absorbed, no row toast', () => {
    const row = tileAt('container:2');
    absorb.mockReturnValueOnce(true);
    fb.noteRaidOp(RAID_OP.TAKE, RAID_PLACE.CHEST, 1, 2);
    fb.itemRefused(refused(RAID_OP.TAKE, ITEM_REFUSAL.FULL));
    expect(absorb).toHaveBeenCalledWith(ITEM_REFUSAL.FULL, 2);
    expect(toasts.toastFor(row)).toBeNull();
    fb.noteRaidOp(RAID_OP.TAKE, RAID_PLACE.CHEST, 1, 2);
    fb.itemRefused(refused(RAID_OP.TAKE, ITEM_REFUSAL.REACH));
    expect(toasts.toastFor(row)?.textContent).toBe(ITEM_REFUSAL_TEXT.REACH);
  });

  it('a rebuilt row keeps its toast by data-loc; a row that is gone drops it (never at 0,0)', () => {
    const old = tileAt('container:4');
    toasts.pin(old, 'Out of reach');
    old.remove();
    const again = tileAt('container:4');
    toasts.relayout();
    expect(toasts.toastFor(again)).not.toBeNull();
    again.remove();
    toasts.relayout();
    expect(root.querySelectorAll('.hud-refusal')).toHaveLength(0);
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
