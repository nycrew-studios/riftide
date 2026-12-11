// The pause menu (Esc or the HUD Menu button): resume, restart, return to the Sanctuary, control scheme, audio, feedback, and
// the key list for the active scheme. Moved out of `hud.ts`; the markup and ids are unchanged.
import { UI_ART } from '../art';
import { mountFeedbackModal, type FeedbackModalController, type FeedbackModalOptions } from '../feedbackModal';
import type { HudActions } from '../hud';
import { el, setText } from './dom';

type FeedbackContext = NonNullable<FeedbackModalOptions['getContext']>;

/** The key list shown on the pause screen for a control scheme. Belt keys are 1–4 (SPEC-0013). */
export function pauseKeyRows(isMoba: boolean): string[][] {
  return isMoba
    ? [
        ['RMB', 'Move / Target'],
        ['LMB', 'Attack (on cursor)'],
        ['A', 'Attack-Move on Cursor'],
        ['Q W E R', 'Combat Skills'],
        ['1–4', 'Consumables'],
        ['S', 'Stop Movement'],
        ['F', 'Open Chest / Loot'],
        ['SPACE', 'Dash'],
        ['TAB', 'Gear & Pack'],
      ]
    : [
        ['WASD', 'Move Hero'],
        ['LMB / RMB', 'Light / Heavy'],
        ['Q E R', 'Combat Skills'],
        ['1–4', 'Consumables'],
        ['SHIFT', 'Dodge Roll'],
        ['F', 'Open Chest / Loot'],
        ['V / C', 'Fog / Camera'],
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
  private muteKeyLabel = 'N';

  constructor(root: HTMLElement, actions: HudActions, getContext: FeedbackContext) {
    // 2. Pause / Reset Menu Screen (Esc or Menu button)
    this.element = el('div', 'screen');
    this.element.id = 'pause-screen';
    const pauseCard = el('div', 'modal-card pause-card');
    const pauseEmblem = el('img', 'pause-emblem');
    pauseEmblem.src = UI_ART.emblem;
    pauseEmblem.alt = '';
    pauseEmblem.draggable = false;
    pauseCard.append(
      pauseEmblem,
      el('div', 'eyebrow', 'THE SUNKEN VAULT · PAUSED'),
      el('h1', 'brand-title', 'MENU'),
      el('p', 'subtitle', 'Resume your delve, restart fresh with the same class, or return to the main menu to switch classes.'),
    );
    const pauseBtns = el('div', 'pause-actions');
    const resumeBtn = el('button', 'action-btn', 'Resume Raid (Esc)');
    resumeBtn.type = 'button';
    resumeBtn.id = 'pause-resume-btn';
    resumeBtn.addEventListener('click', () => actions.onTogglePause());

    const secondaryRow = el('div', 'pause-secondary-row');
    const restartBtn = el('button', 'action-btn secondary', 'Restart Raid');
    restartBtn.type = 'button';
    restartBtn.id = 'pause-restart-btn';
    restartBtn.addEventListener('click', () => actions.onRestartRaid());

    const menuBtn = el('button', 'action-btn secondary', 'Return to Sanctuary');
    menuBtn.type = 'button';
    menuBtn.id = 'pause-mainmenu-btn';
    menuBtn.addEventListener('click', () => actions.onReturnToMenu());
    secondaryRow.append(restartBtn, menuBtn);

    const togglesRow = el('div', 'pause-toggles-row');
    this.ctrlBtn = el('button', 'pill-btn pause-mute-btn active', 'Controls: MOBA');
    this.ctrlBtn.type = 'button';
    this.ctrlBtn.id = 'pause-ctrl-btn';
    this.ctrlBtn.addEventListener('click', () => actions.onToggleControlScheme?.());

    this.muteBtn = el('button', 'pill-btn pause-mute-btn', 'Audio: ON (N)');
    this.muteBtn.type = 'button';
    this.muteBtn.addEventListener('click', () => actions.onToggleMute());
    togglesRow.append(this.ctrlBtn, this.muteBtn);

    this.feedbackModal = mountFeedbackModal(root, { getContext });
    const feedbackBtn = el('button', 'pill-btn pause-feedback-btn', 'Report Bug / Feedback');
    feedbackBtn.type = 'button';
    feedbackBtn.id = 'pause-feedback-btn';
    feedbackBtn.addEventListener('click', () => this.feedbackModal.open());

    this.keyGrid = el('div', 'pause-key-grid');

    pauseBtns.append(resumeBtn, secondaryRow, togglesRow, feedbackBtn);
    pauseCard.append(pauseBtns, this.keyGrid);
    this.element.append(pauseCard);
  }

  /** The pause menu's mute label follows the player's bind. */
  setMuteKey(label: string): void {
    this.muteKeyLabel = label;
  }

  render(show: boolean, muted: boolean, isMoba: boolean): void {
    this.element.classList.toggle('show', show);
    this.muteBtn.textContent = muted ? `Audio: MUTED (${this.muteKeyLabel})` : `Audio: ON (${this.muteKeyLabel})`;
    this.muteBtn.classList.toggle('active', !muted);
    setText(this.ctrlBtn, isMoba ? 'Controls: MOBA' : 'Controls: WASD');
    this.ctrlBtn.classList.toggle('active', isMoba);
    const scheme = isMoba ? 'moba' : 'wasd';
    if (this.lastScheme === scheme) return;
    this.lastScheme = scheme;
    this.keyGrid.innerHTML = pauseKeyRows(isMoba)
      .map(([k, desc]) => `<div class="pause-key-item"><span class="pause-kbd">${k}</span><span>${desc}</span></div>`)
      .join('');
  }
}
