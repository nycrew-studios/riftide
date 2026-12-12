/**
 * Base for the hub tabs built on `ListLedgerView` (SPEC-0016): Sanctuary, Class, Store, Merchants, Market.
 * A tab only builds a `ListLedgerModel` from the snapshot and maps the verb to a backend call.
 * The base owns the view, the sub-tab state, deep-link selection and the key routing (keys run only while the tab is shown).
 * Esc is routed by the hub shell (`handleEscape`), so the view does not act on it (`hostHandlesEscape`).
 */
import type { WardrobeStage } from './wardrobeStage';
import type { MetaBackend, MetaSnapshot, MetaTabTarget } from '../../meta/types';
import { createItemSlot, isTouchLayout, type GridTileData } from '../itemSlot';
import type { ActionOutcome, ListLedgerModel, ListRowSpec, SkinCellSpec, TileSpec } from '../riftcut/listLedgerModel';
import { ListLedgerView, type TileSize } from '../riftcut/listLedgerView';
import { Dom, tileEl } from '../riftcut/listLedgerParts';

export interface LedgerTabHost {
  wardrobe?: WardrobeStage;
  /** Open another hub tab (Store → Class with a hero, Class → Store with a skin). */
  open(target: MetaTabTarget): void;
  /** Esc prompt: back to Dive. */
  back(): void;
  /** True while a hub modal (account, friends, debug) is open: the screen's keys do nothing. */
  isBlocked?(): boolean;
}

export abstract class LedgerTab<A> {
  readonly element: HTMLElement;
  protected readonly view: ListLedgerView<A>;
  protected tab: string;
  protected subTab = '';
  /** Redraw every N ms while shown (timers such as the Scout Roost countdown). 0 = off. */
  protected tickMs = 0;
  private active = false;
  private tick: number | undefined;
  private model: ListLedgerModel<A> | null = null;
  private readonly dom = new Dom(document);

  protected constructor(
    protected readonly backend: MetaBackend,
    protected readonly host: LedgerTabHost,
    pageClass: string,
    firstTab = ''
  ) {
    this.tab = firstTab;
    this.element = document.createElement('div');
    this.element.className = `meta-page meta-ledger-page ${pageClass}`;
    this.view = new ListLedgerView<A>(
      {
        onVerb: (row, action) => this.finish(this.run(action, row)),
        onAux: (cell) => this.finish(this.runAux(cell)),
        onTab: (id, level) => {
          if (level === 'sub') this.subTab = id;
          else this.tab = id;
          this.render(this.backend.getSnapshot());
        },
        onInput: (rowId, inputId, value) => this.onInput(rowId, inputId, value),
        onSearch: (text) => this.onSearch(text),
        onExtra: (id, row) => this.onExtra(id, row),
        onBack: () => this.host.back(),
        onSelect: (row) => { this.onSelectRow(row); this.updatePreview(); },
      },
      {
        touch: isTouchLayout(),
        hostHandlesEscape: true,
        isBlocked: () => this.host.isBlocked?.() ?? false,
        renderTile: (tile, ctx) => this.renderTile(tile, ctx.size, ctx.state),
      }
    );
    this.element.append(this.view.element);
    if (pageClass === 'meta-class-page') {
      const update = () => queueMicrotask(() => this.updatePreview());
      this.view.element.addEventListener('focusin', update);
      this.view.element.addEventListener('focusout', update);
    }
  }

  private updatePreview(): void {
    const stage = this.host.wardrobe;
    if (!stage || !this.active || !this.model) return;
    const row = this.view.selectedRow;
    if (this.model.screen === 'store') {
      stage.show(this.view.element, row?.id);
    } else if (this.model.screen === 'class') {
      const focused = (document.activeElement as HTMLElement | null)?.dataset.skin;
      const cells = row?.aux?.cells ?? [];
      const skin = cells.find(c => c.id === focused) ?? cells.find(c => c.equipped);
      stage.show(this.view.element, skin?.id);
    }
  }

  protected abstract build(snap: MetaSnapshot): ListLedgerModel<A>;
  protected abstract run(action: A | undefined, row: ListRowSpec<A>): ActionOutcome;
  protected runAux(cell: SkinCellSpec<A>): ActionOutcome {
    return this.run(cell.action, this.view.selectedRow as ListRowSpec<A>);
  }
  protected onInput(_rowId: string, _inputId: string, _value: number | null): void {}
  protected onSearch(_text: string): void {}
  protected onExtra(_id: string, _row: ListRowSpec<A> | undefined): ActionOutcome | void {}
  /** The selected row changed (keys, tap, or a model refresh with another row). Do not rebuild the model synchronously here. */
  protected onSelectRow(_row: ListRowSpec<A> | undefined): void {}

  /** `setModel` on every snapshot: the view keeps the selected row by id. */
  render(snap: MetaSnapshot): void {
    this.model = this.build(snap);
    this.view.setModel(this.model);
    this.updatePreview();
  }

  /** The tab is shown (keys on) or hidden (keys off). */
  setActive(on: boolean): void {
    this.active = on;
    if (!on) this.host.wardrobe?.hide(this.view.element);
    window.clearInterval(this.tick);
    this.tick = undefined;
    if (on) {
      this.view.attachKeys();
      if (this.tickMs > 0) this.tick = window.setInterval(() => this.rebuild(), this.tickMs);
    } else this.view.detachKeys();
  }

  /** Deep link: select a row by id (Store → Class hero, Class → Store skin). */
  selectRow(id: string | undefined): void {
    if (!id || !this.model) return;
    const idx = this.model.rows.findIndex((r) => r.id === id);
    if (idx >= 0) this.view.select(idx);
  }

  /** Deep link: focus a picker tile of the selected row. */
  protected focusAux(id: string): boolean {
    return this.view.focusAux(id);
  }

  protected rebuild(): void {
    this.render(this.backend.getSnapshot());
  }

  private finish(outcome: ActionOutcome): ActionOutcome {
    const nav = outcome.navigate;
    if (nav) this.host.open({ tab: nav.screen, classId: nav.heroClass, skinId: nav.skinId });
    return outcome;
  }

  /** Item tiles use the SPEC-0012 item slot; everything else (station art, hero portraits, skins) uses the plate tile. */
  private renderTile(tile: TileSpec, size: TileSize, state?: string): HTMLElement {
    const def = tile.itemId ? this.backend.catalog.items.get(tile.itemId) : undefined;
    if (!tile.itemId || !def) return tileEl(this.dom, tile, size, state);
    const data: GridTileData = {
      loc: `ll:${tile.itemId}`,
      empty: false,
      itemId: tile.itemId,
      name: def.name,
      kind: def.kind,
      slot: def.slot,
      rarity: def.rarity,
      tier: def.tier,
      value: def.value,
      count: tile.count ?? 1,
      maxStack: def.stack,
      massG: def.massG,
      fir: tile.fir,
      dur: tile.dur,
      def,
      revealed: true,
    };
    const slot = createItemSlot(data, {}, { inert: true, badges: false });
    slot.classList.add('rc-ll__tile', `rc-ll__tile--${size}`);
    return slot;
  }
}
