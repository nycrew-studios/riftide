/**
 * Row variant of the ItemSlot (SPEC-0012 §3): the tile at the left of an `.rc-row` with the full, wrapping name,
 * "tier · kind", weight and value. Used by coffer rows and on touch. The row title colour is the state.
 * The state itself (fits, over the carry limit, nothing to gain) comes from the caller: it is never decided here.
 */
import { RARITY_TIERS } from '../shared/phase1Contract';
import { bindItemLedger, createItemSlot, resolveCanonicalRarityId, type GridTileCallbacks, type GridTileData } from './itemSlot';

export type ItemRowState = 'ok' | 'short' | 'maxed';

export interface ItemRowInfo {
  state?: ItemRowState;
  /** Second line after "tier ·", for example "Better than worn". Defaults to the item kind. */
  note?: string;
  weightText?: string;
  valueText?: string;
}

/** `scope` is the container identity for the reveal pulse (`chest:3`), as in `ItemSlotOptions.scope`. */
export function createItemRow(tile: GridTileData, info: ItemRowInfo = {}, cb: GridTileCallbacks = {}, scope = ''): HTMLElement {
  const rarityId = tile.rarityId ?? resolveCanonicalRarityId(tile.rarity, tile.tier);
  const tier = tile.tier && tile.tier > 0 ? tile.tier : rarityId;
  const row = document.createElement('button');
  row.type = 'button';
  row.className = `rc-row rc-row--item${info.state ? ` rc-row--${info.state}` : ''}`;
  row.dataset.loc = tile.loc;
  row.dataset.tier = String(Math.min(5, Math.max(1, tier)));
  // The row is the control; the tile inside is art only. The ledger opens from the row (hover, focus, long-press).
  const plate = createItemSlot(tile, {}, { inert: true, badges: false, scope });
  const main = document.createElement('span');
  main.className = 'rc-row__main';
  const title = document.createElement('span');
  title.className = 'rc-row__title';
  title.textContent = tile.name ?? tile.itemId ?? 'Item';
  const meta = document.createElement('span');
  meta.className = 'rc-row__meta';
  const tierName = document.createElement('span');
  tierName.className = 'rc-tiername';
  tierName.textContent = RARITY_TIERS[rarityId].label;
  meta.append(tierName, ` · ${info.note ?? tile.kind ?? ''}`);
  main.append(title, meta);
  const aside = document.createElement('span');
  aside.className = 'rc-row__aside';
  if (info.valueText) aside.append(Object.assign(document.createElement('span'), { className: 'rc-num rc-gold', textContent: info.valueText }));
  if (info.weightText) aside.append(Object.assign(document.createElement('span'), { className: 'rc-num--ui', textContent: info.weightText }));
  row.append(plate, main, aside);

  row.setAttribute('aria-label', `${title.textContent}, ${tierName.textContent} tier ${tier}${info.note ? `. ${info.note}` : ''}`);
  bindItemLedger(row, tile, cb);
  row.addEventListener('click', (ev) => cb.onClick?.(tile, ev));
  row.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    cb.onQuickAction?.(tile, ev);
  });
  return row;
}
