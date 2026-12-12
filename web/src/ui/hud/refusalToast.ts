// SPEC-0017 §3.2 pinned refusal toasts. A refused input does three things: the control gets `.is-refused` (coral outline and a
// 2×4 px shake), the "nope" cue plays, and a `.rc-toast--refusal` with the reason is pinned above the control. One toast per
// control (a repeat replaces it); it lifts above the action bar when one shows; it lasts `REFUSAL_MS`, then fades over
// `REFUSAL_FADE_MS`. No centre banner. Phase 6 (loot panels) pins slot refusals through `pin()`. A `notice` is the same
// pinned toast for news that is not a refusal (SPEC-0003: "Healing stone used"): no shake and no cue.
import { feelTrace, traceEmit } from '../../trace/feelTrace';
import { flashRefusedClass } from './kitBar';

/** How long a toast shows before it fades. Bounds 800-3000. */
export const REFUSAL_MS = 1800;
export const REFUSAL_FADE_MS = 200;
const GAP_PX = 14;
const EDGE_PX = 8;

const icon = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const HAND = icon('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>');
const TICK = icon('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>');

export interface PinOptions {
  /** The element that shakes. Defaults to the control. A kit plate shakes its button but the toast sits above its cell. */
  flash?: HTMLElement | null;
  /** Place the toast beside the control (to its left) instead of above it: the touch thumb arc. */
  side?: boolean;
  /** Not a refusal: a success-toned toast, with no shake and no cue. */
  notice?: boolean;
}

interface Pinned {
  el: HTMLElement;
  reason: string;
  control: HTMLElement;
  side: boolean;
  fade: number;
  remove: number;
  cell: HTMLElement | null;
  /** How to find the control again after its row is rebuilt (`[data-loc="…"]` or `#id`); null: no stable key. */
  key: string | null;
}

/** A stable selector for a control: a loot or satchel slot by `data-loc`, else its id. */
function anchorKey(control: HTMLElement): string | null {
  if (control.dataset.loc) return `[data-loc="${control.dataset.loc}"]`;
  return control.id ? `#${control.id}` : null;
}

export class RefusalToasts {
  readonly layer: HTMLElement;
  private readonly pinned = new Map<HTMLElement, Pinned>();

  /**
   * @param root the raid HUD layer the toast layer joins
   * @param actionsMount `#raid-actions`: the toast lifts above it while it has a bar
   * @param onRefuse the "nope" cue, once per pinned toast
   */
  constructor(
    private readonly root: HTMLElement,
    private readonly actionsMount: HTMLElement,
    private readonly onRefuse: () => void = () => {},
  ) {
    this.layer = document.createElement('div');
    this.layer.className = 'hud-toasts';
    root.append(this.layer);
  }

  /** The toast currently pinned to `control`, or null. */
  toastFor(control: HTMLElement): HTMLElement | null {
    return this.pinned.get(control)?.el ?? null;
  }

  /**
   * Pin `reason` above `control` and shake it. A second refusal with the same text on the same control only keeps the toast
   * up longer: no second cue and no new shake (a held input refused every tick stays one toast). New text replaces it.
   */
  pin(control: HTMLElement, reason: string, opts: PinOptions = {}): HTMLElement {
    const had = this.pinned.get(control);
    if (had && had.reason === reason && !had.el.classList.contains('is-leaving')) {
      window.clearTimeout(had.fade);
      window.clearTimeout(had.remove);
      had.fade = window.setTimeout(() => had.el.classList.add('is-leaving'), REFUSAL_MS);
      had.remove = window.setTimeout(() => this.drop(had.control), REFUSAL_MS + REFUSAL_FADE_MS);
      return had.el;
    }
    this.drop(control);
    if (!opts.notice) {
      flashRefusedClass(opts.flash ?? control);
      this.onRefuse();
    }
    if (feelTrace.on) traceEmit('hud', opts.notice ? 'notice_toast' : 'refusal_toast', undefined, { value: reason });

    const el = document.createElement('span');
    el.className = `hud-refusal${opts.side ? ' is-side' : ''}`;
    el.setAttribute('role', 'status');
    const tone = opts.notice ? 'success' : 'refusal';
    el.innerHTML = `<span class="rc-toast rc-toast--${tone} is-in"><span class="rc-toast__icon">${opts.notice ? TICK : HAND}</span><span class="rc-toast__title"></span></span>`;
    (el.querySelector('.rc-toast__title') as HTMLElement).textContent = reason;
    this.layer.append(el);
    this.place(el, control, Boolean(opts.side));

    const cell = control.closest<HTMLElement>('.hud-cell');
    cell?.classList.add('has-refusal'); // hides the control's own tooltip while the toast shows
    const p: Pinned = { el, reason, control, side: Boolean(opts.side), fade: 0, remove: 0, cell, key: anchorKey(control) };
    p.fade = window.setTimeout(() => el.classList.add('is-leaving'), REFUSAL_MS);
    p.remove = window.setTimeout(() => this.drop(p.control), REFUSAL_MS + REFUSAL_FADE_MS); // p.control: relayout may re-anchor it
    this.pinned.set(control, p);
    return el;
  }

  private drop(control: HTMLElement): void {
    const p = this.pinned.get(control);
    if (!p) return;
    window.clearTimeout(p.fade);
    window.clearTimeout(p.remove);
    p.el.remove();
    p.cell?.classList.remove('has-refusal');
    this.pinned.delete(control);
  }

  /**
   * The action bar appeared, left or changed height, or the loot rows were rebuilt: every pinned toast takes its place
   * again (the lift rule). A control that left the page is found again by its key; with none, the toast goes (never 0,0).
   */
  relayout(): void {
    for (const [control, p] of [...this.pinned]) {
      if (!control.isConnected) {
        const again = p.key ? (this.root.querySelector<HTMLElement>(p.key) ?? document.querySelector<HTMLElement>(p.key)) : null;
        if (!again || this.pinned.has(again)) {
          this.drop(control);
          continue;
        }
        this.pinned.delete(control);
        p.cell?.classList.remove('has-refusal');
        p.control = again;
        p.cell = again.closest<HTMLElement>('.hud-cell');
        p.cell?.classList.add('has-refusal');
        this.pinned.set(again, p);
      }
      this.place(p.el, p.control, p.side);
    }
  }

  /** Removes every toast (a new raid, a screen change). */
  clear(): void {
    for (const control of [...this.pinned.keys()]) this.drop(control);
  }

  /** Above the control, centred on it and kept on screen; above the action bar too when the bar shows over the same x. */
  private place(el: HTMLElement, control: HTMLElement, side: boolean): void {
    const r = control.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    if (side) {
      el.style.left = `${Math.max(EDGE_PX + w / 2, r.left - GAP_PX - w / 2)}px`;
      el.style.top = `${r.top + r.height / 2}px`;
      return;
    }
    const cx = Math.min(vw - EDGE_PX - w / 2, Math.max(EDGE_PX + w / 2, r.left + r.width / 2));
    let bottom = r.top - GAP_PX;
    if (this.actionsMount.childElementCount > 0) {
      const a = this.actionsMount.getBoundingClientRect();
      if (a.width > 0 && cx - w / 2 < a.right && cx + w / 2 > a.left) bottom = Math.min(bottom, a.top - GAP_PX);
    }
    el.style.left = `${cx}px`;
    el.style.top = `${Math.max(EDGE_PX, bottom - h)}px`;
  }
}
