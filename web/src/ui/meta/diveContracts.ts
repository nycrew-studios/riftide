/**
 * Dive · Contracts sub-view (SPEC-0015 §3.3, SPEC-0016 §3.2). Reached by C or the Contracts recap row; the Dive tab stays current.
 * Daily and weekly contracts on the shared ListLedgerView. Esc goes back to the step you came from (the shell routes it).
 * Vendor task chains stay in the Merchants tab.
 */
import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { ActionOutcome, ListLedgerModel, ListRowSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import {
  buildContractsModel,
  runContractAction,
  runReroll,
  type ContractAction,
  type ContractsTabId,
} from './models/contractsModel';

export class ContractsTabView extends LedgerTab<ContractAction> {
  private backLabel = 'Back';

  constructor(backend: MetaBackend, host: LedgerTabHost) {
    super(backend, host, 'meta-contracts-page', 'daily');
  }

  selectContract(cadence: ContractsTabId, id: string): void {
    this.tab = cadence;
    this.rebuild();
    this.selectRow(id);
  }

  /** The step Esc returns to ("Back to party", "Back to map", "Back to the recap"). */
  setBackLabel(label: string): void {
    this.backLabel = label;
  }

  /** Host prompts (V and the Dive button) drawn after Esc in the footer. */
  setFooterExtra(node: HTMLElement | null): void {
    this.view.setFooterExtra(node);
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<ContractAction> {
    return buildContractsModel(snap, this.backend.catalog, this.tab as ContractsTabId, this.backLabel);
  }

  protected run(action: ContractAction | undefined, _row: ListRowSpec<ContractAction>): ActionOutcome {
    return runContractAction(this.backend, action);
  }

  protected override onExtra(id: string, row: ListRowSpec<ContractAction> | undefined): ActionOutcome | void {
    if (id === 'reroll') return runReroll(this.backend, this.backend.getSnapshot(), row?.id);
  }
}
