/**
 * Raid loot panels (SPEC-0018): the coffer column at the left edge, the satchel at the right edge, the world visible between
 * them. This facade keeps the `LootDrawer` API that `ui/hud.ts` uses; the coffer is `cofferPanel.ts`, the satchel
 * `satchelPanel.ts`, the ledger `lootLedger.ts`, Take all `takeAll.ts`. Presentation only: every move is a raid action the sim
 * accepts or refuses (`combat_core`), and a refusal is pinned by `RaidFeedback` beside the slot that was used (SPEC-0017).
 */
import { playerClassToServer } from '../../meta/catalog';
import type { MetaCatalog, ServerClassId } from '../../meta/types';
import type { BodyContainerInfo, ChestContainerInfo, FloorPileInfo, HeroInventoryInfo, ItemSlotInfo, PlayerClassId } from '../../sim/types';
import { resolveCanonicalRarityId } from '../itemSlot';
import { buildCofferPanel, type CofferModel, type CofferSting } from './cofferPanel';
import { LootLedgerHost } from './lootLedger';
import { buildSatchelPanel, type SatchelTab } from './satchelPanel';
import { isTakeAllKey, leftInCofferText, planTakeAll } from './takeAll';
import { applySelection, checkSafePocketItem, el, WORN_SLOT_BY_NAME, type PanelHandlers, type TileCtx } from './lootTiles';
import './loot.css';
import './lootCoffer.css';
import './lootSatchel.css';
import './lootTouch.css';

// Re-exported for the tests that pin the Safe Pocket preview and the container summary.
export { checkSafePocketItem, summarizeContainerForQuickScan } from './lootTiles';
export type { ContainerScanSummary, SafePocketCheckResult } from './lootTiles';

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
  /** A pinned notice beside a control ("Satchel full · 3 left in the coffer" on Take all): the HUD's refusal toasts. */
  onNotice?: (anchor: HTMLElement, text: string) => void;
}

/** How long a "Rare find" sting stays at the top of the coffer. */
const STING_MS = 3500;
/** Take all waits this long for the sim to answer before it counts what is left in the coffer. */
const TAKE_SETTLE_MS = 500;

interface Container {
  kind: 'chest' | 'body' | 'pile';
  index: number;
  slots: ItemSlotInfo[];
  scanning: boolean;
  scanningSlot: number;
  place: string;
  sub: string;
  emptyText: string;
}

const invSig = (inv: HeroInventoryInfo | null): string => {
  if (!inv) return 'B:none';
  const worn = Object.entries(inv.wornItems ?? {}).map(([k, v]) => `${k}=${v.itemId}:${v.count}:${v.livesRemaining ?? ''}`).join(',');
  const bag = inv.bag.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.livesRemaining ?? ''}-${x.foundInRaid ? 1 : 0}`).join(',');
  return `B:${inv.carriedGrams ?? 0}:${inv.encumbrance ?? ''}:${inv.safeSlot ?? 0}:${Object.entries(inv.worn).map(([k, v]) => `${k}=${v}`).join(',')}|${worn}|${bag}`;
};

export class LootDrawer {
  readonly element: HTMLElement;
  private readonly cofferMount: HTMLElement;
  private readonly satchelMount: HTMLElement;
  private readonly parent: HTMLElement;
  private readonly actions: LootDrawerActions;
  private readonly ledger: LootLedgerHost;
  private readonly handlers: PanelHandlers;
  private catalog: MetaCatalog | null = null;
  private classId: ServerClassId = 'sword';
  private selectedLoc: string | null = null;
  private tab: SatchelTab = 'gear';
  private container: Container | null = null;
  private lastInv: HeroInventoryInfo | null = null;
  private visible = false;
  private guardOpen = false;
  private cofferSig = '';
  private satchelSig = '';
  private sting: (CofferSting & { until: number }) | null = null;
  private seen: { scope: string; revealed: Set<number> } | null = null;
  private awaiting: { at: number; scope: string } | null = null;

  constructor(parent: HTMLElement, actions: LootDrawerActions) {
    this.parent = parent;
    this.actions = actions;
    this.ledger = new LootLedgerHost(document.body, {
      coffer: () => this.cofferMount.firstElementChild?.getBoundingClientRect() ?? null,
      satchel: () => this.satchelMount.firstElementChild?.getBoundingClientRect() ?? null,
    });
    this.element = el('div', 'loot-drawer rc-raid hidden');
    this.element.id = 'loot-drawer';
    this.cofferMount = el('div', 'loot-mount loot-mount--coffer');
    this.satchelMount = el('div', 'loot-mount loot-mount--satchel');
    this.element.append(this.cofferMount, this.satchelMount);
    // Pointing at empty space inside the panels drops a pinned ledger.
    this.element.addEventListener('pointerdown', (ev) => {
      if (!(ev.target as HTMLElement).closest('.rc-tile, .rc-row')) this.ledger.unpin();
    });
    this.handlers = this.makeHandlers();
    parent.append(this.element);
    // F is Take all while a container is open (E is an ability). Capture + stop: the interact key must not re-open the chest.
    window.addEventListener('keydown', this.onKey, true);
  }

  setCatalog(catalog: MetaCatalog | null): void {
    this.catalog = catalog;
    this.resetSigs();
  }

  setClassId(cid: PlayerClassId): void {
    const next = playerClassToServer(cid);
    if (next !== this.classId) {
      this.classId = next;
      this.resetSigs();
    }
  }

  private resetSigs(): void {
    this.cofferSig = '';
    this.satchelSig = '';
  }

  /** The panel nodes, for the callers that measure them. */
  get panels(): { coffer: HTMLElement | null; satchel: HTMLElement | null } {
    return { coffer: this.cofferMount.firstElementChild as HTMLElement | null, satchel: this.satchelMount.firstElementChild as HTMLElement | null };
  }

  private ctx = (): TileCtx => ({ catalog: this.catalog, classId: this.classId, inv: this.lastInv, selectedLoc: this.selectedLoc });

  render(
    visible: boolean,
    chest: ChestContainerInfo | null,
    body: BodyContainerInfo | null,
    pile: FloorPileInfo | null,
    inv: HeroInventoryInfo | null,
    place?: string | null,
  ): void {
    this.visible = visible;
    this.element.classList.toggle('hidden', !visible);
    this.parent.classList.toggle('is-looting', visible);
    if (!visible) {
      this.parent.classList.remove('is-looting-coffer');
      this.ledger.reset();
      this.selectedLoc = null;
      this.guardOpen = false;
      this.awaiting = null;
      this.container = null;
      this.seen = null;
      return;
    }
    this.lastInv = inv;
    this.container = this.toContainer(chest, body, pile, place);
    this.parent.classList.toggle('is-looting-coffer', Boolean(this.container));
    this.trackReveals();
    this.settleTakeAll();
    if (this.sting && Date.now() > this.sting.until) this.sting = null;

    const c = this.container;
    const cSig = c
      ? `${c.kind}:${c.index}:${c.scanning}:${c.scanningSlot}:${c.place}:${this.guardOpen}:${this.sting?.name ?? ''}:${c.slots.map((x) => `${x.slot}-${x.itemId}-${x.count}-${x.revealed}`).join(',')}:${inv?.carriedGrams ?? 0}`
      : 'none';
    const sSig = `${this.classId}|${Boolean(c)}|${invSig(inv)}`;
    if (`${cSig}|${this.classId}` !== this.cofferSig) {
      this.cofferSig = `${cSig}|${this.classId}`;
      this.rebuildCoffer();
    }
    if (sSig !== this.satchelSig) {
      this.satchelSig = sSig;
      this.rebuildSatchel();
    }
  }

  private toContainer(chest: ChestContainerInfo | null, body: BodyContainerInfo | null, pile: FloorPileInfo | null, place?: string | null): Container | null {
    if (chest) {
      return { kind: 'chest', index: chest.index, slots: chest.slots, scanning: chest.scanning, scanningSlot: chest.scanningSlot ?? -1, place: place || 'Chest', sub: 'Chest', emptyText: 'The chest is empty' };
    }
    if (body) {
      return {
        kind: 'body',
        index: body.index,
        slots: body.slots,
        scanning: body.scanning,
        scanningSlot: body.scanningSlot ?? -1,
        place: place || body.ownerName,
        sub: body.isMonster ? 'Slain foe' : 'Fallen raider',
        emptyText: 'Picked clean',
      };
    }
    if (pile) {
      return { kind: 'pile', index: pile.index, slots: pile.slots, scanning: false, scanningSlot: -1, place: 'Ground pile', sub: `Pile ${pile.index + 1}`, emptyText: 'The pile is empty' };
    }
    return null;
  }

  /** A slot that turns revealed at T4/T5 sets the sting. A container seen for the first time is not stung (it was revealed before). */
  private trackReveals(): void {
    const c = this.container;
    if (!c) {
      this.seen = null;
      return;
    }
    const scope = `${c.kind}:${c.index}`;
    const now = new Set(c.slots.filter((s) => s.revealed).map((s) => s.slot));
    if (!this.seen || this.seen.scope !== scope) {
      this.seen = { scope, revealed: now };
      this.sting = null;
      return;
    }
    for (const s of c.slots) {
      if (!s.revealed || this.seen.revealed.has(s.slot)) continue;
      const rid = resolveCanonicalRarityId(undefined, s.tier);
      if (rid >= 4) this.sting = { name: s.displayName, rarityId: rid as 4 | 5, until: Date.now() + STING_MS };
    }
    this.seen.revealed = now;
  }

  private rebuildCoffer(): void {
    const c = this.container;
    const keep = this.cofferMount.querySelector<HTMLElement>('.loot-list')?.scrollTop ?? 0;
    this.cofferMount.replaceChildren();
    if (!c) return;
    const m: CofferModel = { kind: c.kind, index: c.index, place: c.place, sub: c.sub, slots: c.slots, scanning: c.scanning, scanningSlot: c.scanningSlot, emptyText: c.emptyText };
    this.cofferMount.append(
      buildCofferPanel(m, {
        ctx: this.ctx,
        tooltip: this.ledger,
        onTake: (slot) => this.takeSlot(slot),
        onTakeAll: () => this.requestTakeAll(),
        onTakeFit: () => this.sendTakes(this.plan()?.fit ?? [], false),
        onTakeAnyway: () => this.sendTakes(this.plan()?.all ?? [], true),
        onGuardCancel: () => this.setGuard(false),
        guardOpen: this.guardOpen,
        sting: this.sting,
      }),
    );
    const list = this.cofferMount.querySelector<HTMLElement>('.loot-list');
    if (list) list.scrollTop = keep;
  }

  private rebuildSatchel(): void {
    const keep = this.satchelMount.querySelector<HTMLElement>('.loot-sat__body')?.scrollTop ?? 0;
    this.ledger.hide();
    this.satchelMount.replaceChildren(
      buildSatchelPanel(this.ctx(), this.handlers, { withCoffer: Boolean(this.container), tab: this.tab }, (t) => this.setTab(t)),
    );
    const body = this.satchelMount.querySelector<HTMLElement>('.loot-sat__body');
    if (body) body.scrollTop = keep;
    applySelection(this.satchelMount, this.selectedLoc);
  }

  private setTab(t: SatchelTab): void {
    this.tab = t;
    const root = this.satchelMount.firstElementChild as HTMLElement | null;
    if (!root) return;
    root.dataset.tab = t;
    for (const b of root.querySelectorAll<HTMLElement>('.loot-tabs [data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === t));
  }

  // ---- Take all -------------------------------------------------------------------------------------------------------

  private plan() {
    const c = this.container;
    if (!c) return null;
    return planTakeAll(c.slots, this.lastInv?.carriedGrams ?? 0, this.lastInv?.weightLimitGrams);
  }

  private takeSlot(slot: number): void {
    const c = this.container;
    if (!c) return;
    if (c.kind === 'chest') this.actions.onTakeChestItem(c.index, slot);
    else if (c.kind === 'body') this.actions.onTakeBodyItem(c.index, slot);
    else this.actions.onTakePileItem(c.index, slot);
  }

  private setGuard(on: boolean): void {
    if (this.guardOpen === on) return;
    this.guardOpen = on;
    this.cofferSig = '';
    this.rebuildCoffer(); // at once: the guard must not wait for the next HUD frame
  }

  /** Take all: nothing while searching; over the carry limit it asks first; otherwise one take per revealed slot, in order. */
  private requestTakeAll(): void {
    const c = this.container;
    const plan = this.plan();
    if (!c || !plan || c.scanning || plan.all.length === 0 || this.guardOpen) return;
    if (plan.overLimit) {
      this.setGuard(true);
      return;
    }
    this.sendTakes(plan.all, true);
  }

  private sendTakes(slots: readonly number[], checkLeft: boolean): void {
    const c = this.container;
    this.setGuard(false);
    if (!c) return;
    for (const s of slots) this.takeSlot(s);
    if (checkLeft && slots.length > 0) this.awaiting = { at: Date.now(), scope: `${c.kind}:${c.index}` };
  }

  /** After a Take all the sim has answered: revealed slots still in the coffer mean the satchel was full. */
  private settleTakeAll(): void {
    const a = this.awaiting;
    const c = this.container;
    if (!a || Date.now() - a.at < TAKE_SETTLE_MS) return;
    this.awaiting = null;
    if (!c || a.scope !== `${c.kind}:${c.index}`) return;
    const left = c.slots.filter((s) => s.revealed).length;
    const btn = this.cofferMount.querySelector<HTMLElement>('#loot-take-all-btn');
    if (left > 0 && btn) this.actions.onNotice?.(btn, leftInCofferText(left));
  }

  private readonly onKey = (ev: KeyboardEvent): void => {
    if (!this.visible || !this.container || !isTakeAllKey(ev)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    this.requestTakeAll();
  };

  /** For tests and teardown. */
  destroy(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.element.remove();
  }

  // ---- Moves ----------------------------------------------------------------------------------------------------------

  private resolveLocItem(loc: string): { kind?: string } | null {
    const [kind, rest] = loc.split(':');
    const inv = this.lastInv;
    if (kind === 'bag') return inv?.bag.find((b) => b.slot === Number(rest)) ?? null;
    if (kind === 'worn') {
      const item = inv?.wornItems?.[rest];
      if (item) return item;
      const wId = inv?.worn[rest];
      if (!wId) return null;
      const def = this.catalog?.items.get(wId);
      return { kind: def?.kind ?? (rest === 'weapon' ? 'weapon' : 'armour') };
    }
    if (kind === 'container') return this.container?.slots.find((s) => s.slot === Number(rest)) ?? null;
    return null;
  }

  /** Drag preview only (coral outline on the Safe Pocket). The drop is sent either way; the sim refuses it. */
  private canDropLoc(fromLoc: string, toLoc: string): boolean {
    const [toKind, toRest] = toLoc.split(':');
    if (toKind === 'bag' && Number(toRest) === (this.lastInv?.safeSlot ?? 0)) return checkSafePocketItem(this.resolveLocItem(fromLoc)).allowed;
    return true;
  }

  private handleDropInRaid(fromLoc: string, toLoc: string): void {
    const [fromKind, fromRest] = fromLoc.split(':');
    const [toKind, toRest] = toLoc.split(':');
    if (fromKind === 'container') {
      this.takeSlot(Number(fromRest));
      return;
    }
    if (toKind === 'drop') {
      if (fromKind === 'bag') this.actions.onDropBagSlot(Number(fromRest));
      else if (fromKind === 'worn') {
        const idx = WORN_SLOT_BY_NAME[fromRest];
        if (idx !== undefined) this.actions.onDropWornSlot(idx);
      }
      return;
    }
    if (fromKind === 'bag' && toKind === 'worn') {
      this.actions.onEquipBagSlot(Number(fromRest));
      return;
    }
    if (fromKind === 'worn' && toKind === 'bag') {
      const idx = WORN_SLOT_BY_NAME[fromRest];
      if (idx !== undefined) this.actions.onUnequipWornSlot(idx);
      return;
    }
    if (fromKind === 'bag' && toKind === 'bag') {
      const fromSlot = Number(fromRest);
      const toSlot = Number(toRest);
      const src = this.lastInv?.bag.find((b) => b.slot === fromSlot);
      const dst = this.lastInv?.bag.find((b) => b.slot === toSlot);
      if (!src) return;
      // No client rule (SPEC-0018 AC-4): a weapon dropped on the Safe Pocket is sent; the sim says REFUSE_SAFE_SLOT.
      if (!dst) this.actions.onSplitBagSlot(fromSlot, toSlot, src.count);
      else if (dst.itemId === src.itemId) this.actions.onMergeBagSlot(fromSlot, toSlot, 0);
    }
  }


  private makeHandlers(): PanelHandlers {
    return {
      tooltip: this.ledger,
      selected: () => this.selectedLoc,
      select: (loc) => {
        this.selectedLoc = loc;
        applySelection(this.element, loc);
        if (loc === null) this.ledger.unpin(); // a finished move drops the pinned ledger
      },
      drop: (from, to) => this.handleDropInRaid(from, to),
      canDrop: (from, to) => this.canDropLoc(from, to),
      split: (slot, target, count) => this.actions.onSplitBagSlot(slot, target, count),
      equipBag: (slot) => this.actions.onEquipBagSlot(slot),
      unequipWorn: (name) => {
        const idx = WORN_SLOT_BY_NAME[name];
        if (idx !== undefined) this.actions.onUnequipWornSlot(idx);
      },
      dropBag: (slot) => this.actions.onDropBagSlot(slot),
      sortBag: () => this.actions.onSortBag(),
      close: () => {
        this.ledger.reset();
        this.actions.onClose();
      },
      modalHost: this.element,
    };
  }
}
