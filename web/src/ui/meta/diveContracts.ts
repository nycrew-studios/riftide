/**
 * Dive · Contracts sub-view (SPEC-0015 §3.3). Reached by C or the Contracts recap row; the Dive tab stays current.
 * This is the old Merchants "Contracts Ledger" content (daily and weekly contracts) moved here as a list and a ledger.
 * Its ListLedgerView restyle is SPEC-0016 / Phase 3. Vendor task chains stay in the Merchants tab.
 */
import type { ContractStateEntry, MetaBackend, MetaSnapshot } from '../../meta/types';
import { itemArtUrl } from '../art';
import { barHtml, esc, ledgerHtml, listHtml, rowHtml, type RowState, type StepView } from './diveParts';

function stateOf(c: ContractStateEntry): { row: RowState; label: string } {
  if (c.claimed) return { row: 'maxed', label: 'Claimed' };
  if (c.completed) return { row: 'ok', label: 'Ready to claim' };
  return { row: c.accepted ? 'plain' : 'locked', label: c.accepted ? 'In progress' : 'Not accepted' };
}

/** Index of the selected contract, kept in range. `selectedId` is the contract def id, or null. */
export function selectedContract(snap: MetaSnapshot, selectedId: string | null): ContractStateEntry | null {
  return snap.contracts.find((c) => c.def.id === selectedId) ?? snap.contracts[0] ?? null;
}

export function buildContracts(snap: MetaSnapshot, backend: MetaBackend, selectedId: string | null, backVerb: string): StepView {
  const sel = selectedContract(snap, selectedId);
  const rows = snap.contracts
    .map((c) => {
      const st = stateOf(c);
      const vendor = backend.catalog.merchantById.get(c.def.vendor)?.name ?? c.def.vendor;
      return rowHtml({
        state: st.row,
        tile: `<span class="rc-tile hub-rowtile"><img class="rc-tile__art" src="${itemArtUrl('relic')}" alt="" draggable="false"></span>`,
        title: esc(c.def.title),
        meta: `${c.def.cadence.toUpperCase()} · ${esc(vendor)} · ${st.label}`,
        aside: `<span class="rc-num">${c.progress}/${c.def.n}</span><span class="rc-label">+${c.def.gold} g</span>`,
        selected: sel?.def.id === c.def.id,
        attrs: `data-contract="${esc(c.def.id)}"`,
      });
    })
    .join('');
  const list = snap.contracts.length ? listHtml('Contracts', rows) : '<p class="hub-note">No contracts today. They refresh daily and weekly.</p>';
  if (!sel) return { list, ledger: ledgerHtml({ kicker: 'Contracts', title: 'None yet', body: 'Daily and weekly contracts show here.' }), backVerb };

  const vendor = backend.catalog.merchantById.get(sel.def.vendor)?.name ?? sel.def.vendor;
  const st = stateOf(sel);
  const pct = Math.min(1, sel.progress / Math.max(1, sel.def.n));
  const reroll = backend.catalog.dailyRerollGold;
  const buttons: string[] = [];
  if (sel.completed && !sel.claimed) buttons.push(`<button class="rc-btn rc-btn--teal" type="button" data-claim="${esc(sel.def.id)}">Claim reward</button>`);
  if (!sel.completed && !sel.accepted) buttons.push(`<button class="rc-btn rc-btn--cobalt" type="button" data-accept="${esc(sel.def.id)}">Accept</button>`);
  if (!sel.completed && !sel.claimed && sel.def.cadence === 'daily' && !snap.rerollUsedToday) {
    buttons.push(`<button class="rc-btn" type="button" data-reroll="${sel.slot}">Reroll (${reroll} g)</button>`);
  }
  return {
    list,
    ledger: ledgerHtml({
      stamp: itemArtUrl('relic'),
      kicker: `${sel.def.cadence.toUpperCase()} contract · ${esc(vendor)}`,
      title: esc(sel.def.title),
      body: 'Progress advances automatically when a raid settles.',
      mid: `<div class="hub-xp"><span class="rc-label">${st.label}</span><span class="rc-num rc-num--ui">${sel.progress} / ${sel.def.n}</span></div>${barHtml(pct, 'rc-bar--teal', sel.def.title, sel.progress, sel.def.n)}`,
      facts: [
        ['Reward', `${sel.def.gold} g · ${sel.def.rep} reputation`],
        ['Vendor', esc(vendor)],
        ['Reroll', snap.rerollUsedToday ? 'Used today' : `One unfinished daily per day (${reroll} g)`],
      ],
      after: buttons.length ? `<div class="hub-actions">${buttons.join('')}</div>` : '',
    }),
    backVerb,
  };
}
