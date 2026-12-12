/**
 * Item ledger markup (SPEC-0012 §3): the `.rc-ledger` reading pane that replaces the floating tooltip.
 * Name, tier, stats with compare against the worn piece, perks, lives, Extracted, weight and value.
 * Pure string builder (no DOM), so it is tested in node. Presentation only: it reads catalog data, it decides nothing.
 */
import {
  CORE_PERKS,
  isSafePocketAllowedKind,
  MYTHIC_PASSIVES,
  RARITY_TIERS,
  type CorePerkIdValue,
  type MythicPassiveIdValue,
} from '../shared/phase1Contract';
import { classifyItemEquippability } from '../meta/rules';
import type { ItemDef, ItemStatsDef } from '../meta/types';
import { itemArtKey, itemArtUrl } from './art';
import { resolveCanonicalRarityId, tileLives } from './itemSlot';
import type { TooltipItemInput } from './itemTooltip';

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

interface StatSpec {
  key: keyof ItemStatsDef;
  label: string;
  /** Value in display units (the number the player reads). */
  show: (raw: number) => number;
  fmt: (shown: number) => string;
}

const pct = (n: number) => `${n % 1 === 0 ? n : n.toFixed(1)}%`;
const STAT_SPECS: StatSpec[] = [
  { key: 'damage', label: 'Weapon Power', show: (r) => Math.round(r / 10), fmt: pct },
  { key: 'armor', label: 'Armour Rating', show: (r) => r / 100, fmt: (n) => n.toFixed(2) },
  { key: 'heal', label: 'Restores', show: (r) => r, fmt: (n) => `+${n} HP` },
  { key: 'guard_permille', label: 'Guard', show: (r) => r / 10, fmt: pct },
  { key: 'max_hp_permille', label: 'Max Health', show: (r) => r / 10, fmt: (n) => `+${pct(n)}` },
  { key: 'max_stamina', label: 'Max Stamina', show: (r) => r, fmt: (n) => `+${n}` },
  { key: 'stamina_regen_centi', label: 'Stamina Regen', show: (r) => r / 100, fmt: (n) => `+${n.toFixed(2)}/s` },
  { key: 'max_mana_permille', label: 'Max Mana', show: (r) => r / 10, fmt: (n) => `+${pct(n)}` },
  { key: 'mana_regen_permille', label: 'Mana Regen', show: (r) => r / 10, fmt: (n) => `+${pct(n)}` },
];

export interface StatRow {
  label: string;
  value: string;
  worn?: string;
  /** `up` / `down` / `same`, only when there is a worn piece to compare with. */
  delta?: { dir: 'up' | 'down' | 'same'; text: string };
}

export function buildStatRows(def?: ItemDef, cmp?: ItemDef): StatRow[] {
  if (!def) return [];
  const rows: StatRow[] = [];
  for (const s of STAT_SPECS) {
    const raw = def.stats[s.key];
    if (!raw) continue;
    const value = s.show(raw);
    const row: StatRow = { label: s.label, value: s.fmt(value) };
    if (cmp) {
      const wornRaw = cmp.stats[s.key] ?? 0;
      const worn = s.show(wornRaw);
      const diff = Math.round((value - worn) * 100) / 100;
      row.worn = wornRaw ? s.fmt(worn) : '—';
      row.delta =
        diff === 0
          ? { dir: 'same', text: '=' }
          : { dir: diff > 0 ? 'up' : 'down', text: `${diff > 0 ? '▲' : '▼'} ${s.fmt(Math.abs(diff)).replace(/^\+/, '')}` };
    }
    rows.push(row);
  }
  return rows;
}

function statsTable(rows: StatRow[], cmp?: ItemDef): string {
  if (rows.length === 0) return '';
  const head = cmp ? '<thead><tr><th></th><th>This</th><th>Worn</th><th></th></tr></thead>' : '';
  const body = rows
    .map((r) => {
      const d = r.delta;
      const delta = d ? `<td class="rc-ledger__delta rc-ledger__delta--${d.dir}">${d.text}</td>` : '';
      return `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.value)}</td>${cmp ? `<td>${esc(r.worn ?? '—')}</td>${delta}` : ''}</tr>`;
    })
    .join('');
  return `<table class="rc-ledger__stats">${head}<tbody>${body}</tbody></table>`;
}

function perkLines(item: TooltipItemInput): string[] {
  const lines = (item.perks ?? [])
    .filter((id) => id > 0)
    .map((id) => CORE_PERKS[id as CorePerkIdValue]?.label)
    .filter((l): l is string => Boolean(l));
  const mp = item.mythicPassiveId ? MYTHIC_PASSIVES[item.mythicPassiveId as MythicPassiveIdValue]?.label : undefined;
  if (mp) lines.push(`Mythic: ${mp}`);
  return lines;
}

export interface LedgerOptions {
  /** `hub` words the Extracted tag as "can't be listed"; `raid` as "extract to list". */
  context?: 'hub' | 'raid';
  /** Touch bottom sheet: adds a close button. */
  sheet?: boolean;
}

/** 1-5: the `data-tier` of the `.rc-ledger` root, so the kit's tier colour (`--rc-tc`) reaches the chip and the pip. */
export function ledgerTier(item: TooltipItemInput): number {
  const tier = item.tier > 0 ? item.tier : resolveCanonicalRarityId(item.rarity, item.tier);
  return Math.min(5, Math.max(1, tier));
}

/** The inner HTML of the `.rc-ledger` pane for one item. */
export function buildItemLedgerHtml(item: TooltipItemInput, opts: LedgerOptions = {}): string {
  const def = item.def;
  const cmp = item.compareDef;
  const rarityId = resolveCanonicalRarityId(item.rarity, item.tier);
  const tier = item.tier > 0 ? item.tier : rarityId;
  const tierName = RARITY_TIERS[rarityId].label;
  const lives = tileLives({ loc: '', empty: false, kind: item.kind, dur: item.dur });
  const last = lives !== null && lives.left > 0 && lives.left <= 1;
  const eq = classifyItemEquippability(
    { kind: item.kind, slot: item.slot, ownerClass: def?.ownerClass, armorClass: def?.armorClass },
    item.activeClassId
  );
  const art = itemArtUrl(itemArtKey(def, item.kind, item.slot));
  const massKg = ((item.massG * item.count) / 1000).toFixed(1);
  const totalValue = item.value * item.count;
  const raidKey = item.kind === 'key';
  const pocketNote = raidKey
    ? 'You drop this key if you fall. It disappears when you extract.'
    : isSafePocketAllowedKind(item.kind)
      ? 'Only Safe Pocket slot 1 protects this item. It loses the Extracted tag if you fall.'
      : 'Weapons and armour cannot go in the Safe Pocket.';
  const hub = opts.context !== 'raid';
  const extractedTag = raidKey
    ? '<span class="rc-tag rc-tag--muted">Raid only</span>'
    : item.fir
      ? '<span class="rc-tag rc-tag--teal">Extracted · Market-listable</span>'
      : item.foundInRaid && !hub
        ? '<span class="rc-tag rc-tag--muted">Found in raid · extract to list</span>'
        : `<span class="rc-tag rc-tag--muted">Not extracted${hub ? " · can't be listed" : ' · extract to list'}</span>`;
  const livesLine = lives
    ? `<span class="rc-ledger__lives${last ? ' is-last' : ''}"><span class="rc-lives${last ? ' rc-lives--last' : ''}" aria-hidden="true">${Array.from({ length: lives.max }, (_, i) => `<i${i >= lives.left ? ' class="is-spent"' : ''}></i>`).join('')}</span>${lives.left}/${lives.max} lives</span>`
    : '';
  const rows = buildStatRows(def, cmp);
  const perks = perkLines(item);
  const warn =
    eq.category === 'equip_wrong_class'
      ? eq.detailText
      : last
        ? 'Last life. Fall wearing it and it shatters to gold.'
        : '';
  const kicker = [item.kind.toUpperCase(), eq.requiredClassLabel, item.count > 1 ? `×${item.count}` : ''].filter(Boolean).join(' · ');
  const compareLine = cmp
    ? `<p class="rc-ledger__vs">vs your worn ${esc(cmp.name)} · ${RARITY_TIERS[resolveCanonicalRarityId(cmp.rarity, cmp.tier)].label}</p>`
    : '';
  return `
    <div class="rc-ledger__head">
      <span class="rc-ledger__stamp"><img src="${art}" alt=""></span>
      <div class="rc-ledger__who">
        <div class="rc-ledger__kicker">${esc(kicker)}</div>
        <h2 class="rc-ledger__title">${esc(item.name)}</h2>
        <span class="rc-ledger__tierline"><span class="rc-tag rc-ledger__tierchip"><span class="rc-pip" aria-hidden="true"></span>T${tier} ${esc(tierName)}</span>${livesLine}</span>
      </div>
      ${opts.sheet ? '<button type="button" class="rc-btn rc-btn--paper rc-btn--icon rc-btn--sm" data-act="sheet-close" aria-label="Close details"><span aria-hidden="true">✕</span></button>' : ''}
    </div>
    <div class="rc-ledger__tags">${extractedTag}</div>
    ${warn ? `<p class="rc-ledger__warn rc-short">${esc(warn)}</p>` : ''}
    ${statsTable(rows, cmp)}${compareLine}
    ${perks.length ? `<ul class="rc-ledger__perks">${perks.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${def?.text ? `<p class="rc-ledger__body rc-ledger__use">${esc(def.text)}</p>` : ''}
    <hr class="rc-ledger__rule">
    <p class="rc-ledger__rulel">${pocketNote}</p>
    <dl class="rc-ledger__facts"><dt>Weight</dt><dd><b>${massKg} kg</b></dd><dt>Value</dt><dd><b>${totalValue.toLocaleString('en-US')} g</b></dd>${item.maxStack > 1 ? `<dt>Stack</dt><dd><b>${item.count}/${item.maxStack}</b></dd>` : ''}</dl>
    ${item.hint ? `<p class="rc-ledger__hint">${esc(item.hint)}</p>` : ''}`;
}
