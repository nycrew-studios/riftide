// SPEC-0016 §3.2: the Contracts model (Daily · Weekly) and the R reroll key. Pure: Vitest runs in node.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import type { ContractStateEntry, MetaSnapshot } from '../src/meta/types';
import { chitModel, verbPrompt } from '../src/ui/riftcut/listLedgerModel';
import { buildContractsModel, runContractAction, runReroll } from '../src/ui/meta/models/contractsModel';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
const newBackend = (): LocalMetaBackend => new LocalMetaBackend(catalog, memoryStorage());
const withContracts = (snap: MetaSnapshot, contracts: ContractStateEntry[], rerollUsedToday = snap.rerollUsedToday): MetaSnapshot => ({ ...snap, contracts, rerollUsedToday });

describe('Contracts model', () => {
  it('splits Daily and Weekly by def.cadence and counts them', () => {
    const snap = newBackend().getSnapshot();
    const daily = buildContractsModel(snap, catalog, 'daily');
    const weekly = buildContractsModel(snap, catalog, 'weekly');
    expect(daily.tabs).toEqual([
      { id: 'daily', label: 'Daily', count: snap.contracts.filter((c) => c.def.cadence === 'daily').length },
      { id: 'weekly', label: 'Weekly', count: snap.contracts.filter((c) => c.def.cadence === 'weekly').length },
    ]);
    expect(daily.rows.every((r) => snap.contracts.find((c) => c.def.id === r.id)!.def.cadence === 'daily')).toBe(true);
    expect(weekly.rows.every((r) => snap.contracts.find((c) => c.def.id === r.id)!.def.cadence === 'weekly')).toBe(true);
  });

  it('state follows accepted / completed / claimed, and reward chits show the def gold and reputation', () => {
    const snap = newBackend().getSnapshot();
    const base = snap.contracts.find((c) => c.def.cadence === 'daily')!;
    const make = (patch: Partial<ContractStateEntry>): ContractStateEntry => ({ ...base, ...patch });
    const model = buildContractsModel(
      withContracts(snap, [
        make({ def: { ...base.def, id: 'a' }, accepted: false, completed: false, claimed: false }),
        make({ def: { ...base.def, id: 'b' }, accepted: true, completed: false, claimed: false }),
        make({ def: { ...base.def, id: 'c' }, accepted: true, completed: true, claimed: false }),
        make({ def: { ...base.def, id: 'd' }, accepted: true, completed: true, claimed: true }),
      ]),
      catalog,
      'daily'
    );
    const byId = Object.fromEntries(model.rows.map((r) => [r.id, r]));
    expect(byId.a.state).toBe('ok');
    expect(byId.a.verb?.label).toBe('Accept');
    expect(byId.b.state).toBe('locked');
    expect(verbPrompt(byId.b).enabled).toBe(false);
    expect(byId.c.state).toBe('ok');
    expect(byId.c.verb?.label).toBe('Claim reward');
    expect(byId.d.state).toBe('maxed');
    expect(verbPrompt(byId.d).enabled).toBe(false);
    const gold = chitModel(byId.c.chits!.find((x) => x.id === 'gold')!);
    expect(gold.need).toBe(base.def.gold.toLocaleString('en-US'));
    expect(byId.d.chits).toEqual([]);
  });

  it('R · Reroll shows on the Daily tab only until the daily reroll is used', () => {
    const snap = newBackend().getSnapshot();
    expect(buildContractsModel(withContracts(snap, snap.contracts, false), catalog, 'daily').extraPrompts).toEqual([{ key: 'R', label: 'Reroll', id: 'reroll' }]);
    expect(buildContractsModel(withContracts(snap, snap.contracts, true), catalog, 'daily').extraPrompts).toBeUndefined();
    expect(buildContractsModel(withContracts(snap, snap.contracts, false), catalog, 'weekly').extraPrompts).toBeUndefined();
  });

  it('Enter accepts and claims through the backend; R rerolls the selected slot once a day', () => {
    const calls: string[] = [];
    const spy = { acceptContract: (id: string) => (calls.push(`accept:${id}`), { ok: true }), claimContract: (id: string) => (calls.push(`claim:${id}`), { ok: true }) };
    runContractAction(spy as never, { kind: 'accept', contractId: 'a' });
    runContractAction(spy as never, { kind: 'claim', contractId: 'b' });
    expect(calls).toEqual(['accept:a', 'claim:b']);

    const backend = newBackend();
    const target = backend.getSnapshot().contracts.find((c) => c.def.cadence === 'daily')!;
    const out = runReroll(backend, backend.getSnapshot(), target.def.id);
    expect(out.ok).toBe(true);
    expect(backend.getSnapshot().rerollUsedToday).toBe(true);
    expect(runReroll(backend, backend.getSnapshot(), target.def.id).ok).toBe(false);
    expect(runReroll(backend, backend.getSnapshot(), 'missing').ok).toBe(false);
  });
});
