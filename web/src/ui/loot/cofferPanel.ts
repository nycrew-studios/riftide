/**
 * The coffer column (SPEC-0018 §3.1), left edge: a small banner with the place name, one `.rc-row` per slot
 * (`createItemRow`, SPEC-0012), skeleton rows until the sim reveals a slot, the "Rare find" sting, and Take all.
 * Search progress is never drawn here: it lives in the action bar (SPEC-0017). Row state (teal / coral title, the note) is
 * display only; the sim accepts or refuses every take.
 */
import { classifyItemEquippability } from '../../meta/rules';
import { formatKeyCode } from '../../meta/settingsStore';
import { RARITY_TIERS } from '../../shared/phase1Contract';
import type { ItemSlotInfo } from '../../sim/types';
import { createItemRow, type ItemRowInfo } from '../itemRow';
import { betterThanWorn, createItemSlot, type GridTileData } from '../itemSlot';
import type { ItemLedgerHost } from '../itemTooltip';
import { buildGuard, itemMassG, planTakeAll, type TakePlan } from './takeAll';
import { el, fmtGold, fmtKg, itemSlotToTile, summarizeContainerForQuickScan, type TileCtx } from './lootTiles';

export interface CofferModel {
  kind: 'chest' | 'body' | 'pile';
  index: number;
  /** The banner title ("Warden's coffer"). */
  place: string;
  /** The banner's small line ("Vault chest", "Fallen raider"). */
  sub: string;
  slots: ItemSlotInfo[];
  scanning: boolean;
  scanningSlot: number;
  emptyText: string;
}

export interface CofferSting {
  name: string;
  rarityId: 4 | 5;
}

export interface CofferDeps {
  ctx: () => TileCtx;
  tooltip: ItemLedgerHost;
  onTake: (slot: number) => void;
  onTakeAll: () => void;
  interactCode: string;
  onTakeFit: () => void;
  onTakeAnyway: () => void;
  onGuardCancel: () => void;
  guardOpen: boolean;
  sting: CofferSting | null;
}

/** The note and the title colour of a row, from what the client can read. Never a rule: display only. */
export function rowInfo(tile: GridTileData, ctx: TileCtx, item: ItemSlotInfo): ItemRowInfo {
  const inv = ctx.inv;
  const limit = inv?.weightLimitGrams ?? 30000;
  const base = { weightText: fmtKg(itemMassG(item)), valueText: fmtGold(item.value * Math.max(1, item.count)) };
  const eq = classifyItemEquippability({ kind: tile.kind, slot: tile.slot, ownerClass: tile.def?.ownerClass, armorClass: tile.def?.armorClass }, ctx.classId);
  if (eq.category === 'equip_wrong_class') return { ...base, state: 'short', note: 'Another class' };
  if (inv && (inv.carriedGrams ?? 0) + itemMassG(item) > limit) {
    return { ...base, state: 'short', note: `Over ${(limit / 1000).toFixed(0)} kg if taken` };
  }
  if (eq.category === 'equip_gear') {
    const slot = tile.slot ?? item.wornSlot;
    if (inv && slot && !inv.worn[slot]) return { ...base, state: 'ok', note: 'Fills an empty slot' };
    if (betterThanWorn(tile)) return { ...base, state: 'ok', note: 'Better than worn' };
    if (tile.compareDef) return { ...base, note: 'Weaker than worn' };
  }
  return base;
}

function skeletonRow(item: ItemSlotInfo, scanning: boolean, scope: string): HTMLElement {
  const li = el('li');
  const row = el('div', 'rc-row loot-skel');
  row.dataset.loc = `container:${item.slot}`;
  row.setAttribute('aria-label', 'Unrevealed item');
  if (scanning) row.setAttribute('aria-busy', 'true');
  const tile = createItemSlot({ loc: `container:${item.slot}`, empty: false, revealed: false }, {}, { inert: true, scope });
  const main = el('span', 'rc-row__main');
  main.append(el('i', 'loot-skel__bar'), el('i', 'loot-skel__bar loot-skel__bar--s'));
  row.append(tile, main, el('span'));
  li.append(row);
  return li;
}

function banner(m: CofferModel): HTMLElement {
  const b = el('div', 'rc-banner rc-banner--sm rc-banner--teal is-slam loot-banner');
  const title = el('h2', 'rc-banner__title', m.place);
  title.id = 'loot-coffer-title';
  const shards = el('span', 'rc-banner__shards');
  shards.setAttribute('aria-hidden', 'true');
  shards.append(el('i', 'rc-shard'), el('i', 'rc-shard'), el('i', 'rc-shard'));
  b.append(title, el('span', 'rc-banner__sub', m.sub), shards);
  return b;
}

function stingEl(s: CofferSting): HTMLElement {
  const p = el('p', 'rc-cut loot-sting');
  p.dataset.tier = String(s.rarityId);
  p.setAttribute('role', 'status');
  const pip = el('span', 'rc-pip');
  pip.setAttribute('aria-hidden', 'true');
  p.append(pip, el('span', undefined, `${RARITY_TIERS[s.rarityId].label} find ·`), el('b', undefined, s.name));
  return p;
}

function takeAllButton(plan: TakePlan, model: CofferModel, deps: CofferDeps): HTMLButtonElement {
  const { scanning, slots } = model;
  const incomplete = plan.all.length < slots.length;
  const b = el('button', 'rc-btn rc-btn--primary rc-btn--block loot-takeall');
  b.type = 'button';
  b.id = 'loot-take-all-btn';
  b.disabled = scanning || plan.all.length === 0;
  const stack = el('span', 'rc-btn__stack');
  if (scanning) {
    stack.append(el('span', undefined, 'Searching…'));
  } else if (plan.all.length === 0) {
    stack.append(el('span', undefined, 'Search incomplete'), el('span', 'rc-btn__sub', 'Close and reopen to continue'));
  } else {
    stack.append(el('span', undefined, incomplete ? 'Take revealed items' : 'Take all'));
    stack.append(el('span', 'rc-btn__sub', `${fmtKg(plan.totalMassG)} · ${fmtGold(plan.totalValue)}`));
  }
  b.append(stack);
  if (!b.disabled) {
    const key = el('span', 'rc-key loot-takeall__key', formatKeyCode(deps.interactCode));
    key.setAttribute('aria-hidden', 'true');
    b.append(key);
  }
  b.addEventListener('click', deps.onTakeAll);
  return b;
}

/** Builds the whole column. Rebuilt when the container changes, never per tick. */
export function buildCofferPanel(m: CofferModel, deps: CofferDeps): HTMLElement {
  const ctx = deps.ctx();
  const root = el('section', 'loot-panel loot-coffer');
  root.setAttribute('aria-labelledby', 'loot-coffer-title');
  root.append(banner(m));

  const summary = summarizeContainerForQuickScan(m.slots);
  const status = el('p', 'loot-status rc-halo');
  status.setAttribute('aria-live', 'polite');
  if (summary.revealedCount > 0) {
    const main = el('span', 'loot-status__main');
    main.append(el('b', undefined, String(summary.revealedCount)), ` find${summary.revealedCount === 1 ? '' : 's'}`);
    status.append(main, el('span', 'loot-status__aside rc-num rc-gold', fmtGold(summary.totalGold)));
    root.append(status);
  }
  if (deps.sting) root.append(stingEl(deps.sting));

  const scope = `${m.kind}:${m.index}`;
  const plan = planTakeAll(m.slots, ctx.inv?.carriedGrams ?? 0, ctx.inv?.weightLimitGrams);
  if (m.slots.length === 0) {
    const empty = el('div', 'rc-ledger loot-none');
    empty.append(el('p', 'rc-ledger__title', m.scanning ? 'Searching…' : m.emptyText));
    root.append(empty);
  } else {
    const list = el('ul', 'rc-list rc-list--rail loot-list');
    list.setAttribute('aria-label', 'Contents');
    for (const item of [...m.slots].sort((a, b) => a.slot - b.slot)) {
      if (!item.revealed) {
        list.append(skeletonRow(item, m.scanning && item.slot === m.scanningSlot, scope));
        continue;
      }
      const loc = `container:${item.slot}`;
      const tile = itemSlotToTile(ctx, loc, item, { scanning: false, hint: 'Click, Shift-click or right-click to take' });
      const row = createItemRow(
        tile,
        rowInfo(tile, ctx, item),
        {
          tooltip: deps.tooltip,
          onClick: () => deps.onTake(item.slot),
          onQuickAction: () => deps.onTake(item.slot),
        },
        scope,
      );
      const li = el('li');
      li.append(row);
      list.append(li);
    }
    root.append(list);
  }

  if (deps.guardOpen && plan.overLimit) {
    root.append(buildGuard(plan, ctx.inv?.weightLimitGrams ?? 30000, { takeFit: deps.onTakeFit, takeAnyway: deps.onTakeAnyway, cancel: deps.onGuardCancel }));
  }
  if (m.slots.length || m.scanning) root.append(takeAllButton(plan, m, deps));
  return root;
}
