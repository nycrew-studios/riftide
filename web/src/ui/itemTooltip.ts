import type { ItemDef, MetaCatalog, MetaItemInstance, ServerClassId } from '../meta/types';
import { itemArtImg } from './art';
import { buildItemLedgerHtml, ledgerTier } from './itemLedger';

/** Painted item icon markup; CSS scales it to fill inventory tiles, `size` is the inline fallback. */
export function itemGlyph(
  def?: ItemDef | null,
  fallbackKind = '',
  fallbackSlot = '',
  size = 28
): string {
  return itemArtImg(def, fallbackKind, fallbackSlot, size);
}

export interface TooltipItemInput {
  itemId: string;
  name: string;
  kind: string;
  slot: string;
  rarity: string;
  tier: number;
  value: number;
  count: number;
  maxStack: number;
  massG: number;
  fir?: boolean;
  /** Found in this raid, not extracted yet (GDD §5.2). */
  foundInRaid?: boolean;
  dur?: [number, number];
  def?: ItemDef;
  compareDef?: ItemDef;
  perks?: number[];
  mythicPassiveId?: number | null;
  hint?: string;
  activeClassId?: ServerClassId;
}

/** What an item slot needs from the ledger: hover / focus shows it, a touch long-press opens the sheet. */
export interface ItemLedgerHost {
  show(item: TooltipItemInput, clientX: number, clientY: number): void;
  position(clientX: number, clientY: number): void;
  hide(): void;
  openSheet(item: TooltipItemInput): void;
  closeSheet(): void;
}

export interface ItemLedgerHostOptions {
  /** Docked: a static `.rc-ledger` pane inside `parent` (hub Vault & Kit). Otherwise it floats beside the pointer. */
  docked?: boolean;
  context?: 'hub' | 'raid';
}

const DOCK_PROMPT =
  '<p class="rc-ledger__kicker">Item ledger</p><p class="rc-ledger__body">Hover or focus an item to read its ledger. Long-press on touch.</p>';

/**
 * The item ledger host (SPEC-0012): the `.rc-ledger` pane that replaces the floating tooltip.
 * Floating beside the pointer, docked in a pane, or a bottom sheet on touch (long-press).
 * The class keeps its old name so every `tooltip` call site keeps working.
 */
export class ItemTooltipHost implements ItemLedgerHost {
  readonly element: HTMLElement;
  protected readonly docked: boolean;
  protected readonly context: 'hub' | 'raid';
  protected visible = false;
  protected sheetOpen = false;
  private outsideHandler: ((ev: Event) => void) | null = null;

  constructor(parent: HTMLElement = document.body, opts: ItemLedgerHostOptions = {}) {
    this.docked = Boolean(opts.docked);
    this.context = opts.context ?? 'hub';
    this.element = document.createElement('article');
    this.element.className = `rc-ledger rc-ledger--item${this.docked ? ' rc-ledger--dock' : ' rc-ledger--float'}${this.context === 'raid' ? ' rc-raid' : ''}`;
    this.element.setAttribute(this.docked ? 'aria-live' : 'role', this.docked ? 'polite' : 'tooltip');
    if (this.docked) this.element.innerHTML = DOCK_PROMPT;
    else this.element.hidden = true;
    this.element.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('[data-act="sheet-close"]')) this.closeSheet();
    });
    parent.append(this.element);
  }

  show(item: TooltipItemInput, clientX: number, clientY: number): void {
    if (this.sheetOpen) return;
    this.element.innerHTML = buildItemLedgerHtml(item, { context: this.context });
    this.element.dataset.tier = String(ledgerTier(item));
    this.element.classList.add('is-swap');
    this.visible = true;
    if (this.docked) return;
    this.element.hidden = false;
    this.position(clientX, clientY);
  }

  position(clientX: number, clientY: number): void {
    if (!this.visible || this.docked || this.sheetOpen) return;
    const pad = 14;
    const w = this.element.offsetWidth || 300;
    const h = this.element.offsetHeight || 220;
    let x = clientX + 16;
    let y = clientY + 14;
    if (x + w + pad > window.innerWidth) x = Math.max(pad, clientX - w - 16);
    if (y + h + pad > window.innerHeight) y = Math.max(pad, window.innerHeight - h - pad);
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
  }

  hide(): void {
    if (this.sheetOpen || !this.visible) return;
    this.visible = false;
    if (this.docked) this.element.innerHTML = DOCK_PROMPT;
    else this.element.hidden = true;
  }

  /** Touch: the ledger as a bottom sheet with a close button. Tap outside, the close button or Escape closes it. */
  openSheet(item: TooltipItemInput): void {
    this.closeSheet();
    this.element.innerHTML = buildItemLedgerHtml(item, { context: this.context, sheet: true });
    this.element.dataset.tier = String(ledgerTier(item));
    this.element.classList.add('is-sheet');
    this.element.setAttribute('role', 'dialog');
    this.element.removeAttribute('aria-live');
    this.element.removeAttribute('style');
    this.element.hidden = false;
    this.sheetOpen = true;
    this.visible = true;
    this.outsideHandler = (ev) => {
      if (ev instanceof KeyboardEvent) {
        if (ev.key === 'Escape') {
          // One Esc closes only the sheet, not the drawer behind it.
          ev.stopPropagation();
          this.closeSheet();
        }
      } else if (!this.element.contains(ev.target as Node)) {
        this.closeSheet();
      }
    };
    document.addEventListener('pointerdown', this.outsideHandler, true);
    document.addEventListener('keydown', this.outsideHandler, true);
  }

  closeSheet(): void {
    if (!this.sheetOpen) return;
    this.sheetOpen = false;
    this.element.classList.remove('is-sheet');
    if (this.outsideHandler) {
      document.removeEventListener('pointerdown', this.outsideHandler, true);
      document.removeEventListener('keydown', this.outsideHandler, true);
      this.outsideHandler = null;
    }
    this.visible = true;
    if (this.docked) {
      this.element.setAttribute('role', 'region');
      this.element.setAttribute('aria-live', 'polite');
    }
    this.hide();
  }
}

export function buildTooltipFromInstance(
  catalog: MetaCatalog | null,
  inst: MetaItemInstance,
  compareId?: string | null,
  hint?: string,
  activeClassId?: ServerClassId
): TooltipItemInput {
  const def = catalog?.items.get(inst.id);
  const compareDef = compareId ? catalog?.items.get(compareId) : undefined;
  return {
    itemId: inst.id,
    name: def?.name ?? inst.id.replace(/_/g, ' '),
    kind: def?.kind ?? 'unknown',
    slot: def?.slot ?? 'none',
    rarity: def?.rarity ?? 'common',
    tier: def?.tier ?? 1,
    value: def?.value ?? 0,
    count: inst.count,
    maxStack: def?.stack ?? 1,
    massG: def?.massG ?? 500,
    fir: inst.fir,
    dur: inst.dur,
    perks: inst.perks,
    mythicPassiveId: inst.mythicPassiveId,
    def,
    compareDef: compareDef && compareDef.id !== def?.id ? compareDef : undefined,
    hint,
    activeClassId,
  };
}
