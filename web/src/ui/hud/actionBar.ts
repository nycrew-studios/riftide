// SPEC-0017 §3.1 action bar: draws `ActionBarSpec[]` into `#raid-actions` as `.rc-action` bars, newest on top. Per frame it
// touches only the fill's `transform` and `textContent`; classes change only when a bar changes state. The model is
// `actionModel.ts`; nothing here times an action.
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { UI_ICONS } from '../icons';
import { barTitle, type ActionBarSpec, type ActionId } from './actionModel';
import { setText } from './dom';
import type { KeybindMap } from '../../meta/types';
import { formatKeyCode } from '../../meta/settingsStore';
import { helpShortcutAvailable } from '../squadSignals';

const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS: Record<ActionId, string> = {
  drink: UI_ICONS.potion(28),
  search: UI_ICONS.crate(28),
  reliquary: svg('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/><path data-keyhole d="M12 14v3"/>'),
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
  helpBtn: HTMLButtonElement | null;
  state: string;
  paused: boolean;
  fillRounded: number;
  keyhole: SVGPathElement | null;
  hintText: string | null;
  hold: number;
}

export interface ActionBarOptions {
  touch: boolean;
  /** The Give up button is held (pointer): the client counts the hold against the sim's `giveUpHoldTicks`. */
  onGiveUpHold: (held: boolean) => void;
  onHelp?: () => void;
  /** The stack's height in px, when a bar comes, goes or changes state: the interact prompt lifts above it. */
  onLayout?: (heightPx: number) => void;
}

export class ActionBarView {
  private readonly cards = new Map<ActionId, Card>();
  private layoutSig = '';
  private bindings: Partial<KeybindMap> = {};

  syncKeybinds(bindings: Partial<KeybindMap>): void {
    this.bindings = bindings;
    const card = this.cards.get('downed');
    if (card) this.updateKeys(card);
  }

  private updateKeys(card: Card): void {
    const giveKey = card.holdBtn?.querySelector<HTMLElement>('.rc-key');
    if (giveKey) giveKey.textContent = formatKeyCode(this.bindings.interact ?? 'KeyF');
    const helpKey = card.helpBtn?.querySelector<HTMLElement>('.rc-key');
    if (helpKey) helpKey.style.display = helpShortcutAvailable(this.bindings) ? '' : 'none';
  }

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

  render(bars: readonly ActionBarSpec[], giveUpProgress: number, canHelp = false): void {
    const keep = new Set<ActionId>();
    bars.forEach((b, idx) => {
      keep.add(b.id);
      const card = this.cards.get(b.id) ?? this.build(b);
      if (card.helpBtn && card.helpBtn.disabled === canHelp) card.helpBtn.disabled = !canHelp;
      this.update(card, b, giveUpProgress);
      if (this.mount.children[idx] !== card.el) this.mount.insertBefore(card.el, this.mount.children[idx] ?? null);
    });
    for (const [id, card] of this.cards) {
      if (keep.has(id)) continue;
      card.el.remove();
      this.cards.delete(id);
    }
    const sig = bars.map((b) => `${b.id}:${b.state}`).join('|');
    if (sig !== this.layoutSig) {
      this.layoutSig = sig;
      this.opts.onLayout?.(bars.length ? this.mount.offsetHeight : 0);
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
      helpBtn: null,
      state: '',
      paused: false,
      fillRounded: -1,
      keyhole: el.querySelector<SVGPathElement>('[data-keyhole]'),
      hintText: null,
      hold: -1,
    };
    if (b.giveUp) {
      if (this.opts.onHelp) {
        const help = document.createElement('button');
        help.type = 'button';
        help.id = 'squad-help-btn';
        help.className = 'rc-btn rc-btn--sm';
        help.innerHTML = '<span class="rc-key rc-key--sm">G</span><span>Help</span>';
        help.setAttribute('aria-label', 'Mark my position for the squad');
        help.addEventListener('click', this.opts.onHelp);
        card.helpBtn = help;
        card.hint.append(help);
      }
      card.holdBtn = this.buildGiveUp(card.hint);
      this.updateKeys(card);
    }
    this.cards.set(b.id, card);
    this.mount.append(el);
    return card;
  }

  /** Give up remains a hold independent of the one-press Help button. */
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
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') hold(false);
    });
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
    // Help and Give up share the downed row. Leave room for the remaining seconds.
    const compact = b.id === 'downed' && b.state === 'running' && (this.opts.touch || window.innerWidth <= 1280);
    const label = compact && b.paused ? 'Bleed paused' : b.label;
    const detail = compact ? '' : b.what;
    setText(c.lab, detail ? `${label} · ` : label);
    setText(c.what, detail);
    setText(c.time, b.time);
    const r = Math.round(b.fill * 500) / 500;
    if (r !== c.fillRounded) {
      c.fillRounded = r;
      c.fill.style.transform = `scaleX(${r})`;
      c.keyhole?.setAttribute('transform', `rotate(${r * 90} 12 15.5)`);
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
