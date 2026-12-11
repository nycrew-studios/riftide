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

/**
 * Merchants (SPEC-0016 §3.2): a tab per vendor, and Buy · Sell · Barter · Repair · Tasks under it.
 * Scrap is a Sell action (key S). Contracts moved to Dive (SPEC-0015); vendor tasks stay here.
 */
export class MerchantsTabView extends LedgerTab<MerchantAction> {
  constructor(backend: MetaBackend, host: LedgerTabHost) {
    super(backend, host, 'meta-merchants-page', backend.catalog.merchants[0]?.id ?? '');
    this.subTab = 'buy';
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<MerchantAction> {
    return buildMerchantsModel(snap, this.backend.catalog, this.tab, this.subTab as MerchantMode);
  }

  protected run(action: MerchantAction | undefined, _row: ListRowSpec<MerchantAction>): ActionOutcome {
    return runMerchantAction(this.backend, action);
  }

  protected override onExtra(id: string, row: ListRowSpec<MerchantAction> | undefined): ActionOutcome | void {
    if (id !== 'scrap' || this.subTab !== 'sell') return;
    return row ? runScrap(this.backend, row.id) : { ok: false, error: 'Nothing to scrap.' };
  }
}
