import { readOnboardingDismissed, writeOnboardingDismissed } from '../meta/settingsStore';

export const ONBOARDING_AUTO_HIDE_SEC = 60;

export interface OnboardingTip {
  key: string;
  label: string;
  detail: string;
}

export const ONBOARDING_TIPS: readonly OnboardingTip[] = [
  { key: 'LMB · RMB · Q E R', label: 'MOBA Kit', detail: 'Shift Dodge · Fixed skills' },
  { key: 'LV-1 BELT', label: 'Flares & Smoke', detail: 'Vision Flares + Smoke Vials' },
  { key: '[F]', label: 'Loot · Rift · Revive', detail: 'Hold to open Tear or revive' },
  { key: '[Tab]', label: 'Pack & Safe Pocket', detail: 'No Gear inside · Death -1 life' },
];

export interface OnboardingRenderState {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  elapsedSec: number;
  paused: boolean;
  drawerOpen: boolean;
  persistedDismissed?: boolean;
}

export function shouldShowOnboardingStrip(opts: {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  elapsedSec: number;
  dismissed: boolean;
  paused: boolean;
  drawerOpen: boolean;
}): boolean {
  if (opts.phase !== 'playing') return false;
  if (opts.dismissed || opts.paused || opts.drawerOpen) return false;
  return opts.elapsedSec >= 0 && opts.elapsedSec < ONBOARDING_AUTO_HIDE_SEC;
}

export class OnboardingStrip {
  public readonly element: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly dismissBtn: HTMLButtonElement;
  private dismissed: boolean;
  private readonly onDismiss?: () => void;

  constructor(parent: HTMLElement, opts?: { initialDismissed?: boolean; onDismiss?: () => void }) {
    this.dismissed = opts?.initialDismissed ?? readOnboardingDismissed();
    this.onDismiss = opts?.onDismiss;

    this.element = document.createElement('aside');
    this.element.id = 'onboarding-strip';
    this.element.className = 'onboarding-strip hidden';
    this.element.setAttribute('aria-label', 'First-raid onboarding tips');

    const head = document.createElement('div');
    head.className = 'onb-head';
    head.innerHTML = `<span class="onb-title">FIRST RAID BRIEF</span>`;
    this.timerEl = document.createElement('span');
    this.timerEl.id = 'onboarding-timer';
    this.timerEl.className = 'onb-timer';
    this.timerEl.textContent = `${ONBOARDING_AUTO_HIDE_SEC}s`;

    this.dismissBtn = document.createElement('button');
    this.dismissBtn.id = 'onboarding-dismiss-btn';
    this.dismissBtn.type = 'button';
    this.dismissBtn.className = 'onb-dismiss-btn';
    this.dismissBtn.textContent = 'Dismiss ×';
    this.dismissBtn.addEventListener('click', () => this.dismiss());
    head.append(this.timerEl, this.dismissBtn);

    const grid = document.createElement('div');
    grid.className = 'onb-tips';
    for (const tip of ONBOARDING_TIPS) {
      const card = document.createElement('div');
      card.className = 'onb-tip';
      card.innerHTML = `<span class="onb-key">${tip.key}</span><strong class="onb-lbl">${tip.label}</strong><span class="onb-det">${tip.detail}</span>`;
      grid.append(card);
    }

    this.element.append(head, grid);
    parent.append(this.element);
  }

  public isDismissed(): boolean {
    return this.dismissed;
  }

  public dismiss(): void {
    if (this.dismissed) return;
    this.dismissed = true;
    writeOnboardingDismissed(true);
    this.element.classList.add('hidden');
    this.onDismiss?.();
  }

  public update(state: OnboardingRenderState): void {
    if (state.persistedDismissed && !this.dismissed) {
      this.dismissed = true;
    }
    const visible = shouldShowOnboardingStrip({
      phase: state.phase,
      elapsedSec: state.elapsedSec,
      dismissed: this.dismissed,
      paused: state.paused,
      drawerOpen: state.drawerOpen,
    });
    this.element.classList.toggle('hidden', !visible);
    if (visible) {
      const rem = Math.max(0, Math.ceil(ONBOARDING_AUTO_HIDE_SEC - state.elapsedSec));
      const next = `${rem}s`;
      if (this.timerEl.textContent !== next) {
        this.timerEl.textContent = next;
      }
    }
  }
}
