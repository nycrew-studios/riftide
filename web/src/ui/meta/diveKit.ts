/**
 * Dive · Party · Kit check (SPEC-0015 §3.3). Read-only: worn gear rows, belt and Safe Pocket, and the item ledger
 * with readiness (broken slot, overweight, no weapon). Changes happen in Vault & Kit (V).
 */
import type { MetaBackend, MetaItemInstance, MetaSnapshot, WornSlotName } from '../../meta/types';
import { WORN_SLOT_LABELS } from '../../meta/types';
import { itemArtKey, itemArtUrl } from '../art';
import { checksHtml, esc, ledgerHtml, listHtml, rowHtml, tileHtml, type ReadyCheck, type StepView } from './diveParts';
import { hubIcon } from './hubIcons';

/** Worn slots shown as rows. The belt (utility_1..4) has its own strip. */
export const KIT_ROW_SLOTS: WornSlotName[] = ['weapon', 'head', 'body', 'hands', 'feet'];
const BELT_SLOTS: WornSlotName[] = ['utility_1', 'utility_2', 'utility_3', 'utility_4'];
const TIER_NAME = ['', 'Worn', 'Charter', 'Foundry', 'Deepwarden', 'Mythic'];

function livesOf(inst: MetaItemInstance): { cur: number; max: number } | null {
  return inst.maxLives ? { cur: inst.livesRemaining ?? inst.maxLives, max: inst.maxLives } : null;
}

/** Readiness lines, shared by the kit check ledger and the dive manifest. */
export function kitReadiness(snap: MetaSnapshot, backend: MetaBackend): ReadyCheck[] {
  const checks: ReadyCheck[] = [];
  const worn = snap.save.worn;
  const weapon = worn.weapon ? backend.catalog.items.get(worn.weapon.id) : null;
  if (!worn.weapon || !worn.body) {
    checks.push({ tone: 'warn', text: 'The free Charter Kit fills empty weapon and chest slots when you dive.' });
  } else {
    checks.push({ tone: 'ok', text: `Weapon: ${esc(weapon?.name ?? worn.weapon.id)}` });
  }
  if (snap.stats.brokenSlots.length > 0) {
    const names = snap.stats.brokenSlots.map((s) => WORN_SLOT_LABELS[s]).join(', ');
    checks.push({ tone: 'bad', text: `Shattered (0 lives): ${esc(names)}. Replace it in Vault &amp; Kit.` });
  }
  const last = KIT_ROW_SLOTS.filter((s) => {
    const inst = worn[s];
    const l = inst ? livesOf(inst) : null;
    return l !== null && l.cur === 1;
  }).length;
  if (last > 0) checks.push({ tone: 'warn', text: `${last} worn item${last === 1 ? '' : 's'} on the last life. A fall shatters ${last === 1 ? 'it' : 'them'}.` });
  if (snap.stats.encumbrance === 'overweight') checks.push({ tone: 'bad', text: 'Overweight. Drop weight in Vault &amp; Kit.' });
  else if (snap.stats.encumbrance === 'heavy') checks.push({ tone: 'warn', text: 'Heavy load. You move slower.' });
  if (checks.every((c) => c.tone === 'ok')) checks.push({ tone: 'ok', text: 'All gear has lives to spare.' });
  return checks;
}

export function buildKitCheck(snap: MetaSnapshot, backend: MetaBackend, selectedSlot: WornSlotName): StepView {
  const items = backend.catalog.items;
  const sel = KIT_ROW_SLOTS.includes(selectedSlot) ? selectedSlot : 'weapon';
  const rows = KIT_ROW_SLOTS.map((slot) => {
    const inst = snap.save.worn[slot] ?? null;
    const label = WORN_SLOT_LABELS[slot];
    const attrs = `data-kit-slot="${slot}"`;
    if (!inst) {
      return rowHtml({ state: 'short', tile: tileHtml(null, null, { cls: 'hub-rowtile', label: `${label}: empty` }), title: `${label}: empty`, meta: 'Pick one in Vault &amp; Kit', selected: slot === sel, attrs });
    }
    const def = items.get(inst.id);
    const l = livesOf(inst);
    const broken = snap.stats.brokenSlots.includes(slot) || (l !== null && l.cur === 0);
    const lastLife = l !== null && l.cur === 1;
    const meta = [label, def ? `T${def.tier} ${TIER_NAME[def.tier] ?? ''}`.trim() : '', l ? `${l.cur}/${l.max} lives` : '', inst.extracted ? 'Extracted' : ''].filter(Boolean).join(' · ');
    return rowHtml({
      state: broken || lastLife ? 'short' : 'ok',
      tile: tileHtml(def, inst, { cls: 'hub-rowtile', badge: broken || lastLife ? ['short', '!'] : undefined }),
      title: esc(def?.name ?? inst.id),
      meta,
      aside: def ? `<span class="rc-num rc-gold">${def.value.toLocaleString('en-US')} g</span><span class="rc-label">at risk</span>` : '',
      selected: slot === sel,
      attrs,
    });
  }).join('');

  const belt = BELT_SLOTS.map((slot, i) => {
    const inst = snap.save.worn[slot] ?? null;
    const def = inst ? items.get(inst.id) : null;
    const label = `Belt ${i + 1}: ${inst ? `${def?.name ?? inst.id} ×${inst.count}` : 'empty'}`;
    return `<span class="rc-tilecell">${tileHtml(def, inst, { cls: 'rc-tile--sm', noSeal: true, count: inst && inst.count > 1 ? inst.count : 0, label })}<span class="rc-key rc-key--sm" aria-hidden="true">${i + 1}</span></span>`;
  }).join('');
  const open = Math.max(1, Math.min(3, snap.save.safePocketSlots || 1));
  const pocket = [0, 1, 2]
    .map((i) => {
      if (i >= open) {
        return `<span class="rc-tilecell"><span class="rc-tile rc-tile--sm is-locked" role="img" aria-label="Pocket ${i + 1}: locked, Ward Shrine tier ${i + 1}">${hubIcon('lock', 'rc-tile__glyph')}</span><span class="rc-tilecell__cap">Ward ${['I', 'II', 'III'][i]}</span></span>`;
      }
      const inst = snap.save.bag[i] ?? null;
      const def = inst ? items.get(inst.id) : null;
      const cap = i > 0 || def?.kind === 'key' ? 'At risk' : inst ? 'Held' : 'Open';
      const label = `Pocket ${i + 1}, ${inst ? (def?.name ?? inst.id) : 'empty'}, ${cap}`;
      return `<span class="rc-tilecell">${tileHtml(def, inst, { cls: 'rc-tile--sm', label })}<span class="rc-tilecell__cap">${cap}</span></span>`;
    })
    .join('');
  const beltUsed = BELT_SLOTS.filter((s) => snap.save.worn[s]).length;

  const selInst = snap.save.worn[sel] ?? null;
  const selDef = selInst ? items.get(selInst.id) : null;
  const l = selInst ? livesOf(selInst) : null;
  const readiness = `<hr class="rc-ledger__rule"><div class="hub-ready"><span class="rc-ledger__kicker">Readiness</span>${checksHtml(kitReadiness(snap, backend))}</div>
    <div class="hub-paperstats"><span><b class="rc-num">${snap.stats.riskGold.toLocaleString('en-US')} g</b>value at risk</span><span><b class="rc-num">${snap.stats.gearScore}</b>gear score</span><span><b class="rc-num">${(snap.stats.carriedGrams / 1000).toFixed(1)} kg</b>carry · ${snap.stats.encumbrance}</span></div>`;
  const ledger = selInst
    ? ledgerHtml({
        stamp: itemArtUrl(itemArtKey(selDef)),
        kicker: `${WORN_SLOT_LABELS[sel]}${selDef ? ` · T${selDef.tier} ${TIER_NAME[selDef.tier] ?? ''}` : ''}`,
        title: esc(selDef?.name ?? selInst.id),
        body: l && l.cur <= 1 ? 'On its <b>last life</b>. If you fall wearing it, it shatters into gold scrap.' : l ? `Loses one life each time you fall wearing it. ${l.max - l.cur ? `${l.max - l.cur} already spent.` : 'No lives spent yet.'}` : 'Worn gear loses a life when you fall.',
        facts: [
          ['Lives', l ? `${l.cur} of ${l.max}` : 'n/a'],
          ['Market', selInst.extracted ? '<span class="rc-ok">Extracted</span>: can be listed' : '<span class="rc-short">Not Extracted</span>: cannot be listed'],
          ['At risk', `${(selDef?.value ?? 0).toLocaleString('en-US')} g if you fall`],
        ],
        after: readiness,
      })
    : ledgerHtml({ kicker: WORN_SLOT_LABELS[sel], title: 'Empty slot', body: 'Raiding without it leaves that armour value at zero. Pick gear in Vault &amp; Kit.', after: readiness });

  return {
    list: listHtml('Worn weapon and armour', rows),
    aux: `<div class="hub-kit"><div><div class="hub-kit__head"><span class="rc-eyebrow">Tactical belt</span><span class="rc-label">${beltUsed}/4</span></div><div class="hub-cells">${belt}</div></div>
      <div><div class="hub-kit__head"><span class="rc-eyebrow">Safe Pocket</span><span class="rc-label">Slot 1 only</span></div><div class="hub-cells">${pocket}</div></div>
      <p class="hub-note">Slot 1 protects valuables and consumables. If you fall, they lose the Extracted tag and you drop all keys.</p></div>`,
    ledger,
    backVerb: 'Back to party',
  };
}
