import { computeScrapGold, isItemExtracted, itemLivesOf } from '../../meta/rules';
import type { MetaBackend, MetaItemInstance, MetaSnapshot, WornSlotName } from '../../meta/types';
import { openStackSplitModal } from '../inventoryGrid';
import { ItemTooltipHost, type ItemLedgerHost, type TooltipItemInput } from '../itemTooltip';
import { createItemSlot, tileToLedgerInput, type GridTileCallbacks, type GridTileData } from '../itemSlot';
import { buildHeroSwitcherBar } from './heroSwitcher';
import './vaultKit.css';
import {
  buildKitPanel,
  buildLegend,
  buildPrompts,
  buildRiskPlate,
  gold,
  vkButton,
  vkEl,
  type KitTabId,
} from './vaultKitParts';

type StashFilterId = 'all' | 'weapons' | 'armour' | 'supplies' | 'valuables';

const STASH_FILTERS: Array<{ id: StashFilterId; label: string; kinds: string[] }> = [
  { id: 'all', label: 'All', kinds: [] },
  { id: 'weapons', label: 'Weapons', kinds: ['weapon'] },
  { id: 'armour', label: 'Armour', kinds: ['armour'] },
  { id: 'supplies', label: 'Supplies', kinds: ['potion', 'gadget', 'key'] },
  { id: 'valuables', label: 'Valuables', kinds: ['valuable'] },
];

/** Empty Vault cells shown after the last item (drop targets), so a drag can still land in a free slot. */
const VAULT_SPARE_CELLS = 6;

export class InventoryTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private readonly floatingTooltip: ItemTooltipHost;
  /** The docked ledger (design 2): lives in the third column, shows the hovered or the selected item. */
  private readonly dock: ItemTooltipHost;
  private readonly dockMount: HTMLElement;
  private pinned: TooltipItemInput | null = null;
  private filter: StashFilterId = 'all';
  private kitTab: KitTabId = 'gear';
  private selectedLoc: string | null = null;
  private pendingSplit: { fromLoc: string; count: number } | null = null;
  private lastSig = '';

  /** What every tile talks to: hover shows the ledger in the dock; leaving falls back to the selected item. */
  private readonly ledger: ItemLedgerHost = {
    show: (item) => this.dock.show(item, 0, 0),
    position: () => {},
    hide: () => (this.pinned ? this.dock.show(this.pinned, 0, 0) : this.dock.hide()),
    openSheet: (item) => this.dock.openSheet(item),
    closeSheet: () => this.dock.closeSheet(),
  };

  constructor(backend: MetaBackend, tooltip: ItemTooltipHost) {
    this.backend = backend;
    this.floatingTooltip = tooltip;
    this.element = vkEl('div', 'meta-page meta-inv-page vk-page');
    this.dockMount = vkEl('div', 'vk-dock');
    this.dock = new ItemTooltipHost(this.dockMount, { docked: true, context: 'hub' });
  }

  private callbacks(): GridTileCallbacks {
    return {
      tooltip: this.ledger,
      onClick: (t, ev) => this.handleTileClick(t, ev),
      onQuickAction: (t) => this.handleQuickAction(t),
      onDropOnTile: (from, to) => this.handleDrop(from, to),
    };
  }

  private instanceToTile(
    loc: string,
    inst: MetaItemInstance | null,
    snap: MetaSnapshot,
    opts: Partial<GridTileData> = {}
  ): GridTileData {
    if (!inst) {
      return { loc, empty: true, selected: this.selectedLoc === loc, ...opts };
    }
    const def = this.backend.catalog.items.get(inst.id);
    const wornSlot = def?.slot as WornSlotName;
    const wornItem = wornSlot && snap.save.worn[wornSlot];
    const compareDef =
      wornItem && wornItem.id !== inst.id ? this.backend.catalog.items.get(wornItem.id) : undefined;
    const extracted = isItemExtracted(inst);
    const hasLives = Boolean(def && (def.kind === 'weapon' || def.kind === 'armour'));
    const lives = hasLives ? itemLivesOf(inst, def) : null;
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
      perks: inst.perks,
      mythicPassiveId: inst.mythicPassiveId,
      def,
      compareDef,
      revealed: true,
      selected: this.selectedLoc === loc,
      activeClassId: snap.save.classId,
      ...opts,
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
    const sig = `${snap.save.rev}|${snap.save.classId}|${this.filter}|${this.kitTab}|${this.selectedLoc ?? ''}|${this.pendingSplit?.count ?? 0}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.floatingTooltip.hide();
    this.element.innerHTML = '';

    const selInst = this.selectedLoc ? this.resolveLoc(snap, this.selectedLoc) : null;
    this.pinned = selInst ? this.pinnedInput(selInst, snap) : null;
    if (this.pinned) this.dock.show(this.pinned, 0, 0);
    else this.dock.hide();

    const layout = vkEl('div', 'vk-layout');
    layout.append(this.buildHead(), this.buildVault(snap, selInst), this.buildKitColumn(snap));
    this.dockMount.className = 'vk-dock';
    layout.append(this.dockMount, buildPrompts());
    this.element.append(layout);
  }

  private pinnedInput(inst: MetaItemInstance, snap: MetaSnapshot): TooltipItemInput {
    const loc = this.selectedLoc ?? '';
    return tileToLedgerInput(this.instanceToTile(loc, inst, snap));
  }

  private buildHead(): HTMLElement {
    const head = vkEl('header', 'vk-head');
    const banner = vkEl('div', 'rc-banner is-slam vk-banner');
    banner.innerHTML = `<h1 class="rc-banner__title">Vault &amp; Kit</h1><span class="rc-banner__sub">Shared by all three heroes</span><span class="rc-banner__shards" aria-hidden="true"><i class="rc-shard"></i><i class="rc-shard"></i><i class="rc-shard"></i></span>`;
    head.append(banner);
    return head;
  }

  private buildVault(snap: MetaSnapshot, selInst: MetaItemInstance | null): HTMLElement {
    const col = vkEl('section', 'vk-vault');
    col.setAttribute('aria-label', 'Shared Vault');

    const bar = vkEl('div', 'vk-vault__bar');
    const tabs = vkEl('div', 'rc-tabs vk-vaulttabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Filter the Vault');
    for (const f of STASH_FILTERS) {
      const n = snap.save.stash.filter((inst) => inst && this.matches(f, inst)).length;
      const t = vkButton('rc-tab', f.label, () => {
        this.filter = f.id;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(this.filter === f.id));
      const count = vkEl('span', 'rc-tab__count', String(n));
      t.append(' ', count);
      tabs.append(t);
    }
    const actions = vkEl('div', 'vk-vault__actions');
    if (selInst && this.selectedLoc) {
      const scrap = computeScrapGold(this.backend.catalog, snap.save, selInst);
      if (scrap?.canScrap) {
        actions.append(
          vkButton('rc-btn rc-btn--teal rc-btn--sm', `Scrap (+${scrap.gold} g)`, () => {
            const target = this.selectedLoc;
            this.selectedLoc = null;
            if (target) this.backend.scrapItem(target);
          }, 'inv-scrap-selected-btn')
        );
      }
    }
    actions.append(vkButton('rc-btn rc-btn--sm', 'Sort Vault', () => this.backend.sortContainer('stash'), 'sort-stash-btn'));
    // The Vault's fill sits with its own controls, so the kit can take the whole right side.
    const plate = vkEl('div', 'rc-plate vk-vaultplate');
    plate.append(vkEl('span', 'rc-label', 'Vault'), vkEl('span', 'rc-num', `${snap.save.stash.filter(Boolean).length}/${snap.stashCapacity}`));
    actions.append(plate);
    bar.append(tabs, actions);
    col.append(bar);

    if (this.pendingSplit) {
      col.append(
        vkEl('p', 'vk-split', `Splitting ×${this.pendingSplit.count} from ${this.pendingSplit.fromLoc}: click a destination slot`)
      );
    }

    const active = STASH_FILTERS.find((f) => f.id === this.filter)!;
    const grid = vkEl('div', 'vk-vaultgrid');
    grid.setAttribute('aria-label', 'Vault items');
    const stash = snap.save.stash;
    let last = -1;
    stash.forEach((inst, i) => {
      if (inst) last = i;
    });
    const upTo = this.filter === 'all' ? Math.min(snap.stashCapacity, last + 1 + VAULT_SPARE_CELLS) : stash.length;
    let shown = 0;
    for (let i = 0; i < upTo; i++) {
      const inst = stash[i] ?? null;
      if (this.filter !== 'all' && !(inst && this.matches(active, inst))) continue;
      shown++;
      grid.append(
        createItemSlot(
          this.instanceToTile(`stash:${i}`, inst, snap, {
            hint: 'Click or drag to move · Shift-click or right-click to equip / store · Alt-click to split',
          }),
          this.callbacks(),
          { hub: true }
        )
      );
    }
    if (shown === 0) grid.append(vkEl('p', 'vk-none rc-label', 'Nothing of that kind in the Vault yet.'));
    col.append(grid, buildLegend(), this.buildUpgrade(snap));
    return col;
  }

  private buildUpgrade(snap: MetaSnapshot): HTMLElement {
    const nextUp = this.backend.catalog.stash.upgrades[snap.save.stashUpgrades];
    const bar = vkEl('div', 'vk-upgrade');
    const info = vkEl('div', 'vk-upgrade__info');
    if (nextUp) {
      const mats = nextUp.items
        .map((r) => `${r.count}× ${this.backend.catalog.items.get(r.id)?.name ?? r.id}`)
        .join(', ');
      info.append(
        vkEl('strong', undefined, `Expand Vault (+${nextUp.rows * this.backend.catalog.stash.columns} slots)`),
        vkEl('span', undefined, `${gold(nextUp.gold)} + ${mats}`)
      );
      bar.append(info, vkButton('rc-btn rc-btn--primary rc-btn--sm', 'Upgrade Vault', () => this.backend.upgradeStash(), 'upgrade-stash-btn'));
    } else {
      info.append(vkEl('strong', undefined, `Vault maxed (${snap.stashCapacity} slots)`), vkEl('span', undefined, 'All upgrades unlocked'));
      bar.append(info);
    }
    return bar;
  }

  private buildKitColumn(snap: MetaSnapshot): HTMLElement {
    const col = vkEl('div', 'vk-kitcol');
    col.append(
      buildHeroSwitcherBar(this.backend, snap),
      buildRiskPlate(snap),
      buildKitPanel(
        {
          snap,
          callbacks: this.callbacks(),
          tile: (loc, inst, opts) => this.instanceToTile(loc, inst, snap, opts),
        },
        this.kitTab,
        {
          onTab: (tab) => {
            this.kitTab = tab;
            this.lastSig = '';
            this.render(this.backend.getSnapshot());
          },
          onFreeKit: () => this.backend.takeFreeKit(),
          onSortPack: () => this.backend.sortContainer('bag'),
        }
      )
    );
    return col;
  }

  private matches(filter: { kinds: string[] }, inst: MetaItemInstance): boolean {
    if (filter.kinds.length === 0) return true;
    const def = this.backend.catalog.items.get(inst.id);
    return Boolean(def && filter.kinds.includes(def.kind));
  }

  private resolveLoc(snap: MetaSnapshot, loc: string): MetaItemInstance | null {
    const [kind, rest] = loc.split(':');
    if (kind === 'stash') return snap.save.stash[Number(rest)] ?? null;
    if (kind === 'bag') return snap.save.bag[Number(rest)] ?? null;
    if (kind === 'worn') return snap.save.worn[rest as WornSlotName] ?? null;
    return null;
  }
}
