/**
 * The raid ledger host (SPEC-0018 §3.1): the `.rc-ledger` floats beside the hovered item on the side away from its
 * panel (a coffer item's to the right of the coffer, a satchel item's to the left of the satchel), a click pins it, and
 * on touch the Phase 2 bottom sheet opens (`openSheet`, unchanged). It is a transient pane: it may cross the centre.
 */
import { ItemTooltipHost, type TooltipItemInput } from '../itemTooltip';
import type { LootLedger } from './lootTiles';

const GAP_PX = 12;
const PAD_PX = 12;

export interface LootPanelRects {
  coffer: () => DOMRect | null;
  satchel: () => DOMRect | null;
}

export class LootLedgerHost extends ItemTooltipHost implements LootLedger {
  private pinned = false;

  constructor(
    parent: HTMLElement,
    private readonly rects: LootPanelRects,
  ) {
    super(parent, { context: 'raid' });
  }

  show(item: TooltipItemInput, clientX: number, clientY: number): void {
    this.pinned = false; // a new hover supersedes a pin
    super.show(item, clientX, clientY);
  }

  /** Keeps what is showing until `unpin()`, an Escape, or the panels close. */
  pin(): void {
    if (this.visible && !this.sheetOpen) this.pinned = true;
  }

  get isPinned(): boolean {
    return this.pinned;
  }

  unpin(): void {
    if (!this.pinned) return;
    this.pinned = false;
    this.hide();
  }

  hide(): void {
    if (this.pinned) return;
    super.hide();
  }

  /** Beside the panel the pointer is over, on its far side. The pointer's side of the screen tells which panel. */
  position(clientX: number, clientY: number): void {
    if (!this.visible || this.docked || this.sheetOpen || this.pinned) return;
    const w = this.element.offsetWidth || 300;
    const h = this.element.offsetHeight || 220;
    const coffer = this.rects.coffer();
    const satchel = this.rects.satchel();
    const fromCoffer = Boolean(coffer) && clientX < window.innerWidth / 2;
    let x: number;
    if (fromCoffer && coffer) x = coffer.right + GAP_PX;
    else if (satchel) x = satchel.left - GAP_PX - w;
    else x = clientX + 16;
    x = Math.max(PAD_PX, Math.min(x, window.innerWidth - w - PAD_PX));
    const y = Math.max(PAD_PX, Math.min(clientY - 24, window.innerHeight - h - PAD_PX));
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
  }

  /** The drawer hides or Esc: drop the pin and the sheet. */
  reset(): void {
    this.pinned = false;
    this.closeSheet();
    this.hide();
  }
}
