/**
 * Contracts model (SPEC-0016 §3.2): Daily · Weekly on the shared list + ledger. Pure.
 * Reward chits show what the contract def pays (gold, reputation). R = reroll one unfinished daily, once a day:
 * the key shows only while `snap.rerollUsedToday` is false, and the backend decides the rest.
 */
import type { ContractStateEntry, MetaBackend, MetaCatalog, MetaSnapshot } from '../../../meta/types';
import type { ItemArtKey } from '../../art';
import type { ActionOutcome, ChitSpec, ListLedgerModel, ListRowSpec, RowState } from '../../riftcut/listLedgerModel';

export type ContractsTabId = 'daily' | 'weekly';

export type ContractAction = { kind: 'accept'; contractId: string } | { kind: 'claim'; contractId: string };

const g = (n: number): string => `${n.toLocaleString('en-US')} g`;

// SPEC-0021 AC-23. The stamp identifies who issued the contract, even on short layouts.
const vendorArt: Record<string, ItemArtKey> = {
  garran_flint: 'sword',
  seren_vey: 'staff',
  mara_thorn: 'bow',
  hob_tallow: 'potion',
};

function stateOf(c: ContractStateEntry, online: boolean): { row: RowState; word: string; verb: ListRowSpec<ContractAction>['verb'] } {
  if (online) {
    const word = c.claimed ? 'Paid' : c.completed || c.progress >= c.def.n ? 'Pending' : 'Active';
    return { row: c.claimed ? 'maxed' : 'locked', word, verb: { label: word } };
  }
  const id = c.def.id;
  if (c.claimed) return { row: 'maxed', word: 'Claimed', verb: { label: 'Claimed' } };
  if (c.completed) return { row: 'ok', word: 'Ready to claim', verb: { label: 'Claim reward', action: { kind: 'claim', contractId: id } } };
  if (!c.accepted) return { row: 'ok', word: 'Not accepted', verb: { label: 'Accept', action: { kind: 'accept', contractId: id } } };
  return { row: 'locked', word: 'In progress', verb: { label: 'In progress' } };
}

function rewardChits(c: ContractStateEntry, vendorName: string, online: boolean): ChitSpec[] {
  return [
    { id: 'gold', name: 'Gold reward', icon: 'coin', need: c.def.gold, note: online ? 'after raid' : 'on claim', short: false },
    { id: 'rep', name: 'Reputation', icon: 'item', art: 'seal', need: c.def.rep, note: vendorName, short: false },
  ];
}

function canRerollOnline(snap: MetaSnapshot, c: ContractStateEntry): boolean {
  return snap.connectionStatus === 'connected' && !snap.rerollUsedToday && c.def.cadence === 'daily'
    && !c.claimed && !c.completed && c.progress < c.def.n;
}

function contractRow(c: ContractStateEntry, catalog: MetaCatalog, snap: MetaSnapshot): ListRowSpec<ContractAction> {
  const online = snap.mode === 'online';
  const st = stateOf(c, online);
  const vendor = catalog.merchantById.get(c.def.vendor)?.name ?? c.def.vendor;
  const art = vendorArt[c.def.vendor] ?? 'seal';
  const progress = `${Math.min(c.def.n, c.progress)} / ${c.def.n}`;
  return {
    id: c.def.id,
    state: st.row,
    title: c.def.title,
    meta: `${c.def.cadence === 'daily' ? 'Daily' : 'Weekly'} · ${vendor} · ${st.word}`,
    tile: { art, badge: c.claimed ? { kind: 'up', glyph: '✓' } : online ? null : undefined },
    aside: { text: progress, tone: c.completed ? 'ok' : 'muted', label: `+${c.def.gold} g` },
    verb: st.verb,
    chits: c.claimed ? [] : rewardChits(c, vendor, online),
    ledger: {
      stamp: { art },
      kicker: `${c.def.cadence === 'daily' ? 'Daily' : 'Weekly'} contract · ${vendor}`,
      title: c.def.title,
      body: online ? 'The server pays completed contracts after each raid.' : 'Progress advances by itself when a raid settles.',
      bar: { label: st.word, now: Math.min(c.def.n, c.progress), max: c.def.n, caption: progress },
      facts: [
        ['Reward', `${g(c.def.gold)} · ${c.def.rep} reputation`],
        ['Vendor', vendor],
        ['Reroll', c.def.cadence === 'weekly' ? 'Weekly contracts cannot be rerolled'
          : online && !canRerollOnline(snap, c) ? 'Unavailable' : `One unfinished daily per day (${g(catalog.dailyRerollGold)})`],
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
  const online = snap.mode === 'online';
  const reroll = tab === 'daily' && (online ? daily.some(c => canRerollOnline(snap, c)) : !snap.rerollUsedToday);
  return {
    screen: 'contracts',
    banner: { title: 'Contracts', sub: 'New work at dawn · progress advances when a raid settles' },
    tabs: [
      { id: 'daily', label: 'Daily', count: daily.length },
      { id: 'weekly', label: 'Weekly', count: weekly.length },
    ],
    activeTab: tab,
    listLabel: tab === 'daily' ? 'Daily contracts' : 'Weekly contracts',
    rows: shown.map((c) => contractRow(c, catalog, snap)),
    empty: { title: 'No contracts', text: online ? 'No contracts from the server.' : tab === 'daily' ? 'No daily contracts today. They refresh every day.' : 'No weekly contracts this week.' },
    costsLabel: 'Reward',
    extraPrompts: reroll ? [{ key: 'R', label: 'Reroll', id: 'reroll' }] : undefined,
    backLabel,
  };
}

export function runContractAction(backend: MetaBackend, action: ContractAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  return action.kind === 'accept' ? backend.acceptContract(action.contractId) : backend.claimContract(action.contractId);
}

/** `R`: ask the backend to reroll the selected contract's slot. The backend refuses finished, weekly or second rerolls. */
export function runReroll(backend: MetaBackend, snap: MetaSnapshot, contractId: string | undefined): ActionOutcome {
  const contract = snap.contracts.find((c) => c.def.id === contractId);
  if (!contract) return { ok: false, error: 'Select a contract first.' };
  if (snap.mode === 'online' && !canRerollOnline(snap, contract)) return { ok: false, error: 'This contract cannot be rerolled.' };
  return backend.rerollDailyContract(contract.slot);
}
