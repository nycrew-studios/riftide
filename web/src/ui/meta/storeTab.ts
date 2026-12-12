import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { ActionOutcome, ListLedgerModel, ListRowSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import { buildStoreModel, runStoreAction, type StoreAction, type StoreTabId } from './models/storeModel';

/**
 * Store (SPEC-0016 §3.4, GDD §8.2): cosmetic skins only. Buy → `purchaseCosmetic` (never gold).
 * An owned skin opens Class with that skin selected. Earn-only skins show "Earn in game" and no price.
 */
export class StoreTabView extends LedgerTab<StoreAction> {
  constructor(backend: MetaBackend, host: LedgerTabHost) {
    super(backend, host, 'meta-store-page', 'hero');
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<StoreAction> {
    return buildStoreModel(snap, this.backend.catalog, this.tab as StoreTabId);
  }

  protected run(action: StoreAction | undefined, _row: ListRowSpec<StoreAction>): ActionOutcome {
    const outcome = runStoreAction(this.backend, action);
    // A purchase moves the row into the owned section on the synchronous snapshot.
    if (outcome.ok && action?.kind === 'buy') this.view.focusSelectedRow();
    return outcome;
  }

  /** Deep link from Class: show the Hero skins tab with that skin selected. */
  focusOn(skinId: string | undefined): void {
    if (!skinId) return;
    if (this.tab !== 'hero') {
      this.tab = 'hero';
      this.rebuild();
    }
    this.selectRow(skinId);
    this.view.focusSelectedRow();
  }
}
