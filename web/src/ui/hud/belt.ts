// SPEC-0013 Tactical Belt: exactly CONSUMABLE_BELT_SIZE (4) dark `ItemSlot` tiles with a keycap each (keys 1-4), a count, a
// radial fill while the hero drinks (SPEC-0002 `drinkProgress()`), and `flashRefused(i)` for the refusal look (SPEC-0017).
import { buildConsumableBelt, CONSUMABLE_BELT_SIZE, lastBeltUseIndex, type ConsumableSlot } from '../../sim/consumables';
import type { ActorSnapshot, HeroInventoryInfo } from '../../sim/types';
import { beltSlotLabel, createItemSlot, type GridTileData } from '../itemSlot';
import { DrinkSlotView } from '../hpBar';
import { flashRefusedClass } from './kitBar';
import { beltKeycaps } from './kitModel';

interface BeltCell {
  cell: HTMLElement;
  host: HTMLElement;
  sig: string;
}

/** The tile a belt slot shows: potion art, tier band, count. Name and stats live in the ledger, never over the art. */
export function beltTile(slot: ConsumableSlot, index: number): GridTileData {
  if (slot.kind === 'empty' || slot.count <= 0) {
    return { loc: `belt:${index}`, empty: true, slotLabel: beltSlotLabel(index), glyph: 'vial' };
  }
  return {
    loc: `belt:${index}`,
    empty: false,
    itemId: slot.itemName,
    name: slot.label,
    kind: 'potion',
    tier: slot.tier ?? 1,
    count: slot.count,
  };
}

export class TacticalBelt {
  readonly element: HTMLElement;
  private readonly cells: BeltCell[] = [];
  private readonly drink = new DrinkSlotView();

  constructor(private readonly onUse: (slotIndex: number) => void) {
    this.element = document.createElement('div');
    this.element.className = 'hud-belt';
    this.element.id = 'consumable-belt';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Tactical belt');
    const caps = beltKeycaps();
    for (let i = 0; i < CONSUMABLE_BELT_SIZE; i++) {
      const cell = document.createElement('span');
      cell.className = 'hud-cell';
      cell.dataset.slot = String(i);
      const host = document.createElement('span');
      host.className = 'hud-belt__tile';
      const fill = document.createElement('span');
      fill.className = 'hud-slot-fill';
      fill.setAttribute('aria-hidden', 'true');
      const key = document.createElement('span');
      key.className = 'rc-key rc-key--sm';
      key.textContent = caps[i];
      cell.append(host, fill, key);
      this.element.append(cell);
      this.cells.push({ cell, host, sig: '' });
    }
  }

  /** The cell (tile + fill + keycap) of belt slot `i`: Phase 5 pins a refusal toast above it. */
  cellEl(i: number): HTMLElement {
    return this.cells[i].cell;
  }

  /** The tile button of belt slot `i`. */
  tileEl(i: number): HTMLElement | null {
    return this.cells[i].host.firstElementChild as HTMLElement | null;
  }

  /** The keycap texts, in slot order. */
  keycaps(): string[] {
    return this.cells.map((c) => c.cell.querySelector('.rc-key')?.textContent ?? '');
  }

  /** A refused press on slot `i`: coral outline and a 2×4 px shake for 160 ms. Phase 5 calls it from the sim refusal event. */
  flashRefused(i: number): void {
    const tile = this.tileEl(i);
    if (tile) flashRefusedClass(tile);
  }

  /** SPEC-0013 §3: the belt stays in the DOM while downed, dimmed by CSS and not interactive. */
  setDowned(downed: boolean): void {
    this.element.classList.toggle('is-downed', downed);
    this.element.setAttribute('aria-disabled', downed ? 'true' : 'false');
  }

  /** SPEC-0002: the hero's drink ended before its commit; the potion was kept. */
  flashInterrupted(): void {
    this.drink.flashInterrupted();
  }

  render(inv: HeroInventoryInfo | null, tonicCdTicks: number, hero: ActorSnapshot | null): void {
    const belt = buildConsumableBelt(inv);
    const tonicOnCd = tonicCdTicks > 0;
    for (let i = 0; i < this.cells.length; i++) {
      const slot = belt[i];
      const c = this.cells[i];
      const empty = !slot || slot.kind === 'empty' || slot.count <= 0;
      const sig = empty ? 'empty' : `${slot.itemName}|${slot.count}|${slot.tier ?? ''}`;
      if (sig !== c.sig) {
        c.sig = sig;
        const tile = createItemSlot(beltTile(slot, i), { onClick: () => this.onUse(i) }, { dark: true, badges: false });
        tile.addEventListener('click', () => tile.blur()); // a focused button would swallow the next Space (dodge)
        c.host.replaceChildren(tile);
      }
      c.cell.classList.toggle('is-empty', empty);
      c.cell.classList.toggle('is-cooling', !empty && slot.kind === 'tonic' && tonicOnCd);
    }
    // The drink fills the tile that started it (the last belt use if it holds a potion, else the first potion: the H key).
    const used = lastBeltUseIndex();
    const drinkIdx = belt[used]?.kind === 'tonic' ? used : belt.findIndex((b) => b.kind === 'tonic');
    this.drink.render(this.cells.map((c) => c.cell), drinkIdx, hero);
  }
}
