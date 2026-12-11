import { isSafePocketAllowedKind, RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';
import { playerClassToServer } from '../meta/catalog';
import { classifyItemEquippability } from '../meta/rules';
import {
  WORN_SLOT_ORDER,
  type MetaCatalog,
  type ServerClassId,
  type WornSlotName,
} from '../meta/types';
import {
  WORN_SLOT,
  type BodyContainerInfo,
  type ChestContainerInfo,
  type FloorPileInfo,
  type HeroInventoryInfo,
  type ItemSlotInfo,
  type PlayerClassId,
} from '../sim/types';
import {
  createPaperDoll,
  openStackSplitModal,
  type BeltSlotSpec,
} from './inventoryGrid';
import {
  beltSlotLabel,
  createItemSlot,
  DRAG_MIME,
  flashRefused,
  resolveCanonicalRarityId,
  SAFE_POCKET_LABEL,
  type GridTileData,
} from './itemSlot';
import { ItemTooltipHost } from './itemTooltip';
import { UI_ICONS } from './icons';
import './lootSlots.css';

export interface SafePocketCheckResult {
  allowed: boolean;
  reason?: string;
}

export function checkSafePocketItem(
  item: { kind?: string; name?: string; displayName?: string } | null | undefined
): SafePocketCheckResult {
  if (!item) return { allowed: true };
  const kind = item.kind ?? '';
  if (!isSafePocketAllowedKind(kind)) {
    const label = item.displayName || item.name || 'Item';
    return {
      allowed: false,
      reason: `SAFE POCKET REJECTED: ${label} (${kind.toUpperCase()}) — Weapons & Armor cannot be pocketed.`,
    };
  }
  return { allowed: true };
}

export interface ContainerScanSummary {
  totalGold: number;
  revealedCount: number;
  highestRarity: CanonicalRarityId;
  highestLabel: string;
}

export function summarizeContainerForQuickScan(slots: ItemSlotInfo[]): ContainerScanSummary {
  let totalGold = 0;
  let revealedCount = 0;
  let highestRarity: CanonicalRarityId = 1;
  for (const s of slots) {
    if (!s.revealed) continue;
    revealedCount++;
    totalGold += s.value * s.count;
    const rid = resolveCanonicalRarityId(undefined, s.tier);
    if (rid > highestRarity) highestRarity = rid;
  }
  return {
    totalGold,
    revealedCount,
    highestRarity,
    highestLabel: RARITY_TIERS[highestRarity].label,
  };
}

export interface LootDrawerActions {
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem: (bodyIdx: number, slot: number) => void;
  onTakePileItem: (pileIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number) => void;
  onUnequipWornSlot: (wornSlotIdx: number) => void;
  onDropBagSlot: (bagSlot: number) => void;
  onDropWornSlot: (wornSlotIdx: number) => void;
  onSplitBagSlot: (bagSlot: number, targetSlot: number, count: number) => void;
  onMergeBagSlot: (fromSlot: number, toSlot: number, count: number) => void;
  onSortBag: () => void;
  onClose: () => void;
}

const WORN_SLOT_BY_NAME: Record<string, number> = {
  weapon: WORN_SLOT.WEAPON,
  head: WORN_SLOT.HEAD,
  body: WORN_SLOT.BODY,
  shield: WORN_SLOT.SHIELD,
  legs: WORN_SLOT.LEGS,
  hands: WORN_SLOT.HANDS,
  feet: WORN_SLOT.FEET,
  back: WORN_SLOT.BACK,
  necklace: 8,
  ring: 9,
  ring_2: 10,
  utility_1: WORN_SLOT.UTILITY_1,
  utility_2: WORN_SLOT.UTILITY_2,
  utility_3: WORN_SLOT.UTILITY_3,
  utility_4: WORN_SLOT.UTILITY_4,
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmtKg(grams: number): string {
  return `${(grams / 1000).toFixed(1)}kg`;
}

/**
 * Upgraded Epic 5B in-raid grid inventory & side-by-side extraction looting drawer.
 * Shares the exact same tile-grid, worn paper-doll, Safe Pocket, tooltip, and drag-and-drop
 * primitives (`inventoryGrid.ts` + `itemTooltip.ts`) used in the Meta Hub Inventory tab!
 */
export class LootDrawer {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly rejectBannerEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly actions: LootDrawerActions;
  private readonly tooltip: ItemTooltipHost;
  private catalog: MetaCatalog | null = null;
  private classId: ServerClassId = 'sword';
  private selectedLoc: string | null = null;
  private lastSig = '';
  private activeContainerKind: 'chest' | 'body' | 'pile' | null = null;
  private activeContainerIdx = -1;
  private activeContainerSlots: ItemSlotInfo[] = [];
  private lastInv: HeroInventoryInfo | null = null;
  private safePocketRejectUntil = 0;

  constructor(parent: HTMLElement, actions: LootDrawerActions) {
    this.actions = actions;
    this.tooltip = new ItemTooltipHost(document.body, { context: 'raid' });

    this.element = el('div', 'hud-panel loot-drawer loot-grid-drawer rc-raid hidden');
    this.element.id = 'loot-drawer';

    const header = el('div', 'loot-header');
    const titleWrap = el('div', 'loot-title-wrap');
    this.titleEl = el('span', 'loot-title', 'GEAR & PACK');
    this.hintEl = el('span', 'loot-header-hint', 'Weapons & Armor stay risk-on · Safe Pocket accepts keys & valuables');
    titleWrap.append(this.titleEl, this.hintEl);

    const closeBtn = el('button', 'pill-btn', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      this.tooltip.hide();
      this.actions.onClose();
    });
    header.append(titleWrap, closeBtn);

    this.rejectBannerEl = el('div', 'safe-pocket-reject-banner hidden');
    this.rejectBannerEl.id = 'safe-pocket-reject-banner';
    this.rejectBannerEl.setAttribute('role', 'alert');

    this.bodyEl = el('div', 'loot-drawer-content');
    this.element.append(header, this.rejectBannerEl, this.bodyEl);
    parent.append(this.element);
  }

  setCatalog(catalog: MetaCatalog | null): void {
    this.catalog = catalog;
    this.lastSig = '';
  }

  setClassId(cid: PlayerClassId): void {
    const next = playerClassToServer(cid);
    if (next !== this.classId) {
      this.classId = next;
      this.lastSig = '';
    }
  }

  render(
    visible: boolean,
    chest: ChestContainerInfo | null,
    body: BodyContainerInfo | null,
    pile: FloorPileInfo | null,
    inv: HeroInventoryInfo | null
  ): void {
    this.element.classList.toggle('hidden', !visible);
    if (!visible) {
      this.tooltip.hide();
      this.selectedLoc = null;
      return;
    }

    const hasContainer = Boolean(chest || body || pile);
    this.element.classList.toggle('side-by-side', hasContainer);
    this.lastInv = inv;

    if (this.safePocketRejectUntil > 0 && Date.now() > this.safePocketRejectUntil) {
      this.safePocketRejectUntil = 0;
      this.rejectBannerEl.classList.add('hidden');
      this.element.querySelector('.rc-tile.is-safe')?.classList.remove('is-refused');
    }

    if (chest) {
      this.activeContainerKind = 'chest';
      this.activeContainerIdx = chest.index;
      this.activeContainerSlots = chest.slots;
    } else if (body) {
      this.activeContainerKind = 'body';
      this.activeContainerIdx = body.index;
      this.activeContainerSlots = body.slots;
    } else if (pile) {
      this.activeContainerKind = 'pile';
      this.activeContainerIdx = pile.index;
      this.activeContainerSlots = pile.slots;
    } else {
      this.activeContainerKind = null;
      this.activeContainerIdx = -1;
      this.activeContainerSlots = [];
    }

    const cSig = chest
      ? `C:${chest.index}:${chest.scanning}:${chest.scanningSlot ?? -1}:${Math.round((chest.scanProgress ?? 0) * 20)}:${chest.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.revealed}`).join(',')}`
      : 'C:none';
    const bSig = body
      ? `D:${body.index}:${body.scanning}:${body.scanningSlot ?? -1}:${Math.round((body.scanProgress ?? 0) * 20)}:${body.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.revealed}`).join(',')}`
      : 'D:none';
    const pSig = pile
      ? `P:${pile.index}:${pile.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}`).join(',')}`
      : 'P:none';
    const invSig = inv
      ? `B:${inv.carriedGrams ?? 0}:${inv.encumbrance ?? 'light'}:${Object.entries(inv.worn).map(([k, v]) => `${k}=${v}`).join(',')}:${inv.bag.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.foundInRaid ? 1 : 0}`).join(',')}`
      : 'B:none';

    const sig = `${this.classId}|${this.selectedLoc ?? ''}|${cSig}|${bSig}|${pSig}|${invSig}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.tooltip.hide();
    this.bodyEl.innerHTML = '';

    if (chest) {
      this.titleEl.textContent = chest.scanning ? 'SEARCHING CHEST…' : 'VAULT CHEST · LOOTING';
    } else if (body) {
      const prefix = body.isMonster ? 'SLAIN FOE' : 'FALLEN RAIDER';
      this.titleEl.textContent = body.scanning
        ? `SEARCHING ${body.ownerName.toUpperCase()}…`
        : `${prefix} · ${body.ownerName.toUpperCase()}`;
    } else if (pile) {
      this.titleEl.textContent = `GROUND LOOT PILE #${pile.index + 1}`;
    } else {
      this.titleEl.textContent = 'WORN GEAR, SAFE POCKET & PACK';
    }

    const cols = el('div', hasContainer ? 'loot-split-cols' : 'loot-single-col');

    if (chest) {
      cols.append(
        this.buildContainerPane(
          'CONTAINER',
          chest.slots,
          chest.scanning,
          chest.scanningSlot ?? -1,
          chest.scanProgress ?? 0,
          'Chest is empty',
          (slot) => this.actions.onTakeChestItem(chest.index, slot)
        )
      );
    } else if (body) {
      cols.append(
        this.buildContainerPane(
          body.isMonster ? 'MONSTER DROPS' : `${body.ownerName.toUpperCase()}'S KIT`,
          body.slots,
          body.scanning,
          body.scanningSlot ?? -1,
          body.scanProgress ?? 0,
          'Body has been picked clean',
          (slot) => this.actions.onTakeBodyItem(body.index, slot)
        )
      );
    } else if (pile) {
      cols.append(
        this.buildContainerPane(
          'GROUND PICKUP',
          pile.slots,
          false,
          -1,
          0,
          'Pile is empty',
          (slot) => this.actions.onTakePileItem(pile.index, slot)
        )
      );
    }

    cols.append(this.buildHeroPane(inv, hasContainer));
    this.bodyEl.append(cols);
  }

  private itemSlotToTile(
    loc: string,
    item: ItemSlotInfo,
    opts: {
      safePocket?: boolean;
      scanning?: boolean;
      scanProgress?: number;
      hint?: string;
    } = {}
  ): GridTileData {
    const def = this.catalog?.items.get(item.name);
    const wornSlotName = item.wornSlot as WornSlotName;
    const wornId = wornSlotName && this.lastInv?.worn[wornSlotName];
    const compareDef = wornId && wornId !== item.name ? this.catalog?.items.get(wornId) : undefined;
    return {
      loc,
      empty: false,
      itemId: item.name,
      name: item.displayName,
      kind: def?.kind ?? item.kind,
      slot: def?.slot ?? item.wornSlot,
      rarity: def?.rarity ?? (item.tier >= 3 ? 'rare' : 'common'),
      tier: item.tier,
      value: item.value,
      count: item.count,
      maxStack: item.maxStack ?? def?.stack ?? 1,
      massG: item.massG ?? def?.massG ?? 500,
      fir: item.extracted || item.foundInRaid,
      dur: item.maxLives ? [item.livesRemaining ?? item.maxLives, item.maxLives] : undefined,
      perks: item.perks,
      mythicPassiveId: item.mythicPassiveId,
      def,
      compareDef,
      revealed: item.revealed,
      scanning: opts.scanning,
      scanProgress: opts.scanProgress,
      safePocket: opts.safePocket,
      selected: this.selectedLoc === loc,
      hint: opts.hint,
      activeClassId: this.classId,
    };
  }

  private buildContainerPane(
    heading: string,
    slots: ItemSlotInfo[],
    scanning: boolean,
    scanningSlot: number,
    scanProgress: number,
    emptyText: string,
    onTake: (slot: number) => void
  ): HTMLElement {
    const pane = el('div', 'loot-pane container-pane');
    const head = el('div', 'loot-pane-head');
    head.append(el('span', 'drawer-sec-title', `${heading} (${slots.length})`));

    const summary = summarizeContainerForQuickScan(slots);
    const scanPill =
      summary.revealedCount > 0
        ? el(
            'span',
            `loot-quick-summary rarity-${summary.highestRarity}`,
            `${summary.highestLabel.toUpperCase()} · ${summary.totalGold}g`
          )
        : null;
    if (scanPill) head.append(scanPill);
    const revealedSlots = slots.filter((s) => s.revealed);
    const takeAllBtn = el('button', 'pill-btn active take-all-btn', `Take All (${revealedSlots.length})`);
    takeAllBtn.type = 'button';
    takeAllBtn.id = 'loot-take-all-btn';
    takeAllBtn.disabled = revealedSlots.length === 0;
    takeAllBtn.addEventListener('click', () => {
      for (const s of revealedSlots) onTake(s.slot);
    });
    head.append(takeAllBtn);
    pane.append(head);

    if (scanning) {
      const scanBar = el('div', 'scan-progress-wrap');
      const pct = Math.round(Math.max(0, Math.min(1, scanProgress)) * 100);
      scanBar.innerHTML = `
        <div class="scan-progress-lbl"><span>Searching…</span><span>${pct}%</span></div>
        <div class="scan-progress-track"><div class="scan-progress-fill" style="width:${pct}%"></div></div>
      `;
      pane.append(scanBar);
    }

    if (slots.length === 0) {
      pane.append(el('div', 'loot-empty', scanning ? 'Searching container…' : emptyText));
      return pane;
    }

    const grid = el('div', 'inv-grid container-grid');
    const totalCells = Math.max(12, Math.ceil(slots.length / 4) * 4);
    const bySlot = new Map<number, ItemSlotInfo>();
    slots.forEach((s) => bySlot.set(s.slot, s));

    for (let i = 0; i < totalCells; i++) {
      const item = bySlot.get(i);
      const loc = `container:${i}`;
      const tile: GridTileData = item
        ? this.itemSlotToTile(loc, item, {
            scanning: scanning && item.slot === scanningSlot,
            scanProgress,
            hint: 'Click, Shift-click, Right-click, or Drag to Pack to take',
          })
        : { loc, empty: true };
      const node = createItemSlot(tile, {
        tooltip: this.tooltip,
        onClick: (t) => {
          if (!t.empty && t.revealed !== false) onTake(i);
        },
        onQuickAction: (t) => {
          if (!t.empty && t.revealed !== false) onTake(i);
        },
      });
      grid.append(node);
    }
    pane.append(grid);
    return pane;
  }

  private resolveLocItem(loc: string): { kind?: string; name?: string; displayName?: string } | null {
    const [kind, rest] = loc.split(':');
    if (kind === 'bag') {
      return this.lastInv?.bag.find((b) => b.slot === Number(rest)) ?? null;
    }
    if (kind === 'worn') {
      const item = this.lastInv?.wornItems?.[rest];
      if (item) return item;
      const wId = this.lastInv?.worn[rest];
      if (!wId) return null;
      const def = this.catalog?.items.get(wId);
      return { kind: def?.kind ?? (rest === 'weapon' ? 'weapon' : 'armour'), name: wId, displayName: def?.name ?? wId };
    }
    if (kind === 'container') {
      return this.activeContainerSlots.find((s) => s.slot === Number(rest)) ?? null;
    }
    return null;
  }

  private canDropLoc(fromLoc: string, toLoc: string): boolean {
    const [toKind, toRest] = toLoc.split(':');
    const safeIdx = this.lastInv?.safeSlot ?? 0;
    if (toKind === 'bag' && Number(toRest) === safeIdx) {
      return checkSafePocketItem(this.resolveLocItem(fromLoc)).allowed;
    }
    return true;
  }

  public triggerSafePocketRejection(reason: string): void {
    this.rejectBannerEl.textContent = reason;
    this.rejectBannerEl.classList.remove('hidden');
    this.safePocketRejectUntil = Date.now() + 3500;
    flashRefused(this.element.querySelector('.rc-tile.is-safe'));
  }

  private handleDropInRaid(fromLoc: string, toLoc: string): void {
    const [fromKind, fromRest] = fromLoc.split(':');
    const [toKind, toRest] = toLoc.split(':');
    const safeIdx = this.lastInv?.safeSlot ?? 0;

    if (toKind === 'bag' && Number(toRest) === safeIdx) {
      const check = checkSafePocketItem(this.resolveLocItem(fromLoc));
      if (!check.allowed) {
        this.triggerSafePocketRejection(check.reason!);
        return;
      }
    }

    // Drag from container -> bag or worn
    if (fromKind === 'container') {
      const cSlot = Number(fromRest);
      if (this.activeContainerKind === 'chest') this.actions.onTakeChestItem(this.activeContainerIdx, cSlot);
      else if (this.activeContainerKind === 'body') this.actions.onTakeBodyItem(this.activeContainerIdx, cSlot);
      else if (this.activeContainerKind === 'pile') this.actions.onTakePileItem(this.activeContainerIdx, cSlot);
      return;
    }

    // Drag to floor drop zone
    if (toKind === 'drop') {
      if (fromKind === 'bag') this.actions.onDropBagSlot(Number(fromRest));
      else if (fromKind === 'worn') {
        const idx = WORN_SLOT_BY_NAME[fromRest];
        if (idx !== undefined) this.actions.onDropWornSlot(idx);
      }
      return;
    }

    // Bag -> Worn
    if (fromKind === 'bag' && toKind === 'worn') {
      this.actions.onEquipBagSlot(Number(fromRest));
      return;
    }

    // Worn -> Bag
    if (fromKind === 'worn' && toKind === 'bag') {
      const idx = WORN_SLOT_BY_NAME[fromRest];
      if (idx !== undefined) this.actions.onUnequipWornSlot(idx);
      return;
    }

    // Bag -> Bag (move to empty slot or merge onto matching stack)
    if (fromKind === 'bag' && toKind === 'bag') {
      const fromSlot = Number(fromRest);
      const toSlot = Number(toRest);
      const src = this.lastInv?.bag.find((b) => b.slot === fromSlot);
      const dst = this.lastInv?.bag.find((b) => b.slot === toSlot);
      if (!src) return;
      if (!dst) {
        this.actions.onSplitBagSlot(fromSlot, toSlot, src.count);
      } else if (dst.itemId === src.itemId) {
        this.actions.onMergeBagSlot(fromSlot, toSlot, 0);
      }
    }
  }

  private buildHeroPane(inv: HeroInventoryInfo | null, compact: boolean): HTMLElement {
    const pane = el('div', 'loot-pane hero-pane');
    if (!inv) {
      pane.append(el('div', 'loot-empty', 'No inventory loaded'));
      return pane;
    }

    // Weight, bulk & stats summary
    const carried = inv.carriedGrams ?? 0;
    const limit = inv.weightLimitGrams ?? 30000;
    const pct = Math.min(100, Math.round((carried / Math.max(1, limit)) * 100));
    const enc = inv.encumbrance ?? 'light';
    const runPct = Math.round(((inv.runPermille ?? 1000) / 1000) * 100);
    const weightBox = el('div', `weight-box enc-${enc}`);
    weightBox.innerHTML = `
      <div class="weight-head">
        <span>CARRY ${fmtKg(carried)} / ${fmtKg(limit)}</span>
        <span class="enc-badge enc-${enc}">${enc.toUpperCase()} · ${runPct}% SPD</span>
      </div>
      <div class="weight-track"><div class="weight-fill enc-${enc}" style="width:${pct}%"></div></div>
      <div class="weight-meta">DMG ${(inv.damagePermille / 10).toFixed(0)}% · ARM ${(inv.armourPermille / 10).toFixed(0)}% · BULK ${inv.bulkPoints ?? 0} · HAUL ${inv.haulValue}g</div>
    `;
    pane.append(weightBox);

    // Worn Loadout Paper-Doll
    const wornTiles: Partial<Record<WornSlotName, GridTileData>> = {};
    for (const slot of WORN_SLOT_ORDER) {
      const item = inv.wornItems?.[slot];
      if (item) {
        wornTiles[slot] = this.itemSlotToTile(`worn:${slot}`, item, {
          hint: 'Right-click or Drag to Pack to unequip · Drag to Drop Zone to drop',
        });
      }
    }
    const beltSlots: BeltSlotSpec[] = [0, 1, 2, 3].map((i) => {
      const slotName = `utility_${i + 1}` as WornSlotName;
      const uItem = inv.wornItems?.[slotName];
      if (uItem) {
        return {
          loc: `worn:${slotName}`,
          label: beltSlotLabel(i),
          tile: this.itemSlotToTile(`worn:${slotName}`, uItem, {
            hint: 'Right-click / Drag to Pack to unequip · Drag to Drop Zone to drop',
          }),
        };
      }
      return {
        loc: `worn:${slotName}`,
        label: beltSlotLabel(i),
      };
    });

    const doll = createPaperDoll({
      classId: this.classId,
      tiles: wornTiles,
      compact: true,
      mode: 'raid_phase1',
      beltSlots,
      callbacks: {
        tooltip: this.tooltip,
        onClick: (tile) => {
          if (this.selectedLoc && this.selectedLoc.startsWith('bag:')) {
            this.handleDropInRaid(this.selectedLoc, tile.loc);
            this.selectedLoc = null;
            this.lastSig = '';
          } else if (!tile.empty) {
            this.selectedLoc = this.selectedLoc === tile.loc ? null : tile.loc;
            this.lastSig = '';
          }
        },
        onQuickAction: (tile) => {
          const slotName = tile.loc.split(':')[1];
          const idx = WORN_SLOT_BY_NAME[slotName];
          if (idx !== undefined) this.actions.onUnequipWornSlot(idx);
        },
        onDropOnTile: (from, to) => this.handleDropInRaid(from, to),
        onCanDropOnTile: (from, to) => this.canDropLoc(from, to),
      },
    });

    const packSection = el('div', 'hero-pack-section');
    // Pack Header + Safe Pocket indicator + Sort + Drop Zone
    const safeSlotIdx = inv.safeSlot ?? 0;
    const packHead = el('div', 'drawer-sec-head');
    const packTitle = el('span', 'drawer-sec-title meta-head-with-ico');
    packTitle.innerHTML = `PACK & ${UI_ICONS.lock(12)} SAFE (${inv.bag.length}/${inv.bagSlots ?? 50})`;
    packHead.append(packTitle);
    const headBtns = el('div', 'loot-btn-row');
    const sortBtn = el('button', 'pill-btn', 'Sort');
    sortBtn.type = 'button';
    sortBtn.id = 'sort-bag-btn';
    sortBtn.addEventListener('click', () => this.actions.onSortBag());

    const dropZone = el('button', 'pill-btn danger-btn drop-zone-btn', 'Drop');
    dropZone.type = 'button';
    dropZone.title = 'Click to drop selected item, or drag any item here';
    dropZone.addEventListener('click', () => {
      if (this.selectedLoc) {
        this.handleDropInRaid(this.selectedLoc, 'drop:0');
        this.selectedLoc = null;
        this.lastSig = '';
      }
    });
    dropZone.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      dropZone.classList.remove('drag-over');
      const from = ev.dataTransfer?.getData(DRAG_MIME) || ev.dataTransfer?.getData('text/plain');
      if (from) this.handleDropInRaid(from, 'drop:0');
    });
    headBtns.append(sortBtn, dropZone);
    packHead.append(headBtns);
    packSection.append(packHead);

    // Pack Grid (Slot 0 = highlighted Safe Pocket, followed by pack slots — large enough to avoid scrolling)
    const bagBySlot = new Map<number, ItemSlotInfo>();
    for (const item of inv.bag) bagBySlot.set(item.slot, item);
    const highestUsed = inv.bag.reduce((m, it) => Math.max(m, it.slot), 0);
    const colsPerRow = compact ? 6 : 8;
    const minSlots = compact ? 24 : 32;
    const displaySlots = Math.min(
      inv.bagSlots ?? 50,
      Math.max(minSlots, Math.ceil((highestUsed + colsPerRow) / colsPerRow) * colsPerRow)
    );

    const bagGrid = el('div', `inv-grid raid-bag-grid${compact ? ' compact' : ''}`);
    for (let s = 0; s < displaySlots; s++) {
      const item = bagBySlot.get(s);
      const loc = `bag:${s}`;
      const isSafe = s === safeSlotIdx;
      const itemDef = item ? this.catalog?.items.get(item.name) : undefined;
      const itemEq = item
        ? classifyItemEquippability(
            {
              kind: itemDef?.kind ?? item.kind,
              slot: itemDef?.slot ?? item.wornSlot,
              ownerClass: itemDef?.ownerClass,
              armorClass: itemDef?.armorClass,
            },
            this.classId
          )
        : null;
      const tile: GridTileData = item
        ? this.itemSlotToTile(loc, item, {
            safePocket: isSafe,
            hint: itemEq?.equippable
              ? 'Right-click / Shift-click to Equip · Drag to move · Alt-click to Split'
              : itemEq?.category === 'equip_wrong_class'
                ? 'Class-locked weapon · Cannot equip on active hero'
                : item.count > 1
                  ? 'Drag to move/merge · Alt-click to Split · Right-click to Drop'
                  : 'Drag to Safe Pocket (Slot 0) or Drop Zone',
          })
        : {
            loc,
            empty: true,
            safePocket: isSafe,
            slotLabel: isSafe ? SAFE_POCKET_LABEL : `Pack slot ${s + 1}`,
          };

      const node = createItemSlot(tile, {
        tooltip: this.tooltip,
        onClick: (t, ev) => {
          if (ev.altKey && !t.empty && (t.count ?? 1) > 1) {
            openStackSplitModal(this.element, t.name ?? 'Stack', t.count ?? 2, (qty) => {
              this.actions.onSplitBagSlot(s, -1, qty);
            });
            return;
          }
          if (this.selectedLoc && this.selectedLoc !== loc) {
            this.handleDropInRaid(this.selectedLoc, loc);
            this.selectedLoc = null;
            this.lastSig = '';
            return;
          }
          if (!t.empty) {
            this.selectedLoc = this.selectedLoc === loc ? null : loc;
            this.lastSig = '';
          }
        },
        onQuickAction: (t) => {
          if (t.empty || !item) return;
          if (itemEq?.equippable) {
            this.actions.onEquipBagSlot(s);
          } else if (
            !isSafe &&
            (item.kind === 'valuable' || item.kind === 'key') &&
            !bagBySlot.has(safeSlotIdx)
          ) {
            this.actions.onSplitBagSlot(s, safeSlotIdx, item.count);
          } else {
            this.actions.onDropBagSlot(s);
          }
        },
        onDropOnTile: (from, to) => this.handleDropInRaid(from, to),
        onCanDropOnTile: (from, to) => this.canDropLoc(from, to),
      });
      bagGrid.append(node);
    }
    packSection.append(bagGrid);

    // Always lay out Worn Paper-Doll and Pack side-by-side so everything fits without scrolling!
    const splitHero = el('div', `hero-pack-cols${compact ? ' side-by-side-hero' : ''}`);
    splitHero.append(doll, packSection);
    pane.append(splitHero);

    return pane;
  }
}
