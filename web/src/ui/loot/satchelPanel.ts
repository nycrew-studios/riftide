/**
 * The satchel (SPEC-0018 §3.1), right edge: worn Weapon · Helmet · Chest-piece · Gloves · Boots, Tactical Belt 1-4, Safe Pocket,
 * the pack grid and the carry meter (`.rc-bar--carry` with the over-limit zone). Every tile is `createItemSlot()` (SPEC-0012).
 * The belt reads the worn `utility_1..4` of the inventory snapshot. Pocket slots 2 and 3 are display only until the sim has them.
 * No rule here: a move is sent and the sim accepts or refuses it.
 */
import { classifyItemEquippability } from '../../meta/rules';
import type { ServerClassId, WornSlotName } from '../../meta/types';
import type { HeroInventoryInfo, ItemSlotInfo } from '../../sim/types';
import { heroPortraitUrl } from '../art';
import { createBeltCell, createLoadoutCell, openStackSplitModal } from '../inventoryGrid';
import { beltSlotLabel, createItemSlot, DRAG_MIME, LOADOUT_SLOT_ORDER, SAFE_POCKET_LABEL, type GridTileCallbacks, type GridTileData } from '../itemSlot';
import { el, fmtKg, itemSlotToTile, type PanelHandlers, type TileCtx } from './lootTiles';

export type SatchelTab = 'gear' | 'pack';

export interface SatchelView {
  /** A container is open beside the satchel (otherwise this is the pack-only view). */
  withCoffer: boolean;
  tab: SatchelTab;
}

const CLASS_NAME: Record<ServerClassId, string> = { sword: 'Swordmaster', archer: 'Ranger', wizard: 'Mage' };
const LOCKED_POCKETS = 2;
const MIN_PACK_SLOTS = 24;
const PACK_COLS = 8;

type Encumbrance = NonNullable<HeroInventoryInfo['encumbrance']>;

/** Display fallback only: the snapshot's own `encumbrance` wins. */
function encumbranceOf(inv: HeroInventoryInfo): Encumbrance {
  if (inv.encumbrance) return inv.encumbrance;
  return (inv.carriedGrams ?? 0) > (inv.weightLimitGrams ?? 30000) ? 'overweight' : 'light';
}

const BAND_CLASS: Record<Encumbrance, string> = { light: '', medium: ' is-medium', heavy: ' is-heavy', overweight: ' is-over' };
const BAND_LABEL: Record<Encumbrance, string> = { light: 'Light', medium: 'Medium', heavy: 'Heavy', overweight: 'Overweight' };

/** Carry meter: the kit bar, its limit tick and the over-limit hatch. The scale ends at the sim's cap (`weightCapGrams`). */
export function buildCarryMeter(inv: HeroInventoryInfo): HTMLElement {
  const carried = inv.carriedGrams ?? 0;
  const limit = inv.weightLimitGrams ?? 30000;
  const cap = Math.max(inv.weightCapGrams ?? 0, Math.round(limit * 1.2));
  const enc = encumbranceOf(inv);
  const runPct = Math.round(((inv.runPermille ?? 1000) / 1000) * 100);
  const at = limit / cap;
  const wrap = el('div', 'loot-carry');
  wrap.dataset.band = enc;
  const head = el('div', 'rc-barhead');
  const lab = el('span', 'loot-carry__lab');
  lab.append(el('span', 'rc-eyebrow', 'Carry'), el('span', 'loot-carry__band', `${BAND_LABEL[enc]} · ${runPct}% speed`));
  const num = el('span', 'loot-carry__num');
  num.append(el('span', 'rc-num', (carried / 1000).toFixed(1)), ` / ${(limit / 1000).toFixed(0)} kg`);
  head.append(lab, num);
  const bar = el('div', `rc-bar rc-bar--carry${BAND_CLASS[enc]}`);
  bar.style.setProperty('--v', Math.min(1, carried / cap).toFixed(4));
  bar.style.setProperty('--g', '0');
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', String(Math.round(limit / 1000)));
  bar.setAttribute('aria-valuenow', (carried / 1000).toFixed(1));
  bar.setAttribute('aria-label', `Carry weight ${fmtKg(carried)} of ${(limit / 1000).toFixed(0)} kilograms`);
  const over = el('i', 'loot-overzone');
  over.style.setProperty('--at', at.toFixed(4));
  const tick = el('i', 'rc-bar__tick');
  tick.style.setProperty('--at', at.toFixed(4));
  bar.append(el('i', 'rc-bar__ghost'), el('i', 'rc-bar__fill'), over, tick);
  wrap.append(head, bar);
  return wrap;
}

function header(ctx: TileCtx, h: PanelHandlers): HTMLElement {
  const head = el('header', 'loot-sat__head');
  const medal = el('span', 'rc-medallion rc-medallion--sm rc-medallion--self');
  medal.innerHTML = `<img src="${heroPortraitUrl(ctx.classId)}" alt="" draggable="false">`;
  const who = el('div', 'loot-sat__who');
  const title = el('h2', 'loot-sat__title', 'Satchel');
  title.id = 'loot-satchel-title';
  who.append(title, el('span', 'rc-label', `${CLASS_NAME[ctx.classId]} · raid in progress`));
  // Touch hides the pocket note and captions. Keep the warning above both tabs.
  who.append(el('span', 'loot-key-warning', 'Keys drop on death, even in the Safe Pocket.'));
  const close = el('button', 'rc-btn rc-btn--sm loot-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the satchel and return to the raid');
  close.append(el('span', undefined, 'Close'), Object.assign(el('span', 'rc-key rc-key--sm', 'Esc'), { ariaHidden: 'true' }));
  close.addEventListener('click', h.close);
  head.append(medal, who, close);
  return head;
}

function tabs(view: SatchelView, packCount: number, packMax: number, onTab: (t: SatchelTab) => void): HTMLElement {
  const bar = el('div', 'rc-tabs loot-tabs');
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Satchel sections');
  const mk = (id: SatchelTab, label: string, count = '') => {
    const b = el('button', 'rc-tab');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset.tab = id;
    b.setAttribute('aria-selected', String(view.tab === id));
    b.append(el('span', undefined, label));
    if (count) b.append(' ', el('span', 'rc-tab__count', count));
    b.addEventListener('click', () => onTab(id));
    return b;
  };
  bar.append(mk('gear', 'Gear & belt'), mk('pack', 'Pack', `${packCount}/${packMax}`));
  return bar;
}

function slotCallbacks(h: PanelHandlers): GridTileCallbacks {
  return {
    tooltip: h.tooltip,
    onDropOnTile: (from, to) => h.drop(from, to),
    onCanDropOnTile: (from, to) => h.canDrop(from, to),
  };
}

/** Worn tiles, from the snapshot's `wornItems`. */
function wornSection(ctx: TileCtx, inv: HeroInventoryInfo, h: PanelHandlers): HTMLElement {
  const sec = el('section', 'loot-sec loot-worn-sec');
  sec.append(el('h3', 'rc-eyebrow loot-sec__t', 'Worn · 1 weapon + 4 armour'));
  const cb: GridTileCallbacks = {
    ...slotCallbacks(h),
    onClick: (tile) => wornClick(h, tile),
    onQuickAction: (tile) => h.unequipWorn(tile.loc.split(':')[1]),
  };
  const row = el('div', 'loot-worn');
  for (const slot of LOADOUT_SLOT_ORDER) {
    const item = inv.wornItems?.[slot];
    const tile = item ? itemSlotToTile(ctx, `worn:${slot}`, item, { hint: 'Right-click or drag to the pack to unequip' }) : undefined;
    const cell = createLoadoutCell(slot, tile, cb);
    bindDouble(cell, `worn:${slot}`, () => h.unequipWorn(slot));
    row.append(cell);
  }
  sec.append(row);
  return sec;
}

function wornClick(h: PanelHandlers, tile: GridTileData): void {
  const sel = h.selected();
  if (sel && sel.startsWith('bag:')) {
    h.drop(sel, tile.loc);
    h.select(null);
  } else if (!tile.empty) {
    togglePick(h, tile.loc);
  }
}

/** Select a slot, or clear it when it is selected already. A pick pins the ledger (SPEC-0018 §3.1). */
function togglePick(h: PanelHandlers, loc: string): void {
  if (h.selected() === loc) {
    h.select(null);
    h.tooltip.unpin();
  } else {
    h.select(loc);
    h.tooltip.pin();
  }
}

/** Double-click quick-moves (SPEC-0018 §3.1): the tile inside a cell (or the tile itself) gets it. */
function bindDouble(node: HTMLElement, loc: string, action: () => void): void {
  const tile = node.matches('.rc-tile') ? node : node.querySelector<HTMLElement>(`.rc-tile[data-loc="${loc}"]`);
  tile?.addEventListener('dblclick', (ev) => {
    if (tile.classList.contains('is-empty')) return;
    ev.preventDefault();
    action();
  });
}

function beltSection(ctx: TileCtx, inv: HeroInventoryInfo, h: PanelHandlers): HTMLElement {
  const sec = el('section', 'loot-sec loot-belt-sec');
  sec.append(el('h3', 'rc-eyebrow loot-sec__t', 'Tactical Belt'));
  const cb: GridTileCallbacks = {
    ...slotCallbacks(h),
    onClick: (tile) => wornClick(h, tile),
    onQuickAction: (tile) => h.unequipWorn(tile.loc.split(':')[1]),
  };
  const row = el('div', 'loot-slotrow loot-belt');
  for (let i = 0; i < 4; i++) {
    const name = `utility_${i + 1}` as WornSlotName;
    const item = inv.wornItems?.[name];
    const tile = item ? itemSlotToTile(ctx, `worn:${name}`, item, { hint: 'Right-click or drag to the pack to unequip' }) : undefined;
    row.append(createBeltCell({ loc: `worn:${name}`, label: beltSlotLabel(i), tile }, cb));
  }
  sec.append(row);
  return sec;
}

/** The Safe Pocket slot is the snapshot's `safeSlot` (bag 0); slots 2 and 3 are locked and display only. */
function pocketSection(ctx: TileCtx, inv: HeroInventoryInfo, h: PanelHandlers): HTMLElement {
  const sec = el('section', 'loot-sec loot-pocket-sec');
  sec.append(el('h3', 'rc-eyebrow loot-sec__t', 'Safe Pocket'));
  const row = el('div', 'loot-slotrow loot-pocket');
  const safeIdx = inv.safeSlot ?? 0;
  const item = inv.bag.find((b) => b.slot === safeIdx);
  const loc = `bag:${safeIdx}`;
  const tile: GridTileData = item
    ? itemSlotToTile(ctx, loc, item, { safePocket: true })
    : { loc, empty: true, safePocket: true, slotLabel: SAFE_POCKET_LABEL };
  const node = createItemSlot(tile, {
    ...slotCallbacks(h),
    onClick: (t, ev) => bagClick(h, safeIdx, t, ev),
    onQuickAction: (_, ev) => {
      if (item && ev.type === 'contextmenu') h.dropBag(safeIdx);
    },
  });
  const cell = el('div', 'rc-tilecell loot-cell');
  cell.append(node, el('span', 'rc-tilecell__cap', tile.kind === 'key' ? 'At risk' : 'Kept'));
  row.append(cell);
  for (let i = 0; i < LOCKED_POCKETS; i++) {
    const locked: GridTileData = { loc: `pocket:${i + 2}`, empty: true, locked: true, safePocket: true, slotLabel: `Safe Pocket slot ${i + 2}` };
    const lc = el('div', 'rc-tilecell loot-cell');
    lc.append(createItemSlot(locked), el('span', 'rc-tilecell__cap', 'Locked'));
    row.append(lc);
  }
  sec.append(row);
  return sec;
}

function bagClick(h: PanelHandlers, slot: number, t: GridTileData, ev: MouseEvent): void {
  const loc = `bag:${slot}`;
  if (ev.altKey && !t.empty && (t.count ?? 1) > 1) {
    openStackSplitModal(h.modalHost, t.name ?? 'Stack', t.count ?? 2, (qty) => h.split(slot, -1, qty));
    return;
  }
  const sel = h.selected();
  if (sel && sel !== loc) {
    h.drop(sel, loc);
    h.select(null);
    return;
  }
  if (!t.empty) togglePick(h, loc);
}

/** The pack: every bag slot except the Safe Pocket, which has its own row above. */
function packSection(ctx: TileCtx, inv: HeroInventoryInfo, h: PanelHandlers): HTMLElement {
  const sec = el('section', 'loot-sec loot-pack-sec');
  const safeIdx = inv.safeSlot ?? 0;
  const total = inv.bagSlots ?? 50;
  const used = inv.bag.filter((b) => b.slot !== safeIdx).length;
  const head = el('div', 'loot-sec__head');
  head.append(el('h3', 'rc-eyebrow loot-sec__t', `Pack · ${used}/${Math.max(0, total - 1)}`));
  const btns = el('div', 'loot-sort-row');
  const sort = el('button', 'rc-btn rc-btn--sm loot-sort', 'Sort');
  sort.type = 'button';
  sort.id = 'sort-bag-btn';
  sort.addEventListener('click', h.sortBag);
  btns.append(sort);
  head.append(btns);
  sec.append(head);

  const bySlot = new Map<number, ItemSlotInfo>();
  for (const it of inv.bag) bySlot.set(it.slot, it);
  const highestUsed = inv.bag.reduce((m, it) => Math.max(m, it.slot), 0);
  const shown = Math.min(total, Math.max(MIN_PACK_SLOTS, Math.ceil((highestUsed + PACK_COLS) / PACK_COLS) * PACK_COLS));
  const grid = el('div', 'loot-pack');
  for (let s = 0; s < shown; s++) {
    if (s === safeIdx) continue;
    const item = bySlot.get(s);
    const loc = `bag:${s}`;
    const eq = item
      ? classifyItemEquippability(
          { kind: ctx.catalog?.items.get(item.name)?.kind ?? item.kind, slot: ctx.catalog?.items.get(item.name)?.slot ?? item.wornSlot, ownerClass: ctx.catalog?.items.get(item.name)?.ownerClass, armorClass: ctx.catalog?.items.get(item.name)?.armorClass },
          ctx.classId,
        )
      : null;
    const tile: GridTileData = item
      ? itemSlotToTile(ctx, loc, item, {
          hint: eq?.equippable
            ? 'Right-click or Shift-click to equip · drag to move · Alt-click to split'
            : eq?.category === 'equip_wrong_class'
              ? 'Class-locked · cannot equip on this hero'
              : item.count > 1
                ? 'Drag to move or merge · Alt-click to split'
                : 'Drag to the Safe Pocket or drop it',
        })
      : { loc, empty: true, slotLabel: `Pack slot ${s + 1}` };
    // Only right-click can drop an item when it cannot move (SPEC-0021 AC-39).
    const move = (): boolean => {
      if (!item) return false;
      if (eq?.equippable) h.equipBag(s);
      else if ((item.kind === 'valuable' || item.kind === 'key') && !bySlot.has(safeIdx)) h.split(s, safeIdx, item.count);
      else return false;
      return true;
    };
    const node = createItemSlot(tile, {
      ...slotCallbacks(h),
      onClick: (t, ev) => bagClick(h, s, t, ev),
      onQuickAction: (_, ev) => {
        if (item && !move() && ev.type === 'contextmenu') h.dropBag(s);
      },
    });
    bindDouble(node, loc, () => void move());
    grid.append(node);
  }
  sec.append(grid);

  const zone = el('div', 'loot-dropzone');
  zone.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="bevel" stroke-linecap="square" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span>Drag here to drop it on the floor</span>`;
  zone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    zone.classList.add('is-hot');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-hot'));
  zone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    zone.classList.remove('is-hot');
    const from = ev.dataTransfer?.getData(DRAG_MIME) || ev.dataTransfer?.getData('text/plain');
    if (from) h.drop(from, 'drop:0');
  });
  zone.addEventListener('click', (ev) => {
    if (ev.shiftKey) return;
    const sel = h.selected();
    if (sel) {
      h.drop(sel, 'drop:0');
      h.select(null);
    }
  });
  sec.append(zone);
  return sec;
}

/** Builds the satchel for the current snapshot. Rebuilt when the inventory changes, never per tick. */
export function buildSatchelPanel(ctx: TileCtx, h: PanelHandlers, view: SatchelView, onTab: (t: SatchelTab) => void): HTMLElement {
  const root = el('section', 'rc-panel loot-panel loot-satchel');
  root.id = 'loot-satchel';
  root.dataset.view = view.withCoffer ? 'coffer' : 'pack';
  root.dataset.tab = view.tab;
  root.setAttribute('aria-labelledby', 'loot-satchel-title');
  root.append(header(ctx, h));
  const inv = ctx.inv;
  if (!inv) {
    root.append(el('div', 'loot-empty-note', 'No inventory loaded'));
    return root;
  }
  root.append(buildCarryMeter(inv));
  const safeIdx = inv.safeSlot ?? 0;
  const used = inv.bag.filter((b) => b.slot !== safeIdx).length;
  root.append(tabs(view, used, Math.max(0, (inv.bagSlots ?? 50) - 1), onTab));
  const body = el('div', 'loot-sat__body');
  const gear = el('div', 'loot-pane loot-pane--gear');
  const beltPocket = el('div', 'loot-beltpocket');
  beltPocket.append(beltSection(ctx, inv, h), pocketSection(ctx, inv, h));
  gear.append(wornSection(ctx, inv, h), beltPocket);
  const note = el('p', 'loot-note');
  note.textContent = 'Slot 1 protects valuables and consumables. If you fall, they lose the Extracted tag and you drop keys.';
  gear.append(note);
  const pack = el('div', 'loot-pane loot-pane--pack');
  pack.append(packSection(ctx, inv, h));
  body.append(gear, pack);
  root.append(body);
  return root;
}
