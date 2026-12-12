import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { ActionOutcome, ListLedgerModel, ListRowSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import {
  buildMerchantsModel,
  runMerchantAction,
  runScrap,
  type MerchantAction,
  type MerchantMode,
} from './models/merchantsModel';

/** The first S arms Scrap for this long; the second S scraps. */
export const SCRAP_ARM_MS = 3000;

/**
 * Merchants (SPEC-0016 §3.2): a tab per vendor, and Buy · Sell · Barter · Repair · Tasks under it.
 * Scrap is a Sell action (key S) and needs two presses: the first arms it ("S · Confirm scrap", coral) for 3 s or until
 * the selection, tab or screen changes; the second scraps. Contracts moved to Dive (SPEC-0015); vendor tasks stay here.
 */
export class MerchantsTabView extends LedgerTab<MerchantAction> {
  private armed: { id: string; tab: string } | null = null;
  private armTimer: number | undefined;

  constructor(backend: MetaBackend, host: LedgerTabHost) {
    super(backend, host, 'meta-merchants-page', backend.catalog.merchants[0]?.id ?? '');
    this.subTab = 'buy';
  }

  selectTask(vendor: string, id: string): void {
    this.tab = vendor;
    this.subTab = 'tasks';
    this.rebuild();
    this.selectRow(id);
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<MerchantAction> {
    if (this.armed && (this.armed.tab !== this.tab || this.subTab !== 'sell')) this.disarm();
    return buildMerchantsModel(snap, this.backend.catalog, this.tab, this.subTab as MerchantMode, this.armed !== null);
  }

  override setActive(on: boolean): void {
    if (!on && this.armed) {
      this.disarm();
      this.rebuild();
    }
    super.setActive(on);
  }

  private disarm(): void {
    window.clearTimeout(this.armTimer);
    this.armTimer = undefined;
    this.armed = null;
  }

  protected override onSelectRow(row: ListRowSpec<MerchantAction> | undefined): void {
    if (!this.armed || this.armed.id === row?.id) return;
    this.disarm();
    queueMicrotask(() => this.rebuild());
  }

  protected run(action: MerchantAction | undefined, _row: ListRowSpec<MerchantAction>): ActionOutcome {
    return runMerchantAction(this.backend, action);
  }

  protected override onExtra(id: string, row: ListRowSpec<MerchantAction> | undefined): ActionOutcome | void {
    if (id !== 'scrap' || this.subTab !== 'sell') return;
    if (!row) return { ok: false, error: 'Nothing to scrap.' };
    if (this.armed?.id === row.id) {
      this.disarm();
      this.rebuild();
      return runScrap(this.backend, row.id);
    }
    this.disarm();
    this.armed = { id: row.id, tab: this.tab };
    this.armTimer = window.setTimeout(() => {
      this.disarm();
      this.rebuild();
    }, SCRAP_ARM_MS);
    this.rebuild();
  }
}
