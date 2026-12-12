import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { ListLedgerModel, ListRowSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import { buildSanctuaryModel, runSanctuaryAction, type SanctuaryAction, type SanctuaryTabId } from './models/sanctuaryModel';

/**
 * Sanctuary (SPEC-0016 keystone): the six GDD §6.2 stations and the Scout Roost runs on the shared ListLedgerView.
 * Upgrade, dispatch and claim are backend calls; the model only shapes rows from the snapshot and the meta rules.
 */
export class SanctuaryTabView extends LedgerTab<SanctuaryAction> {
  constructor(backend: MetaBackend, host: LedgerTabHost) {
    super(backend, host, 'meta-sanctuary-page', 'stations');
    this.tickMs = 30_000;
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<SanctuaryAction> {
    return buildSanctuaryModel(snap, this.backend.catalog, this.tab as SanctuaryTabId);
  }

  protected run(action: SanctuaryAction | undefined, _row: ListRowSpec<SanctuaryAction>) {
    return runSanctuaryAction(this.backend, action);
  }
}
