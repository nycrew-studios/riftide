import { RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';
import { classifyItemEquippability, type ItemEquipCategory } from '../meta/rules';
import { WORN_SLOT_LABELS, type ItemDef, type ServerClassId, type WornSlotName } from '../meta/types';
import { itemGlyph, shortItemLabel, type ItemTooltipHost, type TooltipItemInput } from './itemTooltip';
import { heroSplashUrl } from './art';
import { renderHeroCrestSvg, UI_ICONS } from './icons';

export function resolveCanonicalRarityId(rarity?: string, tier?: number): CanonicalRarityId {
  const r = (rarity ?? '').toLowerCase();
  if (r === 'mythic') return 5;
  if (typeof tier === 'number' && Number.isFinite(tier) && tier >= 1) {
    const t = Math.round(tier);
    if (t <= 1) return 1;
    if (t === 2) return 2;
    if (t === 3) return 3;
    if (t === 4) return 4;
    return 5;
  }
  if (r === 'rare') return 4;
  if (r === 'magic') return 3;
  if (r === 'uncommon') return 2;
  return 1;
}

export function renderDurabilityPips(dur?: [number, number]): string {
  if (!dur || dur[1] <= 0) return '';
  if (dur[1] <= 8) {
    const lives = Math.max(0, Math.min(dur[1], Math.round(dur[0])));
    const pips: string[] = [];
    for (let i = 0; i < dur[1]; i++) {
      pips.push(`<span class="dur-pip ${i < lives ? 'alive' : 'lost'}"></span>`);
    }
    const lowCls = lives <= 1 ? ' low' : '';
    return `<span class="tile-dur-pips${lowCls}" title="Durability ${lives}/${dur[1]} Lives">${pips.join('')}<span class="dur-frac">${lives}/${dur[1]}</span></span>`;
  }
  const pct = Math.max(0, Math.min(100, Math.round((dur[0] / dur[1]) * 100)));
  const low = pct <= 25 ? ' low' : '';
  return `<span class="tile-dur${low}"><span style="width:${pct}%"></span></span>`;
}

export interface GridTileData {
  loc: string;
  empty: boolean;
  itemId?: string;
  name?: string;
  kind?: string;
  slot?: string;
  rarity?: string;
  rarityId?: CanonicalRarityId;
  tier?: number;
  value?: number;
  count?: number;
  maxStack?: number;
  massG?: number;
  fir?: boolean;
  dur?: [number, number];
  def?: ItemDef;
  compareDef?: ItemDef;
  revealed?: boolean;
  scanning?: boolean;
  scanProgress?: number;
  safePocket?: boolean;
  disabled?: boolean;
  dimmed?: boolean;
  selected?: boolean;
  slotLabel?: string;
  badgeText?: string;
  hint?: string;
  activeClassId?: ServerClassId;
  equipCategory?: ItemEquipCategory;
  equipTag?: string;
}

export interface GridTileCallbacks {
  tooltip?: ItemTooltipHost;
  onClick?: (tile: GridTileData, ev: MouseEvent) => void;
  onQuickAction?: (tile: GridTileData, ev: MouseEvent) => void;
  onDropOnTile?: (fromLoc: string, toLoc: string) => void;
  onCanDropOnTile?: (fromLoc: string, toLoc: string) => boolean;
}

export const DRAG_MIME = 'application/x-riftide-slot';

let activeDragLoc: string | null = null;

export function createItemTile(tile: GridTileData, cb: GridTileCallbacks): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.loc = tile.loc;

  const classes = ['inv-tile'];
  if (tile.empty) classes.push('empty');
  if (tile.safePocket) classes.push('safe-pocket');
  if (tile.selected) classes.push('selected');
  if (tile.disabled) classes.push('disabled');
  if (tile.dimmed) classes.push('dimmed');
  if (!tile.empty && tile.revealed === false) {
    classes.push('unrevealed');
    if (tile.scanning) classes.push('scanning');
  } else if (!tile.empty) {
    const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
    const t = Math.min(5, Math.max(1, tile.tier ?? rarityId));
    classes.push(`tier-${t}`, `rarity-${rarityId}`);
    if (tile.rarity === 'rare' || rarityId >= 4) classes.push('rarity-rare');
    btn.dataset.rarity = RARITY_TIERS[rarityId].name;
    btn.dataset.rarityId = String(rarityId);
    const eqInfo = classifyItemEquippability(
      {
        kind: tile.kind,
        slot: tile.slot,
        ownerClass: tile.def?.ownerClass,
        armorClass: tile.def?.armorClass,
      },
      tile.activeClassId
    );
    const eqCat = tile.equipCategory ?? eqInfo.category;
    const eqCss =
      eqCat === 'equip_gear'
        ? 'eq-gear'
        : eqCat === 'equip_wrong_class'
          ? 'eq-wrong-class'
          : eqCat === 'equip_utility'
            ? 'eq-utility'
            : eqCat === 'non_equip_key'
              ? 'eq-key'
              : 'eq-loot';
    classes.push(eqCss);
    btn.dataset.equippable = String(eqCat === 'equip_gear' || eqCat === 'equip_utility');
    btn.dataset.equipCategory = eqCat;
  }
  btn.className = classes.join(' ');
  btn.disabled = Boolean(tile.disabled);

  if (!tile.empty && tile.revealed === false) {
    const pct = Math.round((tile.scanProgress ?? 0) * 100);
    btn.innerHTML = tile.scanning
      ? `<span class="tile-scan-q">?</span><span class="tile-scan-bar"><span style="width:${pct}%"></span></span>`
      : `<span class="tile-scan-q dim">?</span>`;
  } else if (tile.empty) {
    btn.innerHTML = `
      ${tile.safePocket ? `<span class="tile-safe-tag">${UI_ICONS.lock(10)} SAFE</span>` : ''}
      ${tile.slotLabel ? `<span class="tile-empty-lbl">${tile.slotLabel}</span>` : ''}
    `;
  } else {
    const glyph = itemGlyph(tile.def, tile.kind, tile.slot);
    const shortName = shortItemLabel(tile.name ?? tile.itemId ?? '');
    const countHtml = (tile.count ?? 1) > 1 ? `<span class="tile-qty">×${tile.count}</span>` : '';
    const firHtml = tile.fir ? '<span class="tile-fir tile-ext" title="Extracted (Found in Raid)">EXT</span>' : '';
    const safeHtml = tile.safePocket ? `<span class="tile-safe-tag">${UI_ICONS.lock(10)}</span>` : '';
    const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
    const tierHtml = `<span class="tile-tier">T${tile.tier && tile.tier > 0 ? tile.tier : rarityId}</span>`;
    const eqInfo = classifyItemEquippability(
      {
        kind: tile.kind,
        slot: tile.slot,
        ownerClass: tile.def?.ownerClass,
        armorClass: tile.def?.armorClass,
      },
      tile.activeClassId
    );
    const eqTagText = tile.equipTag ?? eqInfo.badgeText;
    const eqTagHtml = `<span class="tile-equip-tag ${eqInfo.cssClass}" title="${eqInfo.detailText}">${eqTagText}</span>`;
    const badgeHtml = tile.badgeText ? `<span class="tile-extra-badge">${tile.badgeText}</span>` : '';
    const durHtml = renderDurabilityPips(tile.dur);
    btn.innerHTML = `
      <span class="tile-top-bar">${safeHtml}${eqTagHtml}${firHtml}${tierHtml}</span>
      ${badgeHtml}
      <span class="tile-glyph">${glyph}</span>
      <span class="tile-lbl">${shortName}</span>
      ${countHtml}
      ${durHtml}
    `;
  }

  // Click / Shift-click / Right-click
  btn.addEventListener('click', (ev) => {
    if (tile.disabled) return;
    if (ev.shiftKey && cb.onQuickAction && !tile.empty && tile.revealed !== false) {
      ev.preventDefault();
      cb.onQuickAction(tile, ev);
      return;
    }
    cb.onClick?.(tile, ev);
  });

  btn.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (tile.disabled || tile.empty || tile.revealed === false) return;
    cb.onQuickAction?.(tile, ev);
  });

  // Hover tooltip
  if (cb.tooltip && !tile.empty && tile.revealed !== false && tile.itemId) {
    const tipInput: TooltipItemInput = {
      itemId: tile.itemId,
      name: tile.name ?? tile.itemId,
      kind: tile.kind ?? 'unknown',
      slot: tile.slot ?? 'none',
      rarity: tile.rarity ?? 'common',
      tier: tile.tier ?? 1,
      value: tile.value ?? 0,
      count: tile.count ?? 1,
      maxStack: tile.maxStack ?? 1,
      massG: tile.massG ?? 500,
      fir: tile.fir,
      dur: tile.dur,
      def: tile.def,
      compareDef: tile.compareDef,
      hint: tile.hint,
      activeClassId: tile.activeClassId,
    };
    btn.addEventListener('pointerenter', (ev) => cb.tooltip!.show(tipInput, ev.clientX, ev.clientY));
    btn.addEventListener('pointermove', (ev) => cb.tooltip!.position(ev.clientX, ev.clientY));
    btn.addEventListener('pointerleave', () => cb.tooltip!.hide());
  }

  // Drag and Drop
  if (!tile.empty && tile.revealed !== false && !tile.disabled) {
    btn.draggable = true;
    btn.addEventListener('dragstart', (ev) => {
      if (!ev.dataTransfer) return;
      activeDragLoc = tile.loc;
      ev.dataTransfer.setData(DRAG_MIME, tile.loc);
      ev.dataTransfer.setData('text/plain', tile.loc);
      ev.dataTransfer.effectAllowed = 'move';
      btn.classList.add('dragging');
      cb.tooltip?.hide();
    });
    btn.addEventListener('dragend', () => {
      activeDragLoc = null;
      btn.classList.remove('dragging');
    });
  }

  if (!tile.disabled && cb.onDropOnTile) {
    btn.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      const allowed = cb.onCanDropOnTile && activeDragLoc ? cb.onCanDropOnTile(activeDragLoc, tile.loc) : true;
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = allowed ? 'move' : 'none';
      btn.classList.toggle('drag-over', allowed);
      btn.classList.toggle('drag-forbidden', !allowed);
    });
    btn.addEventListener('dragleave', () => {
      btn.classList.remove('drag-over', 'drag-forbidden');
    });
    btn.addEventListener('drop', (ev) => {
      ev.preventDefault();
      btn.classList.remove('drag-over', 'drag-forbidden');
      const fromLoc = activeDragLoc || ev.dataTransfer?.getData(DRAG_MIME) || ev.dataTransfer?.getData('text/plain');
      activeDragLoc = null;
      if (fromLoc && fromLoc !== tile.loc) {
        cb.onDropOnTile!(fromLoc, tile.loc);
      }
    });
  }

  return btn;
}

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
}

/**
 * Paper-doll worn loadout layout shared by Hub Inventory (5B) and In-Raid Loot Drawer.
 * Supports canonical Phase 1 layout (1 Weapon + 4 Unified Universal Armor + 4 Tactical Belt).
 */
export function createPaperDoll(opts: PaperDollOptions): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `paper-doll phase1-layout${opts.compact ? ' compact' : ''}`;

  const makeSlot = (slot: WornSlotName, customLabel?: string): HTMLElement => {
    const tile: GridTileData = opts.tiles[slot] ?? {
      loc: `worn:${slot}`,
      empty: true,
      slotLabel: customLabel ?? WORN_SLOT_LABELS[slot],
    };
    if (tile.empty && !tile.slotLabel) {
      tile.slotLabel = customLabel ?? WORN_SLOT_LABELS[slot];
    }
    const cell = document.createElement('div');
    cell.className = 'doll-slot';
    const lbl = document.createElement('div');
    lbl.className = 'doll-slot-lbl';
    lbl.textContent = customLabel ?? WORN_SLOT_LABELS[slot].toUpperCase();
    cell.append(lbl, createItemTile(tile, opts.callbacks));
    return cell;
  };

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
  secWeaponArmor.append(
    makeSlot('weapon', 'WEAPON'),
    makeSlot('head', 'HEAD'),
    makeSlot('body', 'BODY'),
    makeSlot('hands', 'HANDS'),
    makeSlot('feet', 'FEET')
  );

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
      return { loc: `worn:${key}`, label: `BELT ${i + 1}`, tile: opts.tiles[key] };
    });
  for (const bs of slots.slice(0, 4)) {
    const tile: GridTileData = bs.tile ?? { loc: bs.loc, empty: true, slotLabel: bs.label };
    const cell = document.createElement('div');
    cell.className = 'doll-slot belt-slot';
    const lbl = document.createElement('div');
    lbl.className = 'doll-slot-lbl';
    lbl.textContent = bs.label;
    cell.append(lbl, createItemTile(tile, opts.callbacks));
    beltGrid.append(cell);
  }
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
