/**
 * ItemSlot (SPEC-0012): the one item tile for every surface (loot panels, satchel, belt, hub vault, settlement haul).
 * Kit `.rc-tile`: paper plate, tier band + shape pip, Extracted seal, lives diamonds, count, badges.
 * No text over the art except the count. Name, stats and compare live in the ledger pane (`itemLedger.ts`).
 * Presentation only: slot legality and every item rule stay in `combat_core` (AGENTS.md rule 1).
 */
import { RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';
import { classifyItemEquippability, type ItemEquipCategory } from '../meta/rules';
import type { ItemDef, ServerClassId } from '../meta/types';
import { itemArtKey, itemArtUrl } from './art';
import type { ItemLedgerHost, TooltipItemInput } from './itemTooltip';

/** Touch only: how long a press must last to open the ledger sheet. Bounds 250-600 ms (SPEC-0012 §4). */
export const LONG_PRESS_MS = 350;
/** Reveal pulse length for a slot the sim has just revealed. Bounds 240-800 ms. */
export const REVEAL_MS = 620;
/** At or below this many lives left the lives row turns coral (`--last`). Bounds 1-2. */
export const LOW_LIVES = 1;
/** A press that moves more than this many px is a scroll or a drag, not a long press. */
const LONG_PRESS_SLOP_PX = 10;

export const DRAG_MIME = 'application/x-riftide-slot';

/** GDD §4.1 loadout names. */
export const LOADOUT_SLOT_LABELS = {
  weapon: 'Weapon',
  head: 'Helmet',
  body: 'Chest-piece',
  hands: 'Gloves',
  feet: 'Boots',
} as const;
export type LoadoutSlotName = keyof typeof LOADOUT_SLOT_LABELS;
export const LOADOUT_SLOT_ORDER: LoadoutSlotName[] = ['weapon', 'head', 'body', 'hands', 'feet'];

export const beltSlotLabel = (index: number): string => `Belt ${index + 1}`;
export const SAFE_POCKET_LABEL = 'Safe Pocket';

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
  /** Extracted (GDD §5.2: only after extracting alive): the teal seal. */
  fir?: boolean;
  /** Found in this raid but not extracted yet. Shows no seal; the ledger says "Found in raid". */
  foundInRaid?: boolean;
  /** `[lives left, max lives]`. */
  dur?: [number, number];
  def?: ItemDef;
  compareDef?: ItemDef;
  perks?: number[];
  mythicPassiveId?: number | null;
  /** `false` while the sim has not revealed the item yet: a dim `?`, never a progress element (SPEC-0012 AC-5). */
  revealed?: boolean;
  /** The sim is scanning this slot. Only sets `aria-busy`: progress lives in the action bar (SPEC-0017). */
  scanning?: boolean;
  scanProgress?: number;
  safePocket?: boolean;
  /** A slot that is not unlocked yet: display only, `aria-disabled`, no handlers. */
  locked?: boolean;
  disabled?: boolean;
  dimmed?: boolean;
  selected?: boolean;
  /** Accessible name of the slot when it is empty ("Helmet"). */
  slotLabel?: string;
  /** Overrides the empty-slot glyph (`weapon`, `helmet`, `chest`, `gloves`, `boots`, `vial`, `pocket`, `dot`). */
  glyph?: string;
  isNew?: boolean;
  hint?: string;
  activeClassId?: ServerClassId;
  equipCategory?: ItemEquipCategory;
}

export interface GridTileCallbacks {
  /** The ledger host. Hover / focus shows the ledger; a long press opens the sheet on touch. */
  tooltip?: ItemLedgerHost;
  onClick?: (tile: GridTileData, ev: MouseEvent) => void;
  onQuickAction?: (tile: GridTileData, ev: MouseEvent) => void;
  onDropOnTile?: (fromLoc: string, toLoc: string) => void;
  onCanDropOnTile?: (fromLoc: string, toLoc: string) => boolean;
}

export interface ItemSlotOptions {
  /** `sm` 52 px, `lg` 104 px, `xl` 140 px, or a number of px. Default: the kit tile (72 px). */
  size?: 'sm' | 'lg' | 'xl' | number;
  /** Obsidian plate for the HUD belt. */
  dark?: boolean;
  /** Not a control: render a `span` with no handlers (belt art inside a button, tile inside a row). */
  inert?: boolean;
  /** Hub: a struck seal on items that are not Extracted ("can't be listed"). */
  hub?: boolean;
  /** `false` hides the `new` and `better than worn` badges (HUD, settlement). Default `true`. */
  badges?: boolean;
  /** Container identity (`chest:3`). Reveal pulses are tracked per scope, so `container:0` of one chest is not `container:0` of another. */
  scope?: string;
}

const GLYPHS: Record<string, string> = {
  weapon: '<path d="M5 19L17 7M14 4h6v6M7 13l4 4M5 21l-2-2"/>',
  helmet: '<path d="M5 16l2-7 5-3 5 3 2 7v3H5z"/><path d="M10 19v-4h4v4"/>',
  chest: '<path d="M8 4h8l3 4v12H5V8z"/><path d="M12 8v12M8 4l4 4 4-4"/>',
  gloves: '<path d="M7 21v-7L5 10V7h2v3M7 10V4h2v6M9 9V3h3v6M12 9V4h2v6l2-2 2 1-4 6v6"/>',
  boots: '<path d="M8 3h5v10l6 3v4H5v-3l3-2z"/>',
  vial: '<path d="M10 3h4M10.5 3v5L6 18l2 3h8l2-3-4.5-10V3"/>',
  pocket: '<path d="M5 5h14v7l-7 7-7-7z"/><path d="M9 9h6"/>',
  lock: '<path d="M5 11h14v9H5z"/><path d="M8 11V8l4-3 4 3v3"/>',
  dot: '<path d="M12 9l3 3-3 3-3-3z"/>',
};

const LOC_GLYPH: Record<string, string> = {
  'worn:weapon': 'weapon',
  'worn:head': 'helmet',
  'worn:body': 'chest',
  'worn:hands': 'gloves',
  'worn:feet': 'boots',
};

function emptyGlyphName(tile: GridTileData): string {
  if (tile.locked) return 'lock';
  if (tile.glyph) return tile.glyph;
  if (tile.safePocket) return 'pocket';
  if (tile.loc.startsWith('worn:utility')) return 'vial';
  return LOC_GLYPH[tile.loc] ?? 'dot';
}

function glyphSvg(name: string): string {
  return `<svg class="rc-tile__glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="bevel" stroke-linecap="square" aria-hidden="true" focusable="false">${GLYPHS[name] ?? GLYPHS.dot}</svg>`;
}

/** Same rule as `Input.isTouchMode` (`sim/input.ts`): `?touch=1` or a coarse pointer. */
export function isTouchLayout(): boolean {
  if (typeof window === 'undefined') return false;
  if (new URLSearchParams(window.location.search).get('touch') === '1') return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

const NON_GEAR_KINDS = new Set(['potion', 'consumable', 'valuable', 'key', 'gadget', 'quest']);

/** Lives diamonds are for weapons and armour only (GDD §4.3). Returns null when the tile has none. */
export function tileLives(tile: GridTileData): { left: number; max: number } | null {
  if (!tile.dur || tile.dur[1] <= 0 || tile.dur[1] > 8) return null;
  if (tile.kind && NON_GEAR_KINDS.has(tile.kind.toLowerCase())) return null;
  const max = Math.round(tile.dur[1]);
  return { left: Math.max(0, Math.min(max, Math.round(tile.dur[0]))), max };
}

function livesHtml(l: { left: number; max: number }): string {
  const last = l.left > 0 && l.left <= LOW_LIVES;
  let s = '';
  for (let i = 0; i < l.max; i++) s += `<i${i >= l.left ? ' class="is-spent"' : ''}></i>`;
  return `<span class="rc-lives${last ? ' rc-lives--last' : ''}" aria-hidden="true">${s}</span>`;
}

export function betterThanWorn(tile: GridTileData): boolean {
  const d = tile.def;
  const c = tile.compareDef;
  if (!d || !c) return false;
  return (d.stats.damage ?? 0) > (c.stats.damage ?? 0) || (d.stats.armor ?? 0) > (c.stats.armor ?? 0);
}

/** The accessible name: name, tier, kind, lives, stack, Extracted, new. Never truncated. */
export function itemSlotAriaLabel(tile: GridTileData, hub = false): string {
  if (tile.locked) return `${tile.slotLabel ?? 'Slot'}, locked`;
  if (tile.empty) return tile.slotLabel ? `${tile.slotLabel}, empty` : 'Empty slot';
  if (tile.revealed === false) return 'Unrevealed item';
  const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
  const t = tile.tier && tile.tier > 0 ? tile.tier : rarityId;
  const parts = [tile.name ?? tile.itemId ?? 'Item', `${RARITY_TIERS[rarityId].label} tier ${t}`];
  if (tile.kind && tile.kind !== 'unknown') parts.push(tile.kind);
  const lives = tileLives(tile);
  if (lives) parts.push(`${lives.left} of ${lives.max} lives`);
  if ((tile.count ?? 1) > 1) parts.push(`stack of ${tile.count}`);
  if (tile.fir) parts.push('extracted');
  else if (tile.foundInRaid) parts.push('found in raid');
  else if (hub) parts.push('not extracted');
  if (tile.isNew) parts.push('new');
  if (betterThanWorn(tile)) parts.push('better than worn');
  return parts.join(', ');
}

/** What the ledger needs to know about a tile. */
export function tileToLedgerInput(tile: GridTileData): TooltipItemInput {
  return {
    itemId: tile.itemId ?? '',
    name: tile.name ?? tile.itemId ?? 'Item',
    kind: tile.kind ?? 'unknown',
    slot: tile.slot ?? 'none',
    rarity: tile.rarity ?? 'common',
    tier: tile.tier ?? 1,
    value: tile.value ?? 0,
    count: tile.count ?? 1,
    maxStack: tile.maxStack ?? 1,
    massG: tile.massG ?? 500,
    fir: tile.fir,
    foundInRaid: tile.foundInRaid,
    dur: tile.dur,
    def: tile.def,
    compareDef: tile.compareDef,
    perks: tile.perks,
    mythicPassiveId: tile.mythicPassiveId,
    hint: tile.hint,
    activeClassId: tile.activeClassId,
  };
}

/** Slots seen unrevealed (key: `scope|loc`): when one turns revealed it plays the reveal pulse once (SPEC-0012 §5). */
const seenUnrevealed = new Set<string>();

/** Forget every seen-unrevealed slot. Tests call it between cases. */
export function resetRevealPulses(): void {
  seenUnrevealed.clear();
}

let activeDragLoc: string | null = null;

function tileClasses(tile: GridTileData, opts: ItemSlotOptions): string[] {
  const classes = ['rc-tile'];
  if (opts.dark) classes.push('rc-tile--dark');
  if (typeof opts.size === 'string') classes.push(`rc-tile--${opts.size}`);
  const locked = Boolean(tile.locked);
  if (tile.empty || tile.revealed === false || locked) classes.push('is-empty');
  if (locked) classes.push('is-locked');
  if (!tile.empty && tile.revealed === false) classes.push('is-unrevealed');
  if (tile.safePocket) classes.push('is-safe');
  if (tile.selected) classes.push('is-selected');
  if (tile.disabled) classes.push('is-disabled');
  if (tile.dimmed) classes.push('is-dimmed');
  return classes;
}

function fillTile(node: HTMLElement, tile: GridTileData, opts: ItemSlotOptions): void {
  if (tile.locked || tile.empty) {
    node.innerHTML = glyphSvg(emptyGlyphName(tile));
    return;
  }
  if (tile.revealed === false) {
    node.innerHTML = '<span class="rc-tile__q" aria-hidden="true">?</span>';
    return;
  }
  const key = itemArtKey(tile.def, tile.kind ?? '', tile.slot ?? '');
  const lives = tileLives(tile);
  const showBadges = opts.badges !== false && !opts.dark;
  const badges = showBadges
    ? `${tile.isNew ? '<span class="rc-tile__badge rc-tile__badge--new" aria-hidden="true"></span>' : ''}${betterThanWorn(tile) ? '<span class="rc-tile__badge rc-tile__badge--up" aria-hidden="true"></span>' : ''}`
    : '';
  const seal = tile.fir
    ? '<span class="rc-tile__seal" aria-hidden="true"></span>'
    : opts.hub
      ? '<span class="rc-tile__seal rc-tile__seal--none" aria-hidden="true"></span>'
      : '';
  node.innerHTML =
    `<img class="rc-tile__art" src="${itemArtUrl(key)}" alt="" draggable="false" decoding="sync">` +
    (tile.tier === undefined && tile.rarity === undefined && tile.rarityId === undefined ? '' : '<span class="rc-pip" aria-hidden="true"></span>') +
    seal +
    (lives ? livesHtml(lives) : '') +
    ((tile.count ?? 1) > 1 ? `<span class="rc-tile__count" aria-hidden="true">×${tile.count}</span>` : '') +
    (badges ? `<span class="rc-tile__badges">${badges}</span>` : '');
}

function applyTileAttributes(node: HTMLElement, tile: GridTileData, opts: ItemSlotOptions): void {
  node.dataset.loc = tile.loc;
  node.dataset.slotV = '1'; // set only here: SPEC-0012 AC-6 checks that every item node on every surface carries it
  node.className = tileClasses(tile, opts).join(' ');
  if (typeof opts.size === 'number') node.style.setProperty('--rc-size', `${opts.size}px`);
  // An inert slot sits inside another control that carries the name: hide it from the accessibility tree.
  if (opts.inert) node.setAttribute('aria-hidden', 'true');
  else node.setAttribute('aria-label', itemSlotAriaLabel(tile, opts.hub));
  if (tile.locked) node.setAttribute('aria-disabled', 'true');
  if (tile.scanning && !tile.empty && tile.revealed === false) node.setAttribute('aria-busy', 'true');
  if (tile.selected) node.setAttribute('aria-pressed', 'true');
  if (!tile.empty && tile.revealed !== false) {
    const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
    const t = Math.min(5, Math.max(1, tile.tier ?? rarityId));
    if (tile.tier !== undefined || tile.rarity !== undefined || tile.rarityId !== undefined) node.dataset.tier = String(t);
    node.dataset.rarity = RARITY_TIERS[rarityId].name;
    node.dataset.rarityId = String(rarityId);
    const eq = classifyItemEquippability(
      { kind: tile.kind, slot: tile.slot, ownerClass: tile.def?.ownerClass, armorClass: tile.def?.armorClass },
      tile.activeClassId
    );
    const cat = tile.equipCategory ?? eq.category;
    node.dataset.equipCategory = cat;
    node.dataset.equippable = String(cat === 'equip_gear' || cat === 'equip_utility');
    if (cat === 'equip_wrong_class') node.classList.add('is-wrong-class');
  }
}

/** Reveal pulse: a slot the sim has just revealed pulses in its tier colour for `REVEAL_MS` (T4/T5 stronger). */
function applyRevealPulse(node: HTMLElement, tile: GridTileData, scope = ''): void {
  if (tile.empty) return;
  const key = `${scope}|${tile.loc}`;
  if (tile.revealed === false) {
    seenUnrevealed.add(key);
    return;
  }
  if (!seenUnrevealed.delete(key)) return;
  const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
  node.style.setProperty('--rc-reveal-ms', `${REVEAL_MS}ms`);
  node.classList.add('is-revealing');
  if (rarityId >= 4) node.classList.add('is-revealing--rare');
  const clear = () => node.classList.remove('is-revealing', 'is-revealing--rare');
  node.addEventListener('animationend', clear, { once: true });
  if (typeof window !== 'undefined') window.setTimeout(clear, REVEAL_MS + 80);
}

/** Hover / focus show the ledger, a touch long-press opens the sheet. Shared by tiles and rows. */
export function bindItemLedger(node: HTMLElement, tile: GridTileData, cb: GridTileCallbacks): { longPressed: () => boolean } {
  const host = cb.tooltip;
  let swallowClick = false;
  if (!host || tile.empty || tile.revealed === false || !tile.itemId) return { longPressed: () => false };
  const input = tileToLedgerInput(tile);
  node.addEventListener('pointerenter', (ev) => {
    if (ev.pointerType === 'touch') return;
    host.show(input, ev.clientX, ev.clientY);
  });
  node.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'touch') host.position(ev.clientX, ev.clientY);
  });
  node.addEventListener('pointerleave', (ev) => {
    if (ev.pointerType !== 'touch') host.hide();
  });
  node.addEventListener('focus', () => {
    const r = node.getBoundingClientRect();
    host.show(input, r.right, r.top);
  });
  node.addEventListener('blur', () => host.hide());

  // Touch: long-press opens the ledger sheet (LONG_PRESS_MS). The click that follows is swallowed.
  let timer: number | undefined;
  let startX = 0;
  let startY = 0;
  const cancel = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };
  node.addEventListener('pointerdown', (ev) => {
    swallowClick = false; // a new press starts clean: a swallowed click that never came must not eat the next tap
    if (ev.pointerType !== 'touch') return;
    startX = ev.clientX;
    startY = ev.clientY;
    cancel();
    timer = window.setTimeout(() => {
      timer = undefined;
      // The drawer may have rebuilt this tile while the finger was down: a detached node must not open a sheet.
      if (!node.isConnected) return;
      swallowClick = true;
      host.openSheet(input);
    }, LONG_PRESS_MS);
  });
  node.addEventListener('pointermove', (ev) => {
    if (timer !== undefined && Math.hypot(ev.clientX - startX, ev.clientY - startY) > LONG_PRESS_SLOP_PX) cancel();
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave'] as const) node.addEventListener(name, cancel);
  node.addEventListener('contextmenu', (ev) => {
    if (swallowClick || timer !== undefined) ev.stopImmediatePropagation();
  });
  node.addEventListener(
    'click',
    (ev) => {
      if (!swallowClick) return;
      swallowClick = false;
      ev.stopImmediatePropagation();
      ev.preventDefault();
    },
    true
  );
  return { longPressed: () => swallowClick };
}

function bindDrag(node: HTMLElement, tile: GridTileData, cb: GridTileCallbacks): void {
  if (!tile.empty && tile.revealed !== false && !tile.disabled && !tile.locked) {
    node.draggable = true;
    node.addEventListener('dragstart', (ev) => {
      if (!ev.dataTransfer) return;
      activeDragLoc = tile.loc;
      ev.dataTransfer.setData(DRAG_MIME, tile.loc);
      ev.dataTransfer.setData('text/plain', tile.loc);
      ev.dataTransfer.effectAllowed = 'move';
      node.classList.add('is-dragging');
      cb.tooltip?.hide();
    });
    node.addEventListener('dragend', () => {
      activeDragLoc = null;
      node.classList.remove('is-dragging');
    });
  }
  if (!tile.disabled && !tile.locked && cb.onDropOnTile) {
    node.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      const allowed = cb.onCanDropOnTile && activeDragLoc ? cb.onCanDropOnTile(activeDragLoc, tile.loc) : true;
      // SPEC-0018: the client does not block the move. An illegal target shows the coral preview, the drop still
      // fires, and the sim refusal path runs (shake + reason).
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      node.classList.toggle('is-drop', allowed);
      node.classList.toggle('is-drop-no', !allowed);
    });
    node.addEventListener('dragleave', () => node.classList.remove('is-drop', 'is-drop-no'));
    node.addEventListener('drop', (ev) => {
      ev.preventDefault();
      node.classList.remove('is-drop', 'is-drop-no');
      const fromLoc = activeDragLoc || ev.dataTransfer?.getData(DRAG_MIME) || ev.dataTransfer?.getData('text/plain');
      activeDragLoc = null;
      if (fromLoc && fromLoc !== tile.loc) cb.onDropOnTile!(fromLoc, tile.loc);
    });
  }
}

/** Plays the refused shake on a slot (`.is-refused`, 300 ms). The reason text is SPEC-0017's. */
export function flashRefused(node: Element | null): void {
  if (!node) return;
  node.classList.remove('is-refused');
  void (node as HTMLElement).offsetWidth; // restart the animation on repeated refusals
  node.classList.add('is-refused');
  if (typeof window !== 'undefined') window.setTimeout(() => node.classList.remove('is-refused'), 400);
}

/**
 * Builds one item slot. Interactive by default (a `button`); `inert` makes a plain `span` for art that sits inside
 * another control. The tile never prints the item name: the ledger (`itemLedger.ts`) does.
 */
export function createItemSlot(tile: GridTileData, cb: GridTileCallbacks = {}, opts: ItemSlotOptions = {}): HTMLElement {
  const node: HTMLElement = document.createElement(opts.inert ? 'span' : 'button');
  if (node instanceof HTMLButtonElement) {
    node.type = 'button';
    node.disabled = Boolean(tile.disabled);
  }
  applyTileAttributes(node, tile, opts);
  fillTile(node, tile, opts);
  if (isTouchLayout()) node.dataset.touch = '1';
  applyRevealPulse(node, tile, opts.scope);
  if (opts.inert) return node;

  bindDrag(node, tile, cb);
  if (tile.locked) return node;
  const press = bindItemLedger(node, tile, cb);

  node.addEventListener('click', (ev) => {
    if (tile.disabled || press.longPressed()) return;
    if (ev.shiftKey && cb.onQuickAction && !tile.empty && tile.revealed !== false) {
      ev.preventDefault();
      cb.onQuickAction(tile, ev);
      return;
    }
    cb.onClick?.(tile, ev);
  });
  node.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (tile.disabled || tile.empty || tile.revealed === false) return;
    cb.onQuickAction?.(tile, ev);
  });
  return node;
}
