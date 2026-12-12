/**
 * Small HTML builders shared by the Dive step modules (party, kit check, map, recap, contracts).
 * Kit classes only (`.rc-*`); page layout lives in hubShell.css / diveFlow.css. Presentation only.
 */
import type { ItemDef, MetaItemInstance, MetaSnapshot } from '../../meta/types';
import { itemArtKey, itemArtUrl } from '../art';
import { hubIcon } from './hubIcons';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape text that came from a player or a server before it goes into an HTML string. */
export function esc(s: string | number): string {
  return String(s).replace(/[&<>"']/g, (c) => ESC[c]);
}

/** What a step module returns. The Dive tab puts each part in its grid area. */
export interface StepView {
  list: string;
  aux?: string;
  ledger: string;
  /** Shown above the ledger in the right column (online party panel). */
  side?: HTMLElement;
  /** Label of the Esc prompt when this view can go back. */
  backVerb?: string;
}

/** Lives pips of an item instance: `cur` filled of `max`. */
export function livesHtml(cur: number, max: number): string {
  let pips = '';
  for (let i = 0; i < max; i++) pips += `<i class="${i >= cur ? 'is-spent' : ''}"></i>`;
  return `<span class="rc-lives${cur <= 1 ? ' rc-lives--last' : ''}" aria-hidden="true">${pips}</span>`;
}

export interface TileOpts {
  cls?: string;
  /** Spoken name for the tile (the tile is an image). */
  label?: string;
  count?: number;
  badge?: ['short' | 'new' | 'up' | 'lock', string];
  noSeal?: boolean;
}

/** Kit plate tile for an item instance, or an empty plate. */
export function tileHtml(def: ItemDef | null | undefined, inst: MetaItemInstance | null | undefined, o: TileOpts = {}): string {
  const label = o.label ? ` role="img" aria-label="${esc(o.label)}"` : '';
  if (!inst) return `<span class="rc-tile ${o.cls ?? ''} is-empty"${label}></span>`;
  const art = `<img class="rc-tile__art" src="${itemArtUrl(itemArtKey(def))}" alt="" draggable="false">`;
  const tier = def ? Math.min(5, Math.max(1, def.tier || 1)) : 0;
  const seal = o.noSeal ? '' : inst.extracted ? '<span class="rc-tile__seal" title="Extracted"></span>' : '<span class="rc-tile__seal rc-tile__seal--none" title="Not Extracted"></span>';
  const lives = inst.maxLives ? livesHtml(inst.livesRemaining ?? inst.maxLives, inst.maxLives) : '';
  const count = o.count ? `<span class="rc-tile__count">×${o.count}</span>` : '';
  const badge = o.badge ? `<span class="rc-tile__badge rc-tile__badge--${o.badge[0]}" aria-hidden="true">${o.badge[1]}</span>` : '';
  return `<span class="rc-tile ${o.cls ?? ''}"${tier ? ` data-tier="${tier}"` : ''}${label}>${art}${tier ? '<span class="rc-pip"></span>' : ''}${seal}${lives}${count}${badge}</span>`;
}

/** A plain image tile (hero portrait, map art) in a row. */
export function imageTile(src: string, cls = ''): string {
  return `<span class="rc-tile hub-rowtile hub-portrait ${cls}"><img class="rc-tile__art" src="${src}" alt="" draggable="false"></span>`;
}

export type RowState = 'ok' | 'short' | 'maxed' | 'locked' | 'plain';

export function rowHtml(opts: {
  state: RowState;
  tile: string;
  title: string;
  meta: string;
  aside?: string;
  selected?: boolean;
  attrs?: string;
}): string {
  return `<li><button class="rc-row${opts.state === 'plain' ? '' : ` rc-row--${opts.state}`}" type="button" aria-selected="${opts.selected ? 'true' : 'false'}" ${opts.attrs ?? ''}>
    ${opts.tile}<span class="rc-row__main"><span class="rc-row__title">${opts.title}</span><span class="rc-row__meta">${opts.meta}</span></span>
    <span class="rc-row__aside">${opts.aside ?? ''}</span></button></li>`;
}

export function listHtml(label: string, inner: string): string {
  return `<ul class="rc-list rc-list--rail hub-rows" aria-label="${esc(label)}">${inner}</ul>`;
}

export function factsHtml(rows: Array<[string, string]>): string {
  return `<dl class="rc-ledger__facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

/** Ledger paper content: stamp, kicker, title, body, optional facts and flavour. */
export function ledgerHtml(o: { stamp?: string; kicker: string; title: string; body?: string; mid?: string; facts?: Array<[string, string]>; after?: string; flavour?: string }): string {
  return `<div class="hub-ledger__in"><div class="rc-ledger__head"><span class="rc-ledger__stamp">${o.stamp ? `<img src="${o.stamp}" alt="">` : '<span></span>'}</span>
    <div><div class="rc-ledger__kicker">${o.kicker}</div><h2 class="rc-ledger__title">${o.title}</h2></div></div>
    ${o.body ? `<p class="rc-ledger__body">${o.body}</p>` : ''}${o.mid ?? ''}
    ${o.facts ? `<hr class="rc-ledger__rule">${factsHtml(o.facts)}` : ''}${o.after ?? ''}
    ${o.flavour ? `<p class="rc-ledger__flavour">${o.flavour}</p>` : ''}</div>`;
}

/** Footer prompt: a keycap and a verb. `attrs` carries the `data-*` hook the Dive tab listens to. */
export function promptHtml(key: string, verb: string, attrs = '', tone = ''): string {
  return `<button class="rc-prompt${tone ? ` rc-prompt--${tone}` : ''}" type="button" ${attrs}><span class="rc-key">${key}</span>${verb}</button>`;
}

export interface ReadyCheck {
  tone: 'ok' | 'warn' | 'bad';
  text: string;
}

/** Readiness list for the kit check and the dive manifest. */
export function checksHtml(checks: ReadyCheck[]): string {
  const icon = { ok: 'check', warn: 'warn', bad: 'x' } as const;
  return `<ul class="hub-checks">${checks.map((c) => `<li class="is-${c.tone}">${hubIcon(icon[c.tone])}<span>${c.text}</span></li>`).join('')}</ul>`;
}

/** Values every Dive step reads. Built once per render by `DiveTabView`. */
export interface DiveCtx {
  backend: import('../../meta/types').MetaBackend;
  snap: MetaSnapshot;
  queueMode: import('../../meta/types').QueueModeId;
  mapDef: import('../../meta/types').MapDef;
  me: import('../../meta/types').SquadMemberView | undefined;
  /** Online, in a party, and not the leader: the map and queue are the leader's call. */
  lockedByLeader: boolean;
  /** The map needs a Verified Raider and this player is not one (online only). */
  needsVerified: boolean;
}

/** Progress bar (kit `.rc-bar`). `v` is 0..1. */
export function barHtml(v: number, cls: string, label: string, now: number, max: number): string {
  return `<div class="rc-bar rc-bar--sm ${cls}" style="--v:${Math.min(1, Math.max(0, v)).toFixed(3)}" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${now}"><i class="rc-bar__fill"></i></div>`;
}
