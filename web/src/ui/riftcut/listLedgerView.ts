/**
 * ListLedger view (SPEC-0016 §3.1): the one DOM component behind every list + ledger screen.
 * It draws a `ListLedgerModel` and never computes a price: Enter calls `callbacks.onVerb`,
 * the meta backend decides, and the host calls `setModel` again from the next snapshot.
 *
 * Mount `view.element`, call `view.setModel(model)` on every snapshot, and `view.destroy()` to unmount.
 */
import {
  chitModel,
  ledgerKeyAction,
  resolveSelection,
  stepIndex,
  verbPrompt,
  type ActionOutcome,
  type KeyLike,
  type ListLedgerModel,
  type ListRowSpec,
  type SkinCellSpec,
  type TileSpec,
} from './listLedgerModel';
import { asideEl, auxEl, chitEl, Dom, fillLedger, groupHeaderEl, tileEl, type TileFn, type TileSize } from './listLedgerParts';

export type { TileSize };

/**
 * Make `parent`'s children exactly `nodes`, in order, without detaching a node that is already in place
 * (a detached input loses focus and its caret).
 */
function reconcile(parent: HTMLElement, nodes: Node[]): void {
  const want = new Set(nodes);
  for (const child of [...parent.childNodes]) if (!want.has(child)) child.remove();
  nodes.forEach((node, i) => {
    const at = parent.childNodes[i];
    if (at !== node) parent.insertBefore(node, at ?? null);
  });
}


export interface ListLedgerCallbacks<A> {
  /** Enter, or a tap on the verb. The backend decides; return its outcome. */
  onVerb(row: ListRowSpec<A>, action: A | undefined): ActionOutcome;
  /** A skin picker cell (equip, open the Store, earn-only toast). */
  onAux?(cell: SkinCellSpec<A>): ActionOutcome;
  onTab?(tabId: string, level?: 'tab' | 'sub'): void;
  /** A number field changed (Market price, quantity). `null` = the field is empty. The host updates its state and calls `setModel`. */
  onInput?(rowId: string, inputId: string, value: number | null): void;
  /** The search field changed. The host keeps the text, filters the rows and calls `setModel`. */
  onSearch?(text: string): void;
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
  /** The hub shell routes Esc (main.ts → `handleEscape`): the view must not also act on the key. The Esc prompt still calls `onBack`. */
  hostHandlesEscape?: boolean;
  /** True while something on top of the screen owns the keys (a hub modal): the window handler does nothing. */
  isBlocked?: () => boolean;
  doc?: Document;
}

const NOTICE_MS = 4200;

/**
 * True when Enter or Space targets a focused control that is not a list row (picker tile, tab, prompt).
 * That control activates itself; the view must not confirm the selected row or block the click.
 */
function ownsActivation(ev: KeyboardEvent): boolean {
  if (ev.key !== 'Enter' && ev.key !== ' ') return false;
  const t = ev.target as Element | null;
  if (!t || typeof t.closest !== 'function') return false;
  const control = t.closest('button, [role="button"], [aria-pressed]');
  return !!control && !control.classList.contains('rc-row');
}

export class ListLedgerView<A> {
  readonly element: HTMLElement;

  private readonly doc: Document;
  private readonly d: Dom;
  private readonly cb: ListLedgerCallbacks<A>;
  private readonly opts: ListLedgerOptions;
  private model: ListLedgerModel<A> | null = null;
  private index = 0;
  private selectedId: string | undefined;
  private keyTarget: Window | null = null;
  private noticeTimer: number | undefined;
  /** Host-owned prompts appended to the footer (the Dive tab adds V and the Dive button to Contracts). */
  private footerExtra: HTMLElement | null = null;
  /** The two typing controls outlive `setModel`: a rebuild would drop focus and the caret mid-typing. */
  private inputsWrap: HTMLElement | null = null;
  private banner: HTMLElement | null = null;
  private bannerKey = '';
  private readonly searchWrap: HTMLElement;
  private readonly searchInput: HTMLInputElement;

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
    this.d = new Dom(this.doc);
    this.element = this.d.make('div', `rc-ll${options.touch ? ' rc-touch' : ''}`);
    this.head = this.d.make('header', 'rc-ll__head');
    this.purse = this.d.make('div', 'rc-ll__purse');
    this.listEl = this.d.make('nav', 'rc-ll__list');
    this.costs = this.d.make('section', 'rc-ll__costs');
    this.ledgerEl = this.d.make('article', 'rc-ledger rc-ll__ledger');
    this.ledgerEl.setAttribute('aria-live', 'polite');
    this.promptsEl = this.d.make('footer', 'rc-prompts rc-ll__prompts');
    this.notice = this.d.make('div', 'rc-ll__notice');
    this.notice.hidden = true;
    this.searchWrap = this.d.make('label', 'rc-ll__search');
    this.searchInput = this.d.make('input', 'rc-ll__input rc-ll__input--search');
    this.searchInput.type = 'search';
    this.searchInput.autocomplete = 'off';
    this.searchInput.addEventListener('input', () => this.cb.onSearch?.(this.searchInput.value));
    this.searchInput.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      // Esc in the field clears it, then leaves it. It never reaches the hub's Esc routing (that would close the screen).
      ev.stopPropagation();
      ev.preventDefault();
      if (this.searchInput.value) {
        this.searchInput.value = '';
        this.cb.onSearch?.('');
      } else this.searchInput.blur();
    });
    this.searchWrap.append(this.searchInput);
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
    const focusedSkin = active && this.costs.contains(active)
      ? active.closest<HTMLElement>('.rc-ll__skintile')?.dataset.skin
      : undefined;
    this.model = model;
    this.index = resolveSelection(model.rows, prevId, this.index, model.selectId);
    this.selectedId = model.rows[this.index]?.id;
    if (this.selectedId !== prevId) this.hideNotice();
    this.renderHead();
    this.renderList();
    this.renderSelection(this.selectedId !== prevId, hadFocus);
    if (focusedSkin && this.selectedId === prevId) this.focusAux(focusedSkin);
    if (this.selectedId !== prevId) this.cb.onSelect?.(this.selectedRow);
  }

  /** Follow a deep link or a reordered purchase without activating the selected row. */
  focusSelectedRow(): void {
    this.listEl.querySelector<HTMLElement>('.rc-row[aria-selected="true"]')?.focus();
  }

  /** Deep link: focus one picker tile (Store → Class with a skin). Returns false when the selected row has no such tile. */
  focusAux(cellId: string): boolean {
    const tile = [...this.costs.querySelectorAll<HTMLElement>('.rc-ll__skintile')].find((t) => t.dataset.skin === cellId);
    tile?.focus({ preventScroll: false });
    return Boolean(tile);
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
    // An already selected row still owns its live preview and focused controls.
    if (row.id === this.selectedId) {
      if (focus) this.focusSelectedRow();
      return;
    }
    this.index = index;
    this.selectedId = row.id;
    this.renderSelection(true, focus);
    this.hideNotice();
    this.cb.onSelect?.(row);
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

  /** Add host prompts after Esc in the footer. Pass `null` to remove them. The next render draws them. */
  setFooterExtra(node: HTMLElement | null): void {
    this.footerExtra = node;
  }

  handleKey(ev: KeyboardEvent): void {
    if (!this.element.isConnected) return;
    if (this.opts.isBlocked?.()) return;
    // Holding Enter across a Class / Store link must not buy or equip the focused skin.
    if (ev.repeat && ev.key === 'Enter' && (this.model?.screen === 'class' || this.model?.screen === 'store')) {
      ev.preventDefault();
      return;
    }
    if (ownsActivation(ev)) return;
    const action = ledgerKeyAction(ev as KeyLike, {
      rebindCapturing: this.opts.rebindCapturing?.() ?? false,
      extraKeys: this.extraKeyMap(),
    });
    if (!action) return;
    if (action === 'back' && this.opts.hostHandlesEscape) return;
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
    // The banner slams in once per title and sub-line. Typing in a field redraws the head on every key: keep the same node then.
    const bannerKey = `${m.banner.title}|${m.banner.sub ?? ''}`;
    if (!this.banner || this.bannerKey !== bannerKey) {
      const banner = this.d.make('div', 'rc-banner is-slam');
      banner.append(this.d.make('h1', 'rc-banner__title', m.banner.title));
      if (m.banner.sub) banner.append(this.d.make('span', 'rc-banner__sub', m.banner.sub));
      banner.append(this.shards());
      this.banner = banner;
      this.bannerKey = bannerKey;
    }
    const parts: Node[] = [this.banner];
    if (m.tabs && m.tabs.length > 0) parts.push(this.tabRow(m.tabs, m.activeTab, 'tab', `${m.banner.title} views`));
    if (m.subTabs && m.subTabs.length > 0) {
      parts.push(this.tabRow(m.subTabs, m.activeSubTab, 'sub', `${m.banner.title} sections`, 'rc-ll__subtabs'));
    }
    if (m.search) {
      const input = this.searchInput;
      input.id = `${m.screen}-search-input`;
      input.placeholder = m.search.placeholder;
      input.setAttribute('aria-label', m.search.label);
      if (this.doc.activeElement !== input) input.value = m.search.value;
      parts.push(this.searchWrap);
    }
    reconcile(this.head, parts);
    this.purse.replaceChildren();
    this.purse.hidden = !m.purse;
    if (m.purse) {
      const plate = this.d.make('div', 'rc-plate');
      plate.append(
        this.d.make('span', 'rc-coin'),
        this.d.make('span', 'rc-label', m.purse.label),
        this.d.make('span', 'rc-num rc-ll__purse-num', m.purse.value.toLocaleString('en-US'))
      );
      plate.firstElementChild?.setAttribute('aria-hidden', 'true');
      this.purse.append(plate);
    }
  }

  private tabRow(
    tabs: ReadonlyArray<{ id: string; label: string; count?: number }>,
    active: string | undefined,
    level: 'tab' | 'sub',
    label: string,
    extra = ''
  ): HTMLElement {
    const row = this.d.make('div', `rc-tabs${extra ? ` ${extra}` : ''}`);
    row.setAttribute('role', 'tablist');
    row.setAttribute('aria-label', label);
    for (const t of tabs) {
      const on = t.id === (active ?? tabs[0].id);
      const b = this.d.make('button', `rc-tab${on ? ' is-current' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(on));
      b.dataset.tab = t.id;
      if (level === 'sub') b.dataset.level = 'sub';
      b.append(this.doc.createTextNode(t.label));
      if (t.count !== undefined) b.append(' ', this.d.make('span', 'rc-tab__count', String(t.count)));
      b.addEventListener('click', () => this.cb.onTab?.(t.id, level));
      row.append(b);
    }
    return row;
  }

  private shards(): HTMLElement {
    const s = this.d.make('span', 'rc-banner__shards');
    s.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) s.append(this.d.make('i', 'rc-shard'));
    return s;
  }

  private renderList(): void {
    const m = this.model!;
    this.listEl.replaceChildren();
    this.listEl.setAttribute('aria-label', m.listLabel);
    const ul = this.d.make('ul', 'rc-list rc-list--rail rc-ll__rows');
    ul.setAttribute('role', 'listbox');
    ul.setAttribute('aria-label', m.listLabel);
    let lastGroup: string | undefined;
    m.rows.forEach((row, i) => {
      if (row.group && row.group.id !== lastGroup) {
        lastGroup = row.group.id;
        ul.append(groupHeaderEl(this.d, row.group, this.tile));
      }
      ul.append(this.rowItem(row, i));
    });
    if (m.rows.length === 0 && m.empty) {
      const li = this.d.make('li', 'rc-ll__empty');
      li.setAttribute('role', 'presentation');
      li.textContent = m.empty.text;
      ul.append(li);
    }
    const knob = this.d.make('span', 'rc-list__knob');
    knob.setAttribute('aria-hidden', 'true');
    ul.append(knob);
    this.listEl.append(ul);
  }

  private rowItem(row: ListRowSpec<A>, i: number): HTMLElement {
    const li = this.d.make('li');
    li.setAttribute('role', 'presentation');
    const b = this.d.make('button', `rc-row rc-row--${row.state}`);
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(i === this.index));
    b.dataset.rowId = row.id;
    b.dataset.state = row.state;
    b.append(this.tile(row.tile, 'row', row.state));
    const main = this.d.make('span', 'rc-row__main');
    main.append(this.d.make('span', 'rc-row__title', row.title), this.d.make('span', 'rc-row__meta', row.meta));
    b.append(main);
    if (row.aside) b.append(asideEl(this.d, row.aside));
    b.addEventListener('click', () => {
      const idx = this.model!.rows.findIndex((r) => r.id === row.id);
      if (idx === this.index && this.opts.touch) this.confirm();
      else this.select(idx, true);
    });
    li.append(b);
    return li;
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
    const chits = (row?.chits ?? []).map(chitModel);
    const aux = row?.aux;
    const inputs = row?.inputs ?? [];
    this.costs.hidden = chits.length === 0 && !aux && !m.note && inputs.length === 0;
    const parts: Node[] = [];
    if (chits.length > 0) {
      if (m.costsLabel) {
        const head = this.d.make('div', 'rc-ll__costs-head');
        head.append(this.d.make('span', 'rc-eyebrow', m.costsLabel));
        parts.push(head);
      }
      const wrap = this.d.make('div', 'rc-costs');
      for (const c of chits) wrap.append(chitEl(this.d, c));
      parts.push(wrap);
    }
    if (inputs.length > 0 && row) parts.push(this.inputsEl(row, inputs));
    if (m.note) parts.push(this.d.make('p', 'rc-ll__note', m.note));
    if (aux) parts.push(auxEl(this.d, aux, this.tile, (cell) => this.showOutcome(this.cb.onAux?.(cell), this.selectedRow)));
    reconcile(this.costs, parts);
  }

  /**
   * The number fields of the selected row. While the same row shows the same fields, the elements stay: a field with focus
   * keeps the text the player typed (an empty field stays empty, "12" can grow to "120"); the other fields follow the model.
   * The text is replaced by the model's clamped value when the field loses focus.
   */
  private inputsEl(row: ListRowSpec<A>, inputs: NonNullable<ListRowSpec<A>['inputs']>): HTMLElement {
    const sig = `${row.id}|${inputs.map((i) => i.id).join(',')}`;
    const keep = this.inputsWrap;
    if (keep && keep.dataset.sig === sig) {
      for (const spec of inputs) this.syncInput(keep.querySelector<HTMLInputElement>(`input[data-input="${spec.id}"]`)!, spec);
      return keep;
    }
    const wrap = this.d.make('div', 'rc-ll__inputs');
    wrap.dataset.sig = sig;
    for (const spec of inputs) {
      const label = this.d.make('label', 'rc-ll__field');
      label.append(this.d.make('span', 'rc-label', spec.label));
      const input = this.d.make('input', 'rc-ll__input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.step = '1';
      input.dataset.input = spec.id;
      this.syncInput(input, spec);
      input.addEventListener('input', () => {
        const raw = input.value.trim();
        const n = Number(raw);
        if (raw === '') this.cb.onInput?.(row.id, spec.id, null);
        else if (Number.isFinite(n)) this.cb.onInput?.(row.id, spec.id, n);
      });
      input.addEventListener('blur', () => {
        const now = this.selectedRow?.inputs?.find((i) => i.id === spec.id);
        if (now && this.selectedRow?.id === row.id) input.value = String(now.value);
      });
      label.append(input);
      wrap.append(label);
    }
    this.inputsWrap = wrap;
    return wrap;
  }

  private syncInput(input: HTMLInputElement, spec: NonNullable<ListRowSpec<A>['inputs']>[number]): void {
    input.min = String(spec.min);
    input.max = String(spec.max);
    if (this.doc.activeElement !== input) input.value = String(spec.value);
  }

  private renderLedger(row: ListRowSpec<A> | undefined, swap: boolean): void {
    const el = this.ledgerEl;
    el.replaceChildren();
    el.classList.remove('is-empty');
    if (!row) {
      const m = this.model!;
      el.classList.add('is-empty');
      el.append(this.d.make('h2', 'rc-ledger__title', m.empty?.title ?? m.banner.title));
      el.append(this.d.make('p', 'rc-ledger__body', m.empty?.text ?? ''));
      return;
    }
    const details = this.d.make('div', 'rc-ll__details');
    fillLedger(this.d, details, row.ledger);
    el.append(details);
    if (swap) this.restartAnimation(el, 'is-swap');
  }


  private renderPrompts(row: ListRowSpec<A> | undefined): void {
    const m = this.model!;
    const p = verbPrompt(row);
    this.promptsEl.replaceChildren();
    const left = this.d.make('div', 'rc-prompts__group rc-ll__paging');
    left.append(
      this.prompt('Q', 'Previous', 'paper', () => this.step(-1)),
      this.prompt('E', 'Next', 'paper', () => this.step(1))
    );
    const right = this.d.make('div', 'rc-prompts__group rc-ll__actions');
    right.append(this.notice);
    if (p.label) {
      const verb = this.prompt('Enter', p.label, p.tone === 'none' ? '' : p.tone, () => this.confirm(), true);
      verb.classList.add('rc-ll__verb');
      if (!p.enabled) verb.setAttribute('aria-disabled', 'true');
      right.append(verb);
    }
    for (const x of m.extraPrompts ?? []) {
      right.append(this.prompt(x.key, x.label, x.tone ?? 'paper', () => this.runExtra(x.id)));
    }
    right.append(this.prompt('Esc', m.backLabel, '', () => this.cb.onBack?.()));
    if (this.footerExtra) right.append(this.footerExtra);
    this.promptsEl.append(left, right);
  }

  private runExtra(id: string): void {
    const out = this.cb.onExtra?.(id, this.selectedRow);
    if (out) this.showOutcome(out, this.selectedRow);
  }

  private prompt(key: string, label: string, tone: string, run: () => void, wide = false): HTMLButtonElement {
    const b = this.d.make('button', `rc-prompt${tone ? ` rc-prompt--${tone}` : ''}`);
    b.type = 'button';
    b.dataset.key = key;
    b.append(this.d.make('span', `rc-key${wide ? ' rc-key--wide' : ''}`, key), this.doc.createTextNode(label));
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') !== 'true') run();
    });
    return b;
  }

  /* ───────── notice and shake ───────── */

  private showOutcome(outcome: ActionOutcome | void | undefined, row: ListRowSpec<A> | undefined): void {
    if (!outcome) return;
    const text = outcome.ok ? outcome.message : outcome.error;
    if (!outcome.ok) this.shakeShortChits();
    if (!text) return;
    this.notice.replaceChildren();
    this.notice.className = `rc-toast rc-ll__toast rc-toast--${outcome.ok ? 'success' : 'refusal'} is-in`;
    const icon = this.d.svg(outcome.ok ? 'check' : 'cross');
    icon.setAttribute('class', 'rc-toast__icon');
    this.notice.append(
      icon,
      this.d.make('span', 'rc-toast__title', outcome.title ?? (outcome.ok ? (row?.verb?.label ?? 'Done') : 'Not now')),
      this.d.make('span', 'rc-toast__text', text)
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

  private tile: TileFn = (spec, size, state, tag = 'span') => {
    if (this.opts.renderTile && tag === 'span') return this.opts.renderTile(spec, { size, state });
    return tileEl(this.d, spec, size, state, tag);
  };
}
