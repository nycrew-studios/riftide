// The First Raid Brief as DOM: key chips for both layouts, and the top-left card under the squad frames (SPEC-0014 §3).
// The card is raid chrome (`.rc-raid` paper at alpha .86), `--hud-mate-w` wide, folded to its title bar on touch.
import { el } from '../hud/dom';
import type { ControlScheme } from '../../meta/types';
import { BRIEF_COLUMNS, type BriefColumn } from './briefData';
import type { BriefState } from './deployModel';

/** Keycaps for a column, or the teal "Listen" tag for Extraction. Always `.hud-keys`. */
export function briefKeys(col: BriefColumn, small: boolean): HTMLElement {
  const wrap = el('span', 'hud-keys');
  if (col.listen) {
    wrap.append(el('span', 'rc-tag rc-tag--teal', 'Listen'));
    return wrap;
  }
  for (const k of col.keys) wrap.append(el('span', `rc-key${small ? ' rc-key--sm' : ''}`, k));
  return wrap;
}

/** The "Your kit" keycaps follow the control scheme (the kit bar's caps, SPEC-0013 AC-2), in the veil and the corner card. */
export function setBriefKitKeys(roots: readonly HTMLElement[], keys: readonly string[], scheme?: ControlScheme | 'touch'): void {
  const tips = {
    moba: 'Right-click to move or attack. Aim your skills at the cursor and dodge to evade.',
    wasd: 'Move with WASD. Click a foe to attack. Right-click for your heavy skill.',
    touch: 'Move with the left stick. Aim with the right stick. Tap a skill or dash to evade.',
  };
  for (const root of roots) {
    for (const wrap of root.querySelectorAll<HTMLElement>('[data-brief="kit"] .hud-keys')) {
      const small = wrap.querySelector('.rc-key--sm') !== null;
      wrap.replaceChildren(...keys.map((k) => el('span', `rc-key${small ? ' rc-key--sm' : ''}`, k)));
      const detail = wrap.parentElement?.lastElementChild;
      if (detail && scheme) detail.textContent = tips[scheme];
    }
  }
}

const CHEVRON = '<svg class="hud-brief__chev" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 7l5 5 5-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="square"/></svg>';

export interface BriefCardActions {
  onToggle: () => void;
  onDismiss: () => void;
}

export class BriefCard {
  readonly element: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private state: BriefState = 'hidden';

  constructor(actions: BriefCardActions) {
    this.element = el('section', 'rc-ledger hud-brief');
    this.element.id = 'raid-brief';
    this.element.setAttribute('aria-label', 'First raid brief');
    this.element.hidden = true;

    this.toggleBtn = el('button', 'hud-brief__toggle');
    this.toggleBtn.type = 'button';
    this.toggleBtn.id = 'raid-brief-toggle';
    this.toggleBtn.setAttribute('aria-controls', 'raid-brief-list');
    this.toggleBtn.innerHTML = `<span class="hud-brief__heading"><span class="rc-ledger__kicker">Field orders</span><span class="hud-brief__title">First raid brief</span></span>${CHEVRON}`;
    this.toggleBtn.addEventListener('click', () => {
      this.toggleBtn.blur(); // a focused button would swallow the next Space (dodge)
      actions.onToggle();
    });

    const list = el('ul', 'hud-brief__list');
    list.id = 'raid-brief-list';
    for (const col of BRIEF_COLUMNS) {
      const row = el('li', 'hud-brief__row');
      row.dataset.brief = col.id;
      row.append(briefKeys(col, true), el('b', undefined, col.title), el('span', undefined, col.text));
      list.append(row);
    }
    const dismiss = el('button', 'hud-brief__dismiss', "Don't show the brief");
    dismiss.type = 'button';
    dismiss.id = 'raid-brief-dismiss';
    dismiss.addEventListener('click', () => {
      dismiss.blur();
      actions.onDismiss();
    });
    list.append(el('li', 'hud-brief__foot'));
    (list.lastElementChild as HTMLElement).append(dismiss);
    this.element.append(this.toggleBtn, list);
  }

  render(state: BriefState, landing: boolean): void {
    if (state === this.state && !landing) return;
    this.state = state;
    this.element.hidden = state === 'hidden';
    if (state !== 'hidden') {
      this.element.dataset.state = state;
      this.toggleBtn.setAttribute('aria-expanded', String(state === 'open'));
    }
    if (landing && state !== 'hidden') {
      this.element.classList.remove('is-landing');
      void this.element.offsetWidth; // restart the landing animation
      this.element.classList.add('is-landing');
    }
  }
}
