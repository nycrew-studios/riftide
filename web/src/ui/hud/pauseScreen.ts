// The pause menu (Esc or the HUD Menu button): resume, restart, return to the Sanctuary, control scheme, audio, feedback, and
// the key list for the active scheme. Riftcut kit markup; the button ids are unchanged (the gates use them).
import { UI_ART } from '../art';
import { mountFeedbackModal, type FeedbackModalController, type FeedbackModalOptions } from '../feedbackModal';
import type { HudActions } from '../hud';
import { el, setText } from './dom';
import { getMapTitle, type MapId } from '../../world/mapSwitcher';
import './pause.css';

type FeedbackContext = NonNullable<FeedbackModalOptions['getContext']>;

/** The key list shown on the pause screen for a control scheme. Belt keys are 1–4 (SPEC-0013). */
export function pauseKeyRows(isMoba: boolean): string[][] {
  return isMoba
    ? [
        ['RMB', 'Move / Attack Enemy'],
        ['LMB', 'Attack (on cursor)'],
        ['A', 'Attack-Move on Cursor'],
        ['Q W E R', 'Aim & Cast Skills'],
        ['1–4', 'Consumables'],
        ['S', 'Stop / Clear Target'],
        ['F', 'Open Chest / Loot'],
        ['SPACE', 'Dash'],
        ['TAB', 'Gear & Pack'],
      ]
    : [
        ['WASD', 'Move Hero'],
        ['LMB / RMB', 'Attack Enemy / Heavy'],
        ['Q E R', 'Combat Skills'],
        ['1–4', 'Consumables'],
        ['SHIFT', 'Dodge Roll'],
        ['F', 'Open Chest / Loot'],
        ['C', 'Camera'],
        ['TAB', 'Gear & Pack'],
      ];
}

export class PauseScreen {
  readonly element: HTMLElement;
  readonly feedbackModal: FeedbackModalController;
  private readonly muteBtn: HTMLButtonElement;
  private readonly ctrlBtn: HTMLButtonElement;
  private readonly keyGrid: HTMLElement;
  private lastScheme = '';
  private readonly whereEl: HTMLElement;
  private readonly getContext: FeedbackContext;
  private shown = false;
  private muteKeyLabel = 'N';

  constructor(root: HTMLElement, actions: HudActions, getContext: FeedbackContext) {
    // The pause menu (Esc or the HUD Menu button), drawn with the Riftcut kit: one solid panel, kit buttons and keycaps.
    this.element = el('div', 'screen');
    this.element.id = 'pause-screen';
    const card = el('section', 'rc-panel rc-panel--solid pause-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'pause-title');
    const emblem = el('img', 'pause-emblem');
    emblem.src = UI_ART.emblem;
    emblem.alt = '';
    emblem.draggable = false;
    this.whereEl = el('div', 'rc-eyebrow pause-where', 'Raid paused');
    const title = el('h1', 'rc-title pause-title', 'Menu');
    title.id = 'pause-title';
    const head = el('header', 'pause-head');
    head.append(emblem, el('div', 'pause-head__text'));
    (head.lastElementChild as HTMLElement).append(this.whereEl, title);
    this.getContext = getContext;

    const button = (cls: string, id: string | null, text: string, onClick: () => void): HTMLButtonElement => {
      const b = el('button', `rc-btn ${cls}`, text);
      b.type = 'button';
      if (id) b.id = id;
      b.addEventListener('click', onClick);
      return b;
    };
    const resumeBtn = button('rc-btn--primary rc-btn--lg rc-btn--block pause-resume', 'pause-resume-btn', '', () => actions.onTogglePause());
    resumeBtn.append(el('span', 'rc-key', 'Esc'), document.createTextNode('Resume raid'));
    const row = el('div', 'pause-row');
    row.append(
      button('rc-btn--block', 'pause-restart-btn', 'Restart raid', () => actions.onRestartRaid()),
      button('rc-btn--block', 'pause-mainmenu-btn', 'Return to Sanctuary', () => actions.onReturnToMenu()),
    );
    const toggles = el('div', 'pause-row');
    this.ctrlBtn = button('rc-btn--sm rc-btn--block pause-toggle', 'pause-ctrl-btn', 'Controls: MOBA', () => actions.onToggleControlScheme?.());
    this.muteBtn = button('rc-btn--sm rc-btn--block pause-toggle', null, 'Audio: on', () => actions.onToggleMute());
    toggles.append(this.ctrlBtn, this.muteBtn);

    this.feedbackModal = mountFeedbackModal(root, { getContext });
    const feedbackBtn = button('rc-btn--sm rc-btn--paper pause-feedback', 'pause-feedback-btn', 'Report a bug / feedback', () => this.feedbackModal.open());

    const actionsEl = el('div', 'pause-actions');
    actionsEl.append(resumeBtn, row, toggles);
    this.keyGrid = el('ul', 'pause-keys');
    this.keyGrid.setAttribute('aria-label', 'Controls');
    const foot = el('div', 'pause-foot');
    foot.append(feedbackBtn);
    card.append(head, actionsEl, this.keyGrid, foot);
    this.element.append(card);
  }

  /** The pause menu's mute label follows the player's bind. */
  setMuteKey(label: string): void {
    this.muteKeyLabel = label;
  }

  render(show: boolean, muted: boolean, isMoba: boolean): void {
    this.element.classList.toggle('show', show);
    if (show && !this.shown) {
      const mapId = this.getContext().mapId;
      setText(this.whereEl, mapId ? `Raid paused · ${getMapTitle(mapId as MapId)}` : 'Raid paused');
    }
    this.shown = show;
    setText(this.muteBtn, muted ? `Audio: muted (${this.muteKeyLabel})` : `Audio: on (${this.muteKeyLabel})`);
    this.muteBtn.classList.toggle('active', !muted);
    setText(this.ctrlBtn, isMoba ? 'Controls: MOBA' : 'Controls: WASD');
    this.ctrlBtn.classList.toggle('active', isMoba);
    const scheme = isMoba ? 'moba' : 'wasd';
    if (this.lastScheme === scheme) return;
    this.lastScheme = scheme;
    this.keyGrid.replaceChildren(
      ...pauseKeyRows(isMoba).map(([k, desc]) => {
        const li = el('li', 'pause-keys__row');
        li.append(el('span', 'rc-key rc-key--sm', k), el('span', 'pause-keys__desc', desc));
        return li;
      }),
    );
  }
}
