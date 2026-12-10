import { computeScrapGold, isItemExtracted, itemLivesOf } from '../../meta/rules';
import {
  WORN_SLOT_ORDER,
  type MetaBackend,
  type MetaItemInstance,
  type MetaSnapshot,
  type WornSlotName,
} from '../../meta/types';
import {
  createItemTile,
  createPaperDoll,
  openStackSplitModal,
  type GridTileData,
} from '../inventoryGrid';
import type { ItemTooltipHost } from '../itemTooltip';
import { resolveEquippedSkinId } from '../../meta/skinsCatalog';
import { UI_ICONS } from '../icons';
import { buildHeroSwitcherBar } from './heroSwitcher';

type StashFilterId = 'all' | 'weapons' | 'armour' | 'supplies' | 'valuables';

const STASH_FILTERS: Array<{ id: StashFilterId; label: string; kinds: string[] }> = [
  { id: 'all', label: 'All', kinds: [] },
  { id: 'weapons', label: 'Weapons', kinds: ['weapon'] },
  { id: 'armour', label: 'Armour', kinds: ['armour'] },
  { id: 'supplies', label: 'Supplies', kinds: ['potion', 'key'] },
  { id: 'valuables', label: 'Valuables', kinds: ['valuable'] },
];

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

export class InventoryTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly tooltip: ItemTooltipHost;
  private filter: StashFilterId = 'all';
  private selectedLoc: string | null = null;
  private pendingSplit: { fromLoc: string; count: number } | null = null;
  private lastSig = '';

  constructor(backend: MetaBackend, tooltip: ItemTooltipHost) {
    this.backend = backend;
    this.tooltip = tooltip;
    this.element = el('div', 'meta-page meta-inv-page');
  }

  private instanceToTile(
    loc: string,
    inst: MetaItemInstance | null,
    snap: MetaSnapshot,
    opts: { safePocket?: boolean; dimmed?: boolean; hint?: string } = {}
  ): GridTileData {
    if (!inst) {
      return {
        loc,
        empty: true,
        safePocket: opts.safePocket,
        selected: this.selectedLoc === loc,
        slotLabel: opts.safePocket ? 'SAFE 0' : undefined,
      };
    }
    const def = this.backend.catalog.items.get(inst.id);
    const wornSlot = def?.slot as WornSlotName;
    const wornItem = wornSlot && snap.save.worn[wornSlot];
    const compareDef =
      wornItem && wornItem.id !== inst.id ? this.backend.catalog.items.get(wornItem.id) : undefined;
    const extracted = isItemExtracted(inst);
    const hasLives = Boolean(def && (def.kind === 'weapon' || def.kind === 'armour'));
    const lives = hasLives ? itemLivesOf(inst, def) : null;
    const pips = lives ? `${'●'.repeat(lives.livesRemaining)}${'○'.repeat(Math.max(0, lives.maxLives - lives.livesRemaining))}` : '';
    const badgeText = hasLives
      ? `${pips}${extracted ? ' EXT' : ''}`.trim()
      : extracted ? 'EXT' : undefined;
    return {
      loc,
      empty: false,
      itemId: inst.id,
      name: def?.name ?? inst.id,
      kind: def?.kind ?? 'unknown',
      slot: def?.slot ?? 'none',
      rarity: def?.rarity ?? 'common',
      tier: def?.tier ?? 1,
      value: def?.value ?? 0,
      count: inst.count,
      maxStack: def?.stack ?? 1,
      massG: def?.massG ?? 500,
      fir: extracted,
      dur: lives ? [lives.livesRemaining, lives.maxLives] : inst.dur,
      def,
      compareDef,
      revealed: true,
      safePocket: opts.safePocket,
      dimmed: opts.dimmed,
      selected: this.selectedLoc === loc,
      badgeText,
      hint: opts.hint,
    };
  }

  private handleTileClick(tile: GridTileData, ev: MouseEvent): void {
    // Alt-click on stack -> split modal
    if (ev.altKey && !tile.empty && (tile.count ?? 1) > 1 && !tile.loc.startsWith('worn:')) {
      openStackSplitModal(this.element, tile.name ?? 'Stack', tile.count ?? 2, (qty) => {
        this.pendingSplit = { fromLoc: tile.loc, count: qty };
        this.selectedLoc = tile.loc;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      return;
    }

    if (this.pendingSplit) {
      const { fromLoc, count } = this.pendingSplit;
      this.pendingSplit = null;
      this.selectedLoc = null;
      if (fromLoc !== tile.loc) {
        this.backend.splitOrPutSlot(fromLoc, tile.loc, count);
      } else {
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      }
      return;
    }

    if (this.selectedLoc && this.selectedLoc !== tile.loc) {
      const from = this.selectedLoc;
      this.selectedLoc = null;
      this.backend.moveSlot(from, tile.loc);
      return;
    }

    if (!tile.empty) {
      this.selectedLoc = this.selectedLoc === tile.loc ? null : tile.loc;
      this.lastSig = '';
      this.render(this.backend.getSnapshot());
    }
  }

  private handleQuickAction(tile: GridTileData): void {
    this.selectedLoc = null;
    this.pendingSplit = null;
    if (!tile.empty) {
      this.backend.quickMove(tile.loc);
    }
  }

  private handleDrop(fromLoc: string, toLoc: string): void {
    this.selectedLoc = null;
    this.pendingSplit = null;
    this.backend.moveSlot(fromLoc, toLoc);
  }

  render(snap: MetaSnapshot): void {
    const sig = `${snap.save.rev}|${snap.save.classId}|${this.filter}|${this.selectedLoc ?? ''}|${this.pendingSplit?.count ?? 0}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.tooltip.hide();
    this.element.innerHTML = '';

    const layout = el('div', 'inv-tab-layout');

    // LEFT COLUMN: Stash Grid + Filter Chips + Sort + Upgrade
    const stashCard = el('div', 'meta-card inv-stash-col');
    const usedStash = snap.save.stash.filter(Boolean).length;

    const stashHead = el('div', 'meta-card-head-row');
    stashHead.append(el('span', 'meta-card-head', `SHARED VAULT (${usedStash} / ${snap.stashCapacity})`));
    const headActions = el('div', 'inv-head-actions');
    if (this.selectedLoc) {
      const selInst = this.resolveLoc(snap, this.selectedLoc);
      const scrapInfo = selInst ? computeScrapGold(this.backend.catalog, snap.save, selInst) : null;
      if (scrapInfo?.canScrap) {
        const scrapBtn = el('button', 'pill-btn active', `Scrap Selected (+${scrapInfo.gold}g)`);
        scrapBtn.type = 'button';
        scrapBtn.id = 'inv-scrap-selected-btn';
        scrapBtn.addEventListener('click', () => {
          const target = this.selectedLoc;
          this.selectedLoc = null;
          if (target) this.backend.scrapItem(target);
        });
        headActions.append(scrapBtn);
      }
    }
    const sortStashBtn = el('button', 'pill-btn', 'Sort Vault');
    sortStashBtn.type = 'button';
    sortStashBtn.id = 'sort-stash-btn';
    sortStashBtn.addEventListener('click', () => this.backend.sortContainer('stash'));
    headActions.append(sortStashBtn);
    stashHead.append(headActions);
    stashCard.append(stashHead);

    // Filter chips
    const filterRow = el('div', 'inv-filter-row');
    for (const f of STASH_FILTERS) {
      const btn = el('button', `pill-btn${this.filter === f.id ? ' active' : ''}`, f.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.filter = f.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      filterRow.append(btn);
    }
    stashCard.append(filterRow);

    if (this.pendingSplit) {
      stashCard.append(
        el(
          'div',
          'inv-split-banner',
          `Splitting ×${this.pendingSplit.count} from ${this.pendingSplit.fromLoc} — click a destination slot`
        )
      );
    }

    // Stash Tile Grid (10–12 columns so the entire stash fits comfortably without scrolling)
    const activeFilter = STASH_FILTERS.find((f) => f.id === this.filter)!;
    const stashScroll = el('div', 'inv-stash-scroll');
    const stashGrid = el('div', 'inv-grid stash-grid');
    const visibleStashSlots = Math.min(snap.stashCapacity, Math.max(84, Math.ceil((usedStash + 24) / 12) * 12));

    for (let i = 0; i < visibleStashSlots; i++) {
      const inst = snap.save.stash[i] ?? null;
      const def = inst ? this.backend.catalog.items.get(inst.id) : null;
      const dimmed = Boolean(
        inst && activeFilter.kinds.length > 0 && def && !activeFilter.kinds.includes(def.kind)
      );
      const tile = this.instanceToTile(`stash:${i}`, inst, snap, {
        dimmed,
        hint: 'Click/Drag to move · Right-click or Shift-click to Quick-Equip/Pack · Alt-click to Split',
      });
      stashGrid.append(
        createItemTile(tile, {
          tooltip: this.tooltip,
          onClick: (t, ev) => this.handleTileClick(t, ev),
          onQuickAction: (t) => this.handleQuickAction(t),
          onDropOnTile: (from, to) => this.handleDrop(from, to),
        })
      );
    }
    stashScroll.append(stashGrid);
    stashCard.append(stashScroll);

    // Stash Upgrade Footer
    const nextUp = this.backend.catalog.stash.upgrades[snap.save.stashUpgrades];
    const upBar = el('div', 'inv-upgrade-bar');
    if (nextUp) {
      const mats = nextUp.items
        .map((r) => `${r.count}× ${this.backend.catalog.items.get(r.id)?.name ?? r.id}`)
        .join(', ');
      upBar.innerHTML = `<div class="inv-up-info"><strong>Expand Stash (+${nextUp.rows * this.backend.catalog.stash.columns} slots)</strong><span>${nextUp.gold}g + ${mats}</span></div>`;
      const upBtn = el('button', 'pill-btn active', 'Upgrade Stash');
      upBtn.type = 'button';
      upBtn.id = 'upgrade-stash-btn';
      upBtn.addEventListener('click', () => this.backend.upgradeStash());
      upBar.append(upBtn);
    } else {
      upBar.innerHTML = `<div class="inv-up-info"><strong>Stash Maxed (${snap.stashCapacity} slots)</strong><span>All upgrades unlocked</span></div>`;
    }
    stashCard.append(upBar);

    // RIGHT COLUMN: Top = Paper-Doll + Stats; Bottom = Bag Grid + Safe Pocket
    const rightCol = el('div', 'inv-right-col');
    rightCol.append(buildHeroSwitcherBar(this.backend, snap));

    const topRow = el('div', 'inv-char-row');
    const dollCard = el('div', 'meta-card inv-doll-card');
    const dollHead = el('div', 'meta-card-head-row');
    dollHead.append(el('span', 'meta-card-head', 'WORN LOADOUT'));
    if (!snap.save.worn.weapon) {
      const freeBtn = el('button', 'pill-btn active', 'Take Free Kit');
      freeBtn.type = 'button';
      freeBtn.id = 'free-kit-btn';
      freeBtn.addEventListener('click', () => this.backend.takeFreeKit());
      dollHead.append(freeBtn);
    }
    dollCard.append(dollHead);

    const wornTiles: Partial<Record<WornSlotName, GridTileData>> = {};
    for (const slot of WORN_SLOT_ORDER) {
      const inst = snap.save.worn[slot] ?? null;
      if (inst) {
        wornTiles[slot] = this.instanceToTile(`worn:${slot}`, inst, snap, {
          hint: 'Right-click or Shift-click to unequip to Stash · Drag to swap',
        });
      }
    }
    const beltSlots = [0, 1, 2, 3].map((i) => {
      const slot = `utility_${i + 1}` as WornSlotName;
      return { loc: `worn:${slot}`, label: `BELT ${i + 1}`, tile: wornTiles[slot] };
    });
    dollCard.append(
      createPaperDoll({
        classId: snap.save.classId,
        skinId: resolveEquippedSkinId(snap.save.classId, snap.save.equippedSkins),
        tiles: wornTiles,
        compact: true,
        mode: 'raid_phase1',
        beltSlots,
        callbacks: {
          tooltip: this.tooltip,
          onClick: (t, ev) => this.handleTileClick(t, ev),
          onQuickAction: (t) => this.handleQuickAction(t),
          onDropOnTile: (from, to) => this.handleDrop(from, to),
        },
      })
    );

    const statsCard = el('div', 'meta-card inv-stats-card');
    statsCard.append(el('div', 'meta-card-head', 'CHARACTER STATS'));
    const s = snap.stats;
    const wtPct = Math.min(100, Math.round((s.carriedGrams / Math.max(1, s.weightLimitGrams)) * 100));
    const statsBody = el('div', 'inv-stats-list');
    statsBody.innerHTML = `
      <div class="stat-line"><span>Weapon Power</span><strong>${s.damagePct}%</strong></div>
      <div class="stat-line"><span>Armour Rating</span><strong>${s.armorRating.toFixed(2)} (${s.armorMitigationPct}%)</strong></div>
      <div class="stat-line"><span>Move Speed</span><strong>${s.speedPct}%</strong></div>
      <div class="stat-line"><span>Armour Bulk</span><strong>${s.bulkPoints} pts</strong></div>
      <div class="stat-line"><span>Gear Score</span><strong>${s.gearScore}</strong></div>
      <div class="stat-line"><span>Gold at Risk</span><strong>${s.riskGold}g (${s.riskBracket})</strong></div>
      <div class="weight-box enc-${s.encumbrance}">
        <div class="weight-head">
          <span>CARRY ${(s.carriedGrams / 1000).toFixed(1)} / ${(s.weightLimitGrams / 1000).toFixed(0)}kg</span>
          <span class="enc-badge enc-${s.encumbrance}">${s.encumbrance.toUpperCase()}</span>
        </div>
        <div class="weight-track"><div class="weight-fill enc-${s.encumbrance}" style="width:${wtPct}%"></div></div>
      </div>
      <div class="inv-controls-note">Click/Drag: Move · Shift/Right-Click: Quick-Transfer · Alt-Click: Split Stack</div>
    `;
    statsCard.append(statsBody);
    topRow.append(dollCard, statsCard);

    // Expedition Bag Grid (Slot 0 = Safe Pocket)
    const bagCard = el('div', 'meta-card inv-bag-card');
    const bagHead = el('div', 'meta-card-head-row');
    const bagUsed = snap.save.bag.filter(Boolean).length;
    const bagTitle = el('span', 'meta-card-head meta-head-with-ico');
    bagTitle.innerHTML = `EXPEDITION PACK & ${UI_ICONS.lock(12)} SAFE POCKET (${bagUsed}/${snap.save.bag.length})`;
    bagHead.append(bagTitle);
    const sortBagBtn = el('button', 'pill-btn', 'Sort Pack');
    sortBagBtn.type = 'button';
    sortBagBtn.addEventListener('click', () => this.backend.sortContainer('bag'));
    bagHead.append(sortBagBtn);
    bagCard.append(bagHead);

    const bagGrid = el('div', 'inv-grid hub-bag-grid');
    const safeCount = Math.max(1, Math.min(3, snap.save.safePocketSlots || 1));
    const displayBagSlots = Math.min(snap.save.bag.length, 40);
    for (let i = 0; i < displayBagSlots; i++) {
      const inst = snap.save.bag[i] ?? null;
      const isSafe = i < safeCount;
      const tile = this.instanceToTile(`bag:${i}`, inst, snap, {
        safePocket: isSafe,
        hint: isSafe
          ? `Safe Pocket (Slot ${i}): Protected on death (weapons/armor prohibited; strips Extracted tag)`
          : 'Auto-deposits to Shared Vault on Hero switch · Alt-click to Split',
      });
      bagGrid.append(
        createItemTile(tile, {
          tooltip: this.tooltip,
          onClick: (t, ev) => this.handleTileClick(t, ev),
          onQuickAction: (t) => this.handleQuickAction(t),
          onDropOnTile: (from, to) => this.handleDrop(from, to),
        })
      );
    }
    bagCard.append(bagGrid);

    rightCol.append(topRow, bagCard);
    layout.append(stashCard, rightCol);
    this.element.append(layout);
  }

  private resolveLoc(snap: MetaSnapshot, loc: string): MetaItemInstance | null {
    const [kind, rest] = loc.split(':');
    if (kind === 'stash') return snap.save.stash[Number(rest)] ?? null;
    if (kind === 'bag') return snap.save.bag[Number(rest)] ?? null;
    if (kind === 'worn') return snap.save.worn[rest as WornSlotName] ?? null;
    return null;
  }
}
