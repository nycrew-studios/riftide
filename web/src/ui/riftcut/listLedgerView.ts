/**
 * ListLedger view (SPEC-0016 §3.1): the one DOM component behind every list + ledger screen.
 * It draws a `ListLedgerModel` and never computes a price: Enter calls `callbacks.onVerb`,
 * the meta backend decides, and the host calls `setModel` again from the next snapshot.
 *
 * Mount `view.element`, call `view.setModel(model)` on every snapshot, and `view.destroy()` to unmount.
 */
import { artUrl, heroPortraitUrl, heroSplashUrl } from '../art';
import {
  chitModel,
  ledgerKeyAction,
  resolveSelection,
  stepIndex,
  tileBadge,
  verbPrompt,
  type ActionOutcome,
  type ChitModel,
  type KeyLike,
  type LedgerSpec,
  type ListLedgerModel,
  type ListRowSpec,
  type RowState,
  type SkinCellSpec,
  type TileSpec,
} from './listLedgerModel';

export type TileSize = 'row' | 'stamp' | 'cell';

export interface ListLedgerCallbacks<A> {
  /** Enter, or a tap on the verb. The backend decides; return its outcome. */
  onVerb(row: ListRowSpec<A>, action: A | undefined): ActionOutcome;
  /** A skin picker cell (equip, open the Store, earn-only toast). */
  onAux?(cell: SkinCellSpec<A>): ActionOutcome;
  onTab?(tabId: string): void;
  /** The selected row changed (keys, tap or model refresh with a new id). */
  onSelect?(row: ListRowSpec<A> | undefined): void;
  /** Esc, or the Back prompt. Close a sub-view first, else go back to Dive (SPEC-0015). */
  onBack?(): void;
  /** Extra screen keys, for example R · Reroll. */
  onExtra?(id: string, row: ListRowSpec<A> | undefined): ActionOutcome | void;
}

export interface ListLedgerOptions {
  /** 844×390 `?touch=1`: 44 px rows, Enter button, no Q / E prompts, second tap confirms. */
  touch?: boolean;
  /** Plug in the SPEC-0012 item slot here. The default draws a minimal `.rc-tile`. */
  renderTile?: (tile: TileSpec, ctx: { size: TileSize; state?: string; label?: string }) => HTMLElement;
  /** True while the Settings rebind capture listens: keys are ignored. */
  rebindCapturing?: () => boolean;
  doc?: Document;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const NOTICE_MS = 4200;

const GLYPHS: Record<'tag' | 'time' | 'lock' | 'check', string> = {
  tag: 'M3 12V4h8l9 9-8 8-9-9zM7.5 7.5h.01',
  time: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  check: 'M4 13l5 5L20 6',
};

export class ListLedgerView<A> {
  readonly element: HTMLElement;

  private readonly doc: Document;
  private readonly cb: ListLedgerCallbacks<A>;
  private readonly opts: ListLedgerOptions;
  private model: ListLedgerModel<A> | null = null;
  private index = 0;
  private selectedId: string | undefined;
  private keyTarget: Window | null = null;
  private noticeTimer: number | undefined;

  private readonly head: HTMLElement;
  private readonly purse: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly costs: HTMLElement;
  private readonly ledgerEl: HTMLElement;
  private readonly promptsEl: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly keyHandler = (ev: KeyboardEvent): void => this.handleKey(ev);

  constructor(callbacks: ListLedgerCallbacks<A>, options: ListLedgerOptions = {}) {
    this.cb = callbacks;
    this.opts = options;
    this.doc = options.doc ?? document;
    this.element = this.make('div', `rc-ll${options.touch ? ' rc-touch' : ''}`);
    this.head = this.make('header', 'rc-ll__head');
    this.purse = this.make('div', 'rc-ll__purse');
    this.listEl = this.make('nav', 'rc-ll__list');
    this.costs = this.make('section', 'rc-ll__costs');
    this.ledgerEl = this.make('article', 'rc-ledger rc-ll__ledger');
    this.ledgerEl.setAttribute('aria-live', 'polite');
    this.promptsEl = this.make('footer', 'rc-prompts rc-ll__prompts');
    this.notice = this.make('div', 'rc-ll__notice');
    this.notice.hidden = true;
    this.element.append(this.head, this.purse, this.listEl, this.costs, this.ledgerEl, this.promptsEl);
  }

  /** Listen for Q / E / arrows / Enter / Esc on the window while mounted. */
  attachKeys(target: Window = window): void {
    this.detachKeys();
    target.addEventListener('keydown', this.keyHandler);
    this.keyTarget = target;
  }

  detachKeys(): void {
    this.keyTarget?.removeEventListener('keydown', this.keyHandler);
    this.keyTarget = null;
  }

  destroy(): void {
    this.detachKeys();
    window.clearTimeout(this.noticeTimer);
    this.element.remove();
  }

  get selectedRow(): ListRowSpec<A> | undefined {
    return this.model?.rows[this.index];
  }

  setModel(model: ListLedgerModel<A>): void {
    const prevId = this.selectedId;
    const active = this.doc.activeElement;
    const hadFocus = !!active && this.listEl.contains(active);
    this.model = model;
    this.index = resolveSelection(model.rows, prevId, this.index, model.selectId);
    this.selectedId = model.rows[this.index]?.id;
    this.renderHead();
    this.renderList();
    this.renderSelection(this.selectedId !== prevId, hadFocus);
    if (this.selectedId !== prevId) this.cb.onSelect?.(this.selectedRow);
  }

  /** Move the selection by key, wheel or a prompt tap. Wraps at both ends. */
  step(delta: number): void {
    if (!this.model || this.model.rows.length === 0) return;
    this.select(stepIndex(this.model.rows.length, this.index, delta), true);
  }

  select(index: number, focus = false): void {
    if (!this.model) return;
    const row = this.model.rows[index];
    if (!row) return;
    const changed = row.id !== this.selectedId;
    this.index = index;
    this.selectedId = row.id;
    this.renderSelection(changed, focus);
    if (changed) {
      this.hideNotice();
      this.cb.onSelect?.(row);
    }
  }

  /** Enter. Calls the verb when the prompt is enabled; shakes the short chit and shows the error on refusal. */
  confirm(): void {
    const row = this.selectedRow;
    if (!row) return;
    const prompt = verbPrompt(row);
    if (!prompt.enabled) return;
    const outcome = this.cb.onVerb(row, row.verb?.action);
    this.showOutcome(outcome, row);
  }

  handleKey(ev: KeyboardEvent): void {
    if (!this.element.isConnected) return;
    const action = ledgerKeyAction(ev as KeyLike, {
      rebindCapturing: this.opts.rebindCapturing?.() ?? false,
      extraKeys: this.extraKeyMap(),
    });
    if (!action) return;
    ev.preventDefault();
    if (action === 'prev') this.step(-1);
    else if (action === 'next') this.step(1);
    else if (action === 'confirm') this.confirm();
    else if (action === 'back') this.cb.onBack?.();
    else {
      const out = this.cb.onExtra?.(action.slice('extra:'.length), this.selectedRow);
      if (out) this.showOutcome(out, this.selectedRow);
    }
  }

  /* ───────── rendering ───────── */

  private extraKeyMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const p of this.model?.extraPrompts ?? []) map[p.key.toLowerCase()] = p.id;
    return map;
  }

  private renderHead(): void {
    const m = this.model!;
    this.head.replaceChildren();
    const banner = this.make('div', 'rc-banner is-slam');
    banner.append(this.make('h1', 'rc-banner__title', m.banner.title));
    if (m.banner.sub) banner.append(this.make('span', 'rc-banner__sub', m.banner.sub));
    banner.append(this.shards());
    this.head.append(banner);
    if (m.tabs && m.tabs.length > 0) {
      const tabs = this.make('div', 'rc-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', `${m.banner.title} views`);
      for (const t of m.tabs) {
        const on = t.id === (m.activeTab ?? m.tabs[0].id);
        const b = this.make('button', `rc-tab${on ? ' is-current' : ''}`);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(on));
        b.dataset.tab = t.id;
        b.append(this.doc.createTextNode(t.label));
        if (t.count !== undefined) b.append(' ', this.make('span', 'rc-tab__count', String(t.count)));
        b.addEventListener('click', () => this.cb.onTab?.(t.id));
        tabs.append(b);
      }
      this.head.append(tabs);
    }
    this.purse.replaceChildren();
    this.purse.hidden = !m.purse;
    if (m.purse) {
      const plate = this.make('div', 'rc-plate');
      plate.append(
        this.make('span', 'rc-coin'),
        this.make('span', 'rc-label', m.purse.label),
        this.make('span', 'rc-num rc-ll__purse-num', m.purse.value.toLocaleString('en-US'))
      );
      plate.firstElementChild?.setAttribute('aria-hidden', 'true');
      this.purse.append(plate);
    }
  }

  private shards(): HTMLElement {
    const s = this.make('span', 'rc-banner__shards');
    s.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) s.append(this.make('i', 'rc-shard'));
    return s;
  }

  private renderList(): void {
    const m = this.model!;
    this.listEl.replaceChildren();
    this.listEl.setAttribute('aria-label', m.listLabel);
    const ul = this.make('ul', 'rc-list rc-list--rail rc-ll__rows');
    ul.setAttribute('role', 'listbox');
    ul.setAttribute('aria-label', m.listLabel);
    let lastGroup: string | undefined;
    m.rows.forEach((row, i) => {
      if (row.group && row.group.id !== lastGroup) {
        lastGroup = row.group.id;
        ul.append(this.groupHeader(row.group));
      }
      ul.append(this.rowItem(row, i));
    });
    if (m.rows.length === 0 && m.empty) {
      const li = this.make('li', 'rc-ll__empty');
      li.setAttribute('role', 'presentation');
      li.textContent = m.empty.text;
      ul.append(li);
    }
    const knob = this.make('span', 'rc-list__knob');
    knob.setAttribute('aria-hidden', 'true');
    ul.append(knob);
    this.listEl.append(ul);
  }

  private groupHeader(g: NonNullable<ListRowSpec<A>['group']>): HTMLElement {
    const li = this.make('li', 'rc-ll__group');
    li.setAttribute('role', 'presentation');
    if (g.tile) li.append(this.tile(g.tile, 'cell'));
    li.append(this.make('span', 'rc-ll__group-name', g.name));
    if (g.remit) li.append(this.make('span', 'rc-ll__group-remit', g.remit));
    return li;
  }

  private rowItem(row: ListRowSpec<A>, i: number): HTMLElement {
    const li = this.make('li');
    li.setAttribute('role', 'presentation');
    const b = this.make('button', `rc-row rc-row--${row.state}`);
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(i === this.index));
    b.dataset.rowId = row.id;
    b.dataset.state = row.state;
    b.append(this.tile(row.tile, 'row', row.state));
    const main = this.make('span', 'rc-row__main');
    main.append(this.make('span', 'rc-row__title', row.title), this.make('span', 'rc-row__meta', row.meta));
    b.append(main);
    if (row.aside) b.append(this.aside(row.aside));
    b.addEventListener('click', () => {
      const idx = this.model!.rows.findIndex((r) => r.id === row.id);
      if (idx === this.index && this.opts.touch) this.confirm();
      else this.select(idx, true);
    });
    li.append(b);
    return li;
  }

  private aside(a: NonNullable<ListRowSpec<A>['aside']>): HTMLElement {
    const el = this.make('span', 'rc-row__aside');
    if (a.pips) {
      const pips = this.make('span', 'rc-ll__pips');
      pips.setAttribute('aria-hidden', 'true');
      for (let n = 0; n < a.pips.total; n++) {
        pips.append(this.make('i', n < a.pips.filled ? 'on' : n === a.pips.filled ? 'next' : ''));
      }
      el.append(pips);
    }
    if (a.text) el.append(this.make('span', `rc-num rc-ll__aside-num rc-ll__tone-${a.tone ?? 'gold'}`, a.text));
    if (a.label) el.append(this.make('span', 'rc-label', a.label));
    return el;
  }

  /** Redraw everything that follows the selected row. `swap` cross-fades the ledger (120 ms). */
  private renderSelection(swap: boolean, focus = false): void {
    const m = this.model!;
    const row = this.selectedRow;
    this.markSelected(focus);
    this.renderCosts(row);
    this.renderLedger(row, swap);
    this.renderPrompts(row);
    if (m.rows.length === 0) this.ledgerEl.classList.add('is-empty');
  }

  private markSelected(focus: boolean): void {
    const rows = this.listEl.querySelectorAll<HTMLElement>('.rc-row');
    rows.forEach((b) => {
      const on = b.dataset.rowId === this.selectedId;
      b.setAttribute('aria-selected', String(on));
      if (on && focus) b.focus({ preventScroll: false });
    });
    const sel = this.listEl.querySelector<HTMLElement>('.rc-row[aria-selected="true"]');
    const knob = this.listEl.querySelector<HTMLElement>('.rc-list__knob');
    if (sel && knob && sel.parentElement) {
      knob.style.top = `${sel.parentElement.offsetTop + sel.offsetHeight / 2 - 9}px`;
    }
  }

  private renderCosts(row: ListRowSpec<A> | undefined): void {
    const m = this.model!;
    this.costs.replaceChildren();
    const chits = (row?.chits ?? []).map(chitModel);
    const aux = row?.aux;
    this.costs.hidden = chits.length === 0 && !aux && !m.note;
    if (chits.length > 0) {
      if (m.costsLabel) {
        const head = this.make('div', 'rc-ll__costs-head');
        head.append(this.make('span', 'rc-eyebrow', m.costsLabel));
        this.costs.append(head);
      }
      const wrap = this.make('div', 'rc-costs');
      for (const c of chits) wrap.append(this.chit(c));
      this.costs.append(wrap);
    }
    if (m.note) this.costs.append(this.make('p', 'rc-ll__note', m.note));
    if (aux) this.costs.append(this.auxBlock(aux));
  }

  private chit(c: ChitModel): HTMLElement {
    const el = this.make('div', `rc-cost${c.short ? ' is-short' : ''}`);
    el.dataset.chit = c.id;
    el.append(this.make('span', 'rc-cost__name', c.name), this.chitArt(c));
    el.append(this.make('span', 'rc-cost__need', c.need), this.make('span', 'rc-cost__have', c.have));
    return el;
  }

  private chitArt(c: ChitModel): HTMLElement {
    if (c.icon === 'coin') {
      const coin = this.make('span', 'rc-cost__art rc-coin');
      coin.setAttribute('aria-hidden', 'true');
      return coin;
    }
    if (c.icon === 'item' && c.art) {
      const img = this.make('img', 'rc-cost__art');
      img.src = artUrl(`items/${c.art}.webp`);
      img.alt = '';
      return img;
    }
    const wrap = this.make('span', 'rc-cost__art rc-ll__glyph');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.append(this.svg(c.icon === 'time' ? 'time' : 'tag'));
    return wrap;
  }

  private auxBlock(aux: NonNullable<ListRowSpec<A>['aux']>): HTMLElement {
    const el = this.make('div', 'rc-ll__aux');
    const head = this.make('div', 'rc-ll__costs-head');
    head.append(this.make('span', 'rc-eyebrow', aux.eyebrow));
    if (aux.rule) head.append(this.make('span', 'rc-label', aux.rule));
    el.append(head);
    if (aux.summary) el.append(this.make('span', 'rc-ll__worn', aux.summary));
    const group = this.make('div', 'rc-ll__skins');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', aux.eyebrow);
    for (const cell of aux.cells) group.append(this.skinCell(cell));
    el.append(group);
    return el;
  }

  private skinCell(cell: SkinCellSpec<A>): HTMLElement {
    const wrap = this.make('span', `rc-tilecell rc-ll__skin${cell.equipped ? ' is-on' : ''}`);
    const btn = this.tile(cell.tile, 'cell', undefined, 'button');
    btn.classList.add('rc-ll__skintile');
    if (!cell.owned) btn.classList.add('is-locked');
    btn.setAttribute('aria-label', cell.label);
    btn.dataset.skin = cell.id;
    if (cell.owned) btn.setAttribute('aria-pressed', String(cell.equipped));
    btn.addEventListener('click', () => this.showOutcome(this.cb.onAux?.(cell), this.selectedRow));
    const cap = this.make('span', 'rc-tilecell__cap rc-ll__skincap');
    cap.append(
      this.make('b', undefined, cell.name),
      this.make('span', `rc-ll__how rc-ll__how--${cell.howKind}`, cell.how)
    );
    wrap.append(btn, cap);
    return wrap;
  }

  private renderLedger(row: ListRowSpec<A> | undefined, swap: boolean): void {
    const el = this.ledgerEl;
    el.replaceChildren();
    el.classList.remove('is-empty');
    if (!row) {
      const m = this.model!;
      el.classList.add('is-empty');
      el.append(this.make('h2', 'rc-ledger__title', m.empty?.title ?? m.banner.title));
      el.append(this.make('p', 'rc-ledger__body', m.empty?.text ?? ''));
      return;
    }
    const l: LedgerSpec = row.ledger;
    const head = this.make('div', 'rc-ledger__head');
    const stamp = this.make('span', 'rc-ledger__stamp');
    stamp.append(this.stampArt(l.stamp));
    const titles = this.make('div');
    titles.append(this.make('div', 'rc-ledger__kicker', l.kicker), this.make('h2', 'rc-ledger__title', l.title));
    head.append(stamp, titles);
    el.append(head);
    if (l.body) el.append(this.make('p', 'rc-ledger__body', l.body));
    if (l.preview) el.append(this.previewFigure(l.preview));
    if (l.bar) {
      const bar = this.make('div', 'rc-ll__xp');
      const line = this.make('div', 'rc-ll__xp-line');
      line.append(this.make('span', 'rc-label', l.bar.label), this.make('span', 'rc-num rc-num--ui', l.bar.caption));
      const meter = this.make('div', 'rc-bar rc-bar--sm rc-bar--teal');
      meter.style.setProperty('--v', String(l.bar.max > 0 ? Math.min(1, l.bar.now / l.bar.max) : 0));
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-label', l.bar.label);
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', String(l.bar.max));
      meter.setAttribute('aria-valuenow', String(l.bar.now));
      meter.append(this.make('i', 'rc-bar__fill'));
      bar.append(line, meter);
      el.append(bar);
    }
    if (l.facts.length > 0) {
      el.append(this.make('hr', 'rc-ledger__rule'));
      const dl = this.make('dl', 'rc-ledger__facts');
      for (const [k, v] of l.facts) dl.append(this.make('dt', undefined, k), this.make('dd', undefined, v));
      el.append(dl);
    }
    if (l.track && l.track.length > 0) {
      el.append(this.make('hr', 'rc-ledger__rule'), this.make('span', 'rc-ledger__kicker', 'Unlock track'));
      const ul = this.make('ul', 'rc-ll__track');
      for (const step of l.track) {
        const li = this.make('li', step.done ? 'is-done' : '');
        const icon = this.svg(step.done ? 'check' : 'lock');
        icon.setAttribute('aria-label', step.done ? 'reached' : 'locked');
        li.append(icon, this.make('b', undefined, step.level), this.make('span', undefined, step.text));
        ul.append(li);
      }
      el.append(ul);
    }
    if (l.flavour) el.append(this.make('p', 'rc-ledger__flavour', l.flavour));
    if (swap) this.restartAnimation(el, 'is-swap');
  }

  private previewFigure(p: NonNullable<LedgerSpec['preview']>): HTMLElement {
    const wrap = this.make('div', 'rc-ll__preview');
    const fig = this.make('figure', 'rc-ll__preview-fig');
    const img = this.make('img');
    img.src = heroSplashUrl(p.splash);
    img.alt = '';
    fig.append(img);
    if (p.tint) {
      const tint = this.make('span', 'rc-ll__tint rc-ll__tint--full');
      tint.style.setProperty('--tint', p.tint);
      tint.setAttribute('aria-hidden', 'true');
      fig.append(tint);
    }
    wrap.append(fig);
    if (p.tint && p.accent) {
      const sw = this.make('span', 'rc-ll__swatch rc-ll__swatch--lg');
      sw.setAttribute('aria-hidden', 'true');
      const a = this.make('i');
      a.style.background = p.tint;
      const b = this.make('i');
      b.style.background = p.accent;
      sw.append(a, b);
      wrap.append(sw);
    }
    if (p.caption) wrap.append(this.make('span', 'rc-label', p.caption));
    return wrap;
  }

  private renderPrompts(row: ListRowSpec<A> | undefined): void {
    const m = this.model!;
    const p = verbPrompt(row);
    this.promptsEl.replaceChildren();
    const left = this.make('div', 'rc-prompts__group rc-ll__paging');
    left.append(
      this.prompt('Q', 'Previous', 'paper', () => this.step(-1)),
      this.prompt('E', 'Next', 'paper', () => this.step(1))
    );
    const right = this.make('div', 'rc-prompts__group rc-ll__actions');
    right.append(this.notice);
    if (p.label) {
      const verb = this.prompt('Enter', p.label, p.tone === 'none' ? '' : p.tone, () => this.confirm(), true);
      verb.classList.add('rc-ll__verb');
      if (!p.enabled) verb.setAttribute('aria-disabled', 'true');
      right.append(verb);
    }
    for (const x of m.extraPrompts ?? []) {
      right.append(this.prompt(x.key, x.label, 'paper', () => this.runExtra(x.id)));
    }
    right.append(this.prompt('Esc', m.backLabel, '', () => this.cb.onBack?.()));
    this.promptsEl.append(left, right);
  }

  private runExtra(id: string): void {
    const out = this.cb.onExtra?.(id, this.selectedRow);
    if (out) this.showOutcome(out, this.selectedRow);
  }

  private prompt(key: string, label: string, tone: string, run: () => void, wide = false): HTMLButtonElement {
    const b = this.make('button', `rc-prompt${tone ? ` rc-prompt--${tone}` : ''}`);
    b.type = 'button';
    b.dataset.key = key;
    b.append(this.make('span', `rc-key${wide ? ' rc-key--wide' : ''}`, key), this.doc.createTextNode(label));
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') !== 'true') run();
    });
    return b;
  }

  /* ───────── tiles ───────── */

  private tile(spec: TileSpec, size: TileSize, state?: string, tag: 'span' | 'button' = 'span'): HTMLElement {
    if (this.opts.renderTile && tag === 'span') return this.opts.renderTile(spec, { size, state });
    const el = this.make(tag, `rc-tile rc-ll__tile rc-ll__tile--${size}`);
    if (tag === 'button') (el as HTMLButtonElement).type = 'button';
    if (spec.tier) el.dataset.tier = String(spec.tier);
    const img = this.tileImage(spec);
    if (img) el.append(img);
    if (spec.tint) {
      const tint = this.make('span', 'rc-ll__tint');
      tint.style.setProperty('--tint', spec.tint);
      tint.setAttribute('aria-hidden', 'true');
      el.append(tint);
    }
    if (spec.tint && spec.accent) {
      const sw = this.make('span', 'rc-ll__swatch');
      sw.setAttribute('aria-hidden', 'true');
      const a = this.make('i');
      a.style.background = spec.tint;
      const b = this.make('i');
      b.style.background = spec.accent;
      sw.append(a, b);
      el.append(sw);
    }
    if (spec.tier) el.append(this.make('span', 'rc-pip'));
    const badge = state ? tileBadge(state as RowState, spec) : (spec.badge ?? null);
    if (badge) {
      const bd = this.make('span', `rc-tile__badge rc-tile__badge--${badge.kind}`, badge.glyph);
      bd.setAttribute('aria-hidden', 'true');
      el.append(bd);
    }
    return el;
  }

  private tileImage(spec: TileSpec): HTMLImageElement | null {
    const url = spec.portrait ? heroPortraitUrl(spec.portrait) : spec.art ? artUrl(`items/${spec.art}.webp`) : '';
    if (!url) return null;
    const img = this.make('img', 'rc-tile__art');
    img.src = url;
    img.alt = '';
    img.draggable = false;
    return img;
  }

  private stampArt(spec: TileSpec): HTMLElement {
    const img = this.tileImage(spec);
    if (img) return img;
    const g = this.make('span', 'rc-ll__glyph');
    g.append(this.svg('tag'));
    return g;
  }

  /* ───────── notice and shake ───────── */

  private showOutcome(outcome: ActionOutcome | void | undefined, row: ListRowSpec<A> | undefined): void {
    if (!outcome) return;
    const text = outcome.ok ? outcome.message : outcome.error;
    if (!outcome.ok) this.shakeShortChits();
    if (!text) return;
    this.notice.replaceChildren();
    this.notice.className = `rc-toast rc-ll__toast rc-toast--${outcome.ok ? 'success' : 'refusal'} is-in`;
    this.notice.append(
      this.make('span', 'rc-toast__title', outcome.title ?? (outcome.ok ? (row?.verb?.label ?? 'Done') : 'Not now')),
      this.make('span', 'rc-toast__text', text)
    );
    this.notice.hidden = false;
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.hideNotice(), NOTICE_MS);
  }

  private hideNotice(): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.hidden = true;
  }

  /** Shake the short chit once (coral). Falls back to every chit when none is marked short. */
  private shakeShortChits(): void {
    const short = this.costs.querySelectorAll<HTMLElement>('.rc-cost.is-short');
    const targets = short.length > 0 ? short : this.costs.querySelectorAll<HTMLElement>('.rc-cost');
    targets.forEach((c) => this.restartAnimation(c, 'is-refused'));
  }

  private restartAnimation(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /* ───────── dom helpers ───────── */

  private make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = this.doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  private svg(name: keyof typeof GLYPHS): SVGSVGElement {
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
