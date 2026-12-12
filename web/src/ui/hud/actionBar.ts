// SPEC-0017 §3.1 action bar: draws `ActionBarSpec[]` into `#raid-actions` as `.rc-action` bars, newest on top. Per frame it
// touches only the fill's `transform` and `textContent`; classes change only when a bar changes state. The model is
// `actionModel.ts`; nothing here times an action.
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { UI_ICONS } from '../icons';
import { barTitle, type ActionBarSpec, type ActionId } from './actionModel';
import { setText } from './dom';

const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS: Record<ActionId, string> = {
  drink: UI_ICONS.potion(28),
  search: UI_ICONS.crate(28),
  reviving: svg('<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>'),
  revived: svg('<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>'),
  downed: svg('<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/>'),
  extract: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>'),
  charge: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>'),
};

interface Card {
  el: HTMLElement;
  lab: HTMLElement;
  what: HTMLElement;
  time: HTMLElement;
  fill: HTMLElement;
  hint: HTMLElement;
  holdBtn: HTMLElement | null;
  state: string;
  paused: boolean;
  fillRounded: number;
  hintText: string | null;
  hold: number;
}

export interface ActionBarOptions {
  touch: boolean;
  /** The Give up button is held (pointer): the client counts the hold against the sim's `giveUpHoldTicks`. */
  onGiveUpHold: (held: boolean) => void;
  /** The stack's height in px, when a bar comes, goes or changes state: the interact prompt lifts above it. */
  onLayout?: (heightPx: number) => void;
}

export class ActionBarView {
  private readonly cards = new Map<ActionId, Card>();
  private layoutSig = '';

  constructor(
    readonly mount: HTMLElement,
    private readonly opts: ActionBarOptions,
  ) {
    mount.classList.add('rc-actions');
  }

  /** The `.rc-action` of a bar, for tests and for the toast lift. */
  cardEl(id: ActionId): HTMLElement | null {
    return this.cards.get(id)?.el ?? null;
  }

  private extra: HTMLElement | null = null;

  /** `extra` (the touch Revive button, SPEC-0003) sits under the bars, nearest the kit. */
  render(bars: readonly ActionBarSpec[], giveUpProgress: number, extra: HTMLElement | null = null): void {
    if (extra !== this.extra) {
      this.extra?.remove();
      this.extra = extra;
      if (extra) this.mount.append(extra);
    }
    const keep = new Set<ActionId>();
    bars.forEach((b, idx) => {
      keep.add(b.id);
      const card = this.cards.get(b.id) ?? this.build(b);
      this.update(card, b, giveUpProgress);
      if (this.mount.children[idx] !== card.el) this.mount.insertBefore(card.el, this.mount.children[idx] ?? null);
    });
    for (const [id, card] of this.cards) {
      if (keep.has(id)) continue;
      card.el.remove();
      this.cards.delete(id);
    }
    const sig = bars.map((b) => `${b.id}:${b.state}`).join('|') + (extra ? '|+' : '');
    if (sig !== this.layoutSig) {
      this.layoutSig = sig;
      this.opts.onLayout?.(bars.length || extra ? this.mount.offsetHeight : 0);
    }
    if (feelTrace.on) {
      // One entry per frame the stack changes: `drink:running:0.40`. A test reads the first entry and the fill-1 one.
      traceHud('action_bar', bars.length ? bars.map((b) => `${b.id}:${b.state}:${b.fill.toFixed(2)}:${barTitle(b)}`).join(' | ') : null);
    }
  }

  private build(b: ActionBarSpec): Card {
    const el = document.createElement('div');
    el.className = `rc-action rc-action--${b.tone} hud-act is-in${this.opts.touch ? ' rc-action--sm' : ''}`;
    el.dataset.action = b.id;
    el.innerHTML =
      `<span class="rc-action__icon">${ICONS[b.id]}</span>` +
      // Screen readers hear the label when it changes (start, interrupted, done), not the time text that changes every frame.
      `<span class="rc-action__label" aria-live="polite"><span class="hud-act__lab"></span><span class="rc-action__what"></span></span>` +
      `<span class="rc-action__time" aria-hidden="true"></span><span class="rc-action__track"><span class="rc-action__fill"></span></span>` +
      `<span class="rc-action__hint"></span>`;
    const q = <T extends HTMLElement>(sel: string) => el.querySelector(sel) as T;
    const card: Card = {
      el,
      lab: q('.hud-act__lab'),
      what: q('.rc-action__what'),
      time: q('.rc-action__time'),
      fill: q('.rc-action__fill'),
      hint: q('.rc-action__hint'),
      holdBtn: null,
      state: '',
      paused: false,
      fillRounded: -1,
      hintText: null,
      hold: -1,
    };
    if (b.giveUp) card.holdBtn = this.buildGiveUp(card.hint);
    this.cards.set(b.id, card);
    this.mount.append(el);
    return card;
  }

  /** `Hold F · Give up`: a danger button whose hold fill is `giveUpProgress` (the sim's `giveUpHoldTicks`). Hold G is not built yet (§8). */
  private buildGiveUp(hint: HTMLElement): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'give-up-btn';
    btn.className = 'rc-btn rc-btn--danger rc-btn--sm hud-act__giveup';
    btn.innerHTML = `<i class="hud-hold" aria-hidden="true"></i><span class="rc-key rc-key--sm">F</span><span>Hold · Give up</span>`;
    const hold = (held: boolean) => this.opts.onGiveUpHold(held);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId); // a thumb that slides off the button keeps the hold (touch)
      hold(true);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, () => hold(false));
    btn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) hold(true);
    });
    btn.addEventListener('keyup', () => hold(false));
    hint.append(btn);
    return btn;
  }

  private update(c: Card, b: ActionBarSpec, giveUpProgress: number): void {
    if (c.state !== b.state) {
      c.state = b.state;
      c.el.classList.toggle('is-interrupted', b.state === 'interrupted');
      c.el.classList.toggle('is-done', b.state === 'done');
    }
    if (c.paused !== b.paused) {
      c.paused = b.paused;
      c.el.classList.toggle('is-paused', b.paused);
    }
    c.el.classList.toggle('is-sting', b.sting);
    setText(c.lab, b.what ? `${b.label} · ` : b.label);
    setText(c.what, b.what);
    setText(c.time, b.time);
    const r = Math.round(b.fill * 500) / 500;
    if (r !== c.fillRounded) {
      c.fillRounded = r;
      c.fill.style.transform = `scaleX(${r})`;
    }
    // The hint row: text for a running bar, the Give up button for the downed bar, gone once the bar is interrupted or done.
    if (c.hintText !== b.hint) {
      c.hintText = b.hint;
      if (!c.holdBtn) setText(c.hint, b.hint ?? '');
    }
    const showHint = b.state === 'running' && (Boolean(b.hint) || b.giveUp);
    if (c.hint.hidden === showHint) c.hint.hidden = !showHint;
    if (c.holdBtn) {
      const h = Math.round(Math.max(0, Math.min(1, giveUpProgress)) * 100) / 100;
      if (h !== c.hold) {
        c.hold = h;
        c.holdBtn.style.setProperty('--hold', String(h));
      }
    }
  }
}
