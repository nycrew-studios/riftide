import type { ServerClassId, WornSlotName } from '../meta/types';
import {
  beltSlotLabel,
  createItemSlot,
  LOADOUT_SLOT_LABELS,
  LOADOUT_SLOT_ORDER,
  type GridTileCallbacks,
  type ItemSlotOptions,
  type LoadoutSlotName,
  type GridTileData,
} from './itemSlot';
import { heroSplashUrl } from './art';
import { renderHeroCrestSvg } from './icons';

// The tile itself is `createItemSlot()` (itemSlot.ts, SPEC-0012). Re-exported so older imports keep working.
export {
  createItemSlot,
  DRAG_MIME,
  resolveCanonicalRarityId,
  type GridTileCallbacks,
  type GridTileData,
} from './itemSlot';

export interface BeltSlotSpec {
  loc: string;
  label: string;
  tile?: GridTileData;
}

export interface PaperDollOptions {
  classId: ServerClassId;
  skinId?: string;
  tiles: Partial<Record<WornSlotName, GridTileData>>;
  compact?: boolean;
  mode?: 'default' | 'raid_phase1';
  beltSlots?: BeltSlotSpec[];
  callbacks: GridTileCallbacks;
  /** Size and variant of the worn tiles. */
  slotOptions?: ItemSlotOptions;
}

/** One loadout slot: the ItemSlot plus its caption (Weapon, Helmet, Chest-piece, Gloves, Boots; GDD §4.1). */
export function createLoadoutCell(
  slot: LoadoutSlotName,
  tile: GridTileData | undefined,
  callbacks: GridTileCallbacks,
  slotOptions?: ItemSlotOptions
): HTMLElement {
  const label = LOADOUT_SLOT_LABELS[slot];
  const data: GridTileData = tile ?? { loc: `worn:${slot}`, empty: true, slotLabel: label };
  if (data.empty) data.slotLabel = data.slotLabel ?? label;
  const cell = document.createElement('div');
  cell.className = 'doll-slot rc-tilecell';
  const lbl = document.createElement('div');
  lbl.className = 'doll-slot-lbl rc-tilecell__cap';
  lbl.textContent = label;
  cell.append(createItemSlot(data, callbacks, slotOptions), lbl);
  return cell;
}

/** One belt slot (Belt 1-4) with its caption. */
export function createBeltCell(
  spec: BeltSlotSpec,
  callbacks: GridTileCallbacks,
  slotOptions?: ItemSlotOptions
): HTMLElement {
  const data: GridTileData = spec.tile ?? { loc: spec.loc, empty: true, slotLabel: spec.label };
  const cell = document.createElement('div');
  cell.className = 'doll-slot belt-slot rc-tilecell';
  const lbl = document.createElement('div');
  lbl.className = 'doll-slot-lbl rc-tilecell__cap';
  lbl.textContent = spec.label;
  cell.append(createItemSlot(data, callbacks, slotOptions), lbl);
  return cell;
}

/**
 * Paper-doll worn loadout layout shared by Hub Inventory (5B) and In-Raid Loot Drawer.
 * Supports canonical Phase 1 layout (1 Weapon + 4 Unified Universal Armor + 4 Tactical Belt).
 */
export function createPaperDoll(opts: PaperDollOptions): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `paper-doll phase1-layout${opts.compact ? ' compact' : ''}`;

  const makeSlot = (slot: LoadoutSlotName): HTMLElement =>
    createLoadoutCell(slot, opts.tiles[slot], opts.callbacks, opts.slotOptions);

  const clsName = opts.classId === 'sword' ? 'SWORDMASTER' : opts.classId === 'archer' ? 'RANGER' : 'MAGE';
  const headBand = document.createElement('div');
  headBand.className = 'phase1-doll-head has-art';
  headBand.innerHTML = `
    <img class="doll-fig-art" src="${heroSplashUrl(opts.classId)}" alt="" draggable="false" />
    <div class="doll-fig-shade"></div>
    <span class="phase1-crest" title="Equipped skin crest">${renderHeroCrestSvg(opts.classId, opts.skinId, opts.compact ? 28 : 34)}</span>
    <div class="phase1-doll-meta"><div class="doll-fig-cls">${clsName}</div><div class="doll-fig-note">1 Weapon · 4 Universal Armor · 4 Belt</div></div>
  `;

  const secWeaponArmor = document.createElement('div');
  secWeaponArmor.className = 'phase1-gear-row';
  secWeaponArmor.append(...LOADOUT_SLOT_ORDER.map((slot) => makeSlot(slot)));

  const beltRow = document.createElement('div');
  beltRow.className = 'phase1-belt-row';
  const beltTitle = document.createElement('div');
  beltTitle.className = 'phase1-belt-title';
  beltTitle.textContent = 'TACTICAL BELT (4 SLOTS · FLARES / VIALS / TONICS)';
  const beltGrid = document.createElement('div');
  beltGrid.className = 'phase1-belt-slots';
  const slots: BeltSlotSpec[] =
    opts.beltSlots ??
    [0, 1, 2, 3].map((i): BeltSlotSpec => {
      const key = `utility_${i + 1}` as WornSlotName;
      return { loc: `worn:${key}`, label: beltSlotLabel(i), tile: opts.tiles[key] };
    });
  for (const bs of slots.slice(0, 4)) beltGrid.append(createBeltCell(bs, opts.callbacks, opts.slotOptions));
  beltRow.append(beltTitle, beltGrid);

  wrap.append(headBand, secWeaponArmor, beltRow);
  return wrap;
}

export function openStackSplitModal(
  parent: HTMLElement,
  itemName: string,
  totalCount: number,
  onConfirm: (splitCount: number) => void
): void {
  const existing = parent.querySelector('.split-modal-backdrop');
  if (existing) existing.remove();

  const backdrop = document.createElement('div');
  backdrop.className = 'split-modal-backdrop';
  const card = document.createElement('div');
  card.className = 'split-modal-card';

  let qty = Math.max(1, Math.floor(totalCount / 2));
  card.innerHTML = `
    <div class="split-title">SPLIT STACK · ${itemName}</div>
    <div class="split-val">Move <strong id="split-qty-val">${qty}</strong> of ${totalCount}</div>
    <input type="range" min="1" max="${totalCount - 1}" value="${qty}" class="split-range" />
    <div class="split-btns">
      <button type="button" class="pill-btn active" data-act="ok">Split</button>
      <button type="button" class="pill-btn" data-act="cancel">Cancel</button>
    </div>
  `;

  const range = card.querySelector('.split-range') as HTMLInputElement;
  const valEl = card.querySelector('#split-qty-val') as HTMLElement;
  range.addEventListener('input', () => {
    qty = Math.max(1, Math.min(totalCount - 1, Number(range.value)));
    valEl.textContent = String(qty);
  });

  const close = () => backdrop.remove();
  card.querySelector('[data-act="cancel"]')!.addEventListener('click', close);
  card.querySelector('[data-act="ok"]')!.addEventListener('click', () => {
    close();
    onConfirm(qty);
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  backdrop.append(card);
  parent.append(backdrop);
}
