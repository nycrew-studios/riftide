/**
 * DOM builders for the ListLedger view (SPEC-0016): tiles, chits, row asides, ledger body, skin picker.
 * Stateless: each function takes a `Dom` and returns elements. The view owns state, events and focus.
 */
import { artUrl, heroPortraitUrl, heroSplashUrl } from '../art';
import type {
  AsideSpec,
  AuxSpec,
  ChitModel,
  LedgerSpec,
  ListRowSpec,
  RowState,
  SkinCellSpec,
  TileSpec,
} from './listLedgerModel';
import { tileBadge } from './listLedgerModel';

export type TileSize = 'row' | 'stamp' | 'cell';
export type TileFn = (spec: TileSpec, size: TileSize, state?: string, tag?: 'span' | 'button') => HTMLElement;

const SVG_NS = 'http://www.w3.org/2000/svg';
const GLYPHS = {
  tag: 'M3 12V4h8l9 9-8 8-9-9zM7.5 7.5h.01',
  time: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  check: 'M4 13l5 5L20 6',
  cross: 'M6 6l12 12M18 6L6 18',
} as const;
export type GlyphName = keyof typeof GLYPHS;

export class Dom {
  constructor(readonly doc: Document) {}

  make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = this.doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  svg(name: GlyphName): SVGSVGElement {
    const svg = this.doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('class', 'rc-ll__svg');
    const path = this.doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', GLYPHS[name]);
    svg.append(path);
    return svg;
  }
}

/* ───────── tiles ───────── */

function swatch(d: Dom, tint: string, accent: string, cls: string): HTMLElement {
  const sw = d.make('span', cls);
  sw.setAttribute('aria-hidden', 'true');
  const a = d.make('i');
  a.style.background = tint;
  const b = d.make('i');
  b.style.background = accent;
  sw.append(a, b);
  return sw;
}

function tileImage(d: Dom, spec: TileSpec): HTMLImageElement | null {
  const url = spec.portrait ? heroPortraitUrl(spec.portrait) : spec.art ? artUrl(`items/${spec.art}.webp`) : '';
  if (!url) return null;
  const img = d.make('img', 'rc-tile__art');
  img.src = url;
  img.alt = '';
  img.draggable = false;
  return img;
}

/** The default plate tile (a minimal `.rc-tile`). SPEC-0012's item slot replaces it through `renderTile`. */
export function tileEl(d: Dom, spec: TileSpec, size: TileSize, state?: string, tag: 'span' | 'button' = 'span'): HTMLElement {
  const el = d.make(tag, `rc-tile rc-ll__tile rc-ll__tile--${size}`);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  if (spec.tier) el.dataset.tier = String(spec.tier);
  const img = tileImage(d, spec);
  if (img) el.append(img);
  if (spec.tint) {
    const tint = d.make('span', 'rc-ll__tint');
    tint.style.setProperty('--tint', spec.tint);
    tint.setAttribute('aria-hidden', 'true');
    el.append(tint);
    if (spec.accent) el.append(swatch(d, spec.tint, spec.accent, 'rc-ll__swatch'));
  }
  if (spec.tier) el.append(d.make('span', 'rc-pip'));
  const badge = state ? tileBadge(state as RowState, spec) : (spec.badge ?? null);
  if (badge) {
    const bd = d.make('span', `rc-tile__badge rc-tile__badge--${badge.kind}`, badge.glyph);
    bd.setAttribute('aria-hidden', 'true');
    el.append(bd);
  }
  return el;
}

export function stampArt(d: Dom, spec: TileSpec): HTMLElement {
  const img = tileImage(d, spec);
  if (img) return img;
  const g = d.make('span', 'rc-ll__glyph');
  g.append(d.svg('tag'));
  return g;
}

/* ───────── list pieces ───────── */

export function groupHeaderEl<A>(d: Dom, g: NonNullable<ListRowSpec<A>['group']>, tile: TileFn): HTMLElement {
  const li = d.make('li', 'rc-ll__group');
  li.setAttribute('role', 'presentation');
  if (g.tile) li.append(tile(g.tile, 'cell'));
  li.append(d.make('span', 'rc-ll__group-name', g.name));
  if (g.remit) li.append(d.make('span', 'rc-ll__group-remit', g.remit));
  return li;
}

export function asideEl(d: Dom, a: AsideSpec): HTMLElement {
  const el = d.make('span', 'rc-row__aside');
  if (a.pips) {
    const pips = d.make('span', 'rc-ll__pips');
    pips.setAttribute('aria-hidden', 'true');
    for (let n = 0; n < a.pips.total; n++) {
      pips.append(d.make('i', n < a.pips.filled ? 'on' : n === a.pips.filled ? 'next' : ''));
    }
    el.append(pips);
  }
  if (a.text) el.append(d.make('span', `rc-num rc-ll__aside-num rc-ll__tone-${a.tone ?? 'gold'}`, a.text));
  // A label-only aside takes its tone from the spec; with text, the label stays neutral.
  if (a.label) el.append(d.make('span', `rc-label${a.tone && !a.text ? ` rc-ll__tone-${a.tone}` : ''}`, a.label));
  return el;
}

/* ───────── chits and aux ───────── */

function chitArt(d: Dom, c: ChitModel): HTMLElement {
  if (c.icon === 'coin') {
    const coin = d.make('span', 'rc-cost__art rc-coin');
    coin.setAttribute('aria-hidden', 'true');
    return coin;
  }
  if (c.icon === 'item' && c.art) {
    const img = d.make('img', 'rc-cost__art');
    img.src = artUrl(`items/${c.art}.webp`);
    img.alt = '';
    return img;
  }
  const wrap = d.make('span', 'rc-cost__art rc-ll__glyph');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(d.svg(c.icon === 'time' ? 'time' : 'tag'));
  return wrap;
}

export function chitEl(d: Dom, c: ChitModel): HTMLElement {
  const el = d.make('div', `rc-cost${c.short ? ' is-short' : ''}`);
  el.dataset.chit = c.id;
  el.append(d.make('span', 'rc-cost__name', c.name), chitArt(d, c));
  el.append(d.make('span', 'rc-cost__need', c.need), d.make('span', 'rc-cost__have', c.have));
  return el;
}

function skinCellEl<A>(d: Dom, cell: SkinCellSpec<A>, tile: TileFn, onPick: (cell: SkinCellSpec<A>) => void): HTMLElement {
  const wrap = d.make('span', `rc-tilecell rc-ll__skin${cell.equipped ? ' is-on' : ''}`);
  const btn = tile(cell.tile, 'cell', undefined, 'button');
  btn.classList.add('rc-ll__skintile');
  if (!cell.owned) btn.classList.add('is-locked');
  btn.setAttribute('aria-label', cell.label);
  btn.dataset.skin = cell.id;
  if (cell.owned) btn.setAttribute('aria-pressed', String(cell.equipped));
  btn.addEventListener('click', () => onPick(cell));
  const cap = d.make('span', 'rc-tilecell__cap rc-ll__skincap');
  cap.append(d.make('b', undefined, cell.name), d.make('span', `rc-ll__how rc-ll__how--${cell.howKind}`, cell.how));
  wrap.append(btn, cap);
  return wrap;
}

/** The skin picker under the list (Class screen). */
export function auxEl<A>(d: Dom, aux: AuxSpec<A>, tile: TileFn, onPick: (cell: SkinCellSpec<A>) => void): HTMLElement {
  const el = d.make('div', 'rc-ll__aux');
  const head = d.make('div', 'rc-ll__costs-head');
  head.append(d.make('span', 'rc-eyebrow', aux.eyebrow));
  if (aux.rule) head.append(d.make('span', 'rc-label', aux.rule));
  el.append(head);
  if (aux.summary) el.append(d.make('span', 'rc-ll__worn', aux.summary));
  const group = d.make('div', 'rc-ll__skins');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', aux.eyebrow);
  for (const cell of aux.cells) group.append(skinCellEl(d, cell, tile, onPick));
  el.append(group);
  return el;
}

/* ───────── ledger ───────── */

function previewEl(d: Dom, p: NonNullable<LedgerSpec['preview']>): HTMLElement {
  const wrap = d.make('div', 'rc-ll__preview');
  const fig = d.make('figure', 'rc-ll__preview-fig');
  const img = d.make('img');
  img.src = heroSplashUrl(p.splash);
  img.alt = '';
  fig.append(img);
  if (p.tint) {
    const tint = d.make('span', 'rc-ll__tint rc-ll__tint--full');
    tint.style.setProperty('--tint', p.tint);
    tint.setAttribute('aria-hidden', 'true');
    fig.append(tint);
  }
  wrap.append(fig);
  if (p.tint && p.accent) wrap.append(swatch(d, p.tint, p.accent, 'rc-ll__swatch rc-ll__swatch--lg'));
  if (p.caption) wrap.append(d.make('span', 'rc-label', p.caption));
  return wrap;
}

function barEl(d: Dom, bar: NonNullable<LedgerSpec['bar']>): HTMLElement {
  const wrap = d.make('div', 'rc-ll__xp');
  const line = d.make('div', 'rc-ll__xp-line');
  line.append(d.make('span', 'rc-label', bar.label), d.make('span', 'rc-num rc-num--ui', bar.caption));
  const meter = d.make('div', 'rc-bar rc-bar--sm rc-bar--teal');
  meter.style.setProperty('--v', String(bar.max > 0 ? Math.min(1, bar.now / bar.max) : 0));
  meter.setAttribute('role', 'meter');
  meter.setAttribute('aria-label', bar.label);
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', String(bar.max));
  meter.setAttribute('aria-valuenow', String(bar.now));
  meter.append(d.make('i', 'rc-bar__fill'));
  wrap.append(line, meter);
  return wrap;
}

function trackEl(d: Dom, track: NonNullable<LedgerSpec['track']>): HTMLElement {
  const ul = d.make('ul', 'rc-ll__track');
  for (const step of track) {
    const li = d.make('li', step.done ? 'is-done' : '');
    const icon = d.svg(step.done ? 'check' : 'lock');
    icon.setAttribute('aria-label', step.done ? 'reached' : 'locked');
    li.append(icon, d.make('b', undefined, step.level), d.make('span', undefined, step.text));
    ul.append(li);
  }
  return ul;
}

/** Fill the paper ledger pane: stamp, kicker, title, body, preview, bar, facts, track, flavour. */
export function fillLedger(d: Dom, el: HTMLElement, l: LedgerSpec): void {
  const head = d.make('div', 'rc-ledger__head');
  const stamp = d.make('span', 'rc-ledger__stamp');
  stamp.append(stampArt(d, l.stamp));
  const titles = d.make('div');
  titles.append(d.make('div', 'rc-ledger__kicker', l.kicker), d.make('h2', 'rc-ledger__title', l.title));
  head.append(stamp, titles);
  el.append(head);
  if (l.body) el.append(d.make('p', 'rc-ledger__body', l.body));
  if (l.preview) el.append(previewEl(d, l.preview));
  if (l.bar) el.append(barEl(d, l.bar));
  if (l.facts.length > 0) {
    el.append(d.make('hr', 'rc-ledger__rule'));
    const dl = d.make('dl', 'rc-ledger__facts');
    for (const [k, v] of l.facts) dl.append(d.make('dt', undefined, k), d.make('dd', undefined, v));
    el.append(dl);
  }
  if (l.track && l.track.length > 0) {
    el.append(d.make('hr', 'rc-ledger__rule'), d.make('span', 'rc-ledger__kicker', 'Unlock track'), trackEl(d, l.track));
  }
  if (l.flavour) el.append(d.make('p', 'rc-ledger__flavour', l.flavour));
}
