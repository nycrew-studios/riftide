/**
 * Contracts model (SPEC-0016 §3.2): Daily · Weekly on the shared list + ledger. Pure.
 * Reward chits show what the contract def pays (gold, reputation). R = reroll one unfinished daily, once a day:
 * the key shows only while `snap.rerollUsedToday` is false, and the backend decides the rest.
 */
import type { ContractStateEntry, MetaBackend, MetaCatalog, MetaSnapshot } from '../../../meta/types';
import type { ActionOutcome, ChitSpec, ListLedgerModel, ListRowSpec, RowState } from '../../riftcut/listLedgerModel';

export type ContractsTabId = 'daily' | 'weekly';

export type ContractAction = { kind: 'accept'; contractId: string } | { kind: 'claim'; contractId: string };

const g = (n: number): string => `${n.toLocaleString('en-US')} g`;

function stateOf(c: ContractStateEntry): { row: RowState; word: string; verb: ListRowSpec<ContractAction>['verb'] } {
  const id = c.def.id;
  if (c.claimed) return { row: 'maxed', word: 'Claimed', verb: { label: 'Claimed' } };
  if (c.completed) return { row: 'ok', word: 'Ready to claim', verb: { label: 'Claim reward', action: { kind: 'claim', contractId: id } } };
  if (!c.accepted) return { row: 'ok', word: 'Not accepted', verb: { label: 'Accept', action: { kind: 'accept', contractId: id } } };
  return { row: 'locked', word: 'In progress', verb: { label: 'In progress' } };
}

function rewardChits(c: ContractStateEntry, vendorName: string): ChitSpec[] {
  return [
    { id: 'gold', name: 'Gold reward', icon: 'coin', need: c.def.gold, note: 'on claim', short: false },
    { id: 'rep', name: 'Reputation', icon: 'item', art: 'seal', need: c.def.rep, note: vendorName, short: false },
  ];
}

function contractRow(c: ContractStateEntry, catalog: MetaCatalog): ListRowSpec<ContractAction> {
  const st = stateOf(c);
  const vendor = catalog.merchantById.get(c.def.vendor)?.name ?? c.def.vendor;
  const progress = `${Math.min(c.def.n, c.progress)} / ${c.def.n}`;
  return {
    id: c.def.id,
    state: st.row,
    title: c.def.title,
    meta: `${c.def.cadence === 'daily' ? 'Daily' : 'Weekly'} · ${vendor} · ${st.word}`,
    tile: { art: 'relic', badge: c.claimed ? { kind: 'up', glyph: '✓' } : undefined },
    aside: { text: progress, tone: c.completed ? 'ok' : 'muted', label: `+${c.def.gold} g` },
    verb: st.verb,
    chits: c.claimed ? [] : rewardChits(c, vendor),
    ledger: {
      stamp: { art: 'relic' },
      kicker: `${c.def.cadence === 'daily' ? 'Daily' : 'Weekly'} contract · ${vendor}`,
      title: c.def.title,
      body: 'Progress advances by itself when a raid settles.',
      bar: { label: st.word, now: Math.min(c.def.n, c.progress), max: c.def.n, caption: progress },
      facts: [
        ['Reward', `${g(c.def.gold)} · ${c.def.rep} reputation`],
        ['Vendor', vendor],
        ['Reroll', c.def.cadence === 'daily' ? `One unfinished daily per day (${g(catalog.dailyRerollGold)})` : 'Weekly contracts cannot be rerolled'],
      ],
    },
  };
}

export function buildContractsModel(
  snap: MetaSnapshot,
  catalog: MetaCatalog,
  tab: ContractsTabId = 'daily',
  backLabel = 'Back'
): ListLedgerModel<ContractAction> {
  const of = (cadence: ContractsTabId): ContractStateEntry[] => snap.contracts.filter((c) => c.def.cadence === cadence);
  const daily = of('daily');
  const weekly = of('weekly');
  const shown = tab === 'daily' ? daily : weekly;
  return {
    screen: 'contracts',
    banner: { title: 'Contracts', sub: 'New work at dawn · progress advances when a raid settles' },
    tabs: [
      { id: 'daily', label: 'Daily', count: daily.length },
      { id: 'weekly', label: 'Weekly', count: weekly.length },
    ],
    activeTab: tab,
    listLabel: tab === 'daily' ? 'Daily contracts' : 'Weekly contracts',
    rows: shown.map((c) => contractRow(c, catalog)),
    empty: { title: 'No contracts', text: tab === 'daily' ? 'No daily contracts today. They refresh every day.' : 'No weekly contracts this week.' },
    costsLabel: 'Reward',
    extraPrompts: tab === 'daily' && !snap.rerollUsedToday ? [{ key: 'R', label: 'Reroll', id: 'reroll' }] : undefined,
    backLabel,
  };
}

export function runContractAction(backend: MetaBackend, action: ContractAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  return action.kind === 'accept' ? backend.acceptContract(action.contractId) : backend.claimContract(action.contractId);
}

/** `R`: ask the backend to reroll the selected contract's slot. The backend refuses finished, weekly or second rerolls. */
export function runReroll(backend: MetaBackend, snap: MetaSnapshot, contractId: string | undefined): ActionOutcome {
  const slot = snap.contracts.find((c) => c.def.id === contractId)?.slot;
  if (slot === undefined) return { ok: false, error: 'Select a contract first.' };
  return backend.rerollDailyContract(slot);
}
