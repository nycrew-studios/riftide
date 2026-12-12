// Top-right raid clock + haul plate (with kills and the rivals counter) and the small button row (control scheme, torch,
// camera, gear, menu). Ids the gates click are kept: `#ctrl-scheme-btn`, `#fog-toggle-btn`, `#cam-tuner-btn`, `#bag-toggle-btn`, `#hud-menu-btn`.
import { el, setText } from './dom';

/** `m:ss` for a countdown in seconds. */
export function formatClock(remainingSec: number): string {
  const s = Math.max(0, remainingSec);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

/** The raid clock turns amber at 60 s and coral at 25 s. */
export function clockTone(remainingSec: number): 'warn' | 'crit' | null {
  if (remainingSec <= 25) return 'crit';
  if (remainingSec <= 60) return 'warn';
  return null;
}

export interface StatsActions {
  onToggleFog: () => void;
  onToggleControlScheme?: () => void;
  onToggleCameraTuner?: () => void;
  onToggleBag: () => void;
  onTogglePause: () => void;
}

export interface StatsRender {
  kills: number;
  haulValue: number;
  remainingSec: number;
  rivals: { alive: number; total: number } | null;
  isMoba: boolean;
  torchFog: boolean;
  fogLabel: string;
  cameraTunerOpen: boolean;
  /** SPEC-0014 §8: the mode line kept after hand-over, e.g. `Trio` over `The Sunken Vault`. */
  mode?: { label: string; value: string };
}

export class HudStats {
  readonly element: HTMLElement;
  private readonly modeBox: HTMLElement;
  private readonly modeLabel: HTMLElement;
  private readonly modeVal: HTMLElement;
  private readonly killsVal: HTMLElement;
  private readonly raidersBox: HTMLElement;
  private readonly raidersVal: HTMLElement;
  private readonly haulVal: HTMLElement;
  private readonly timerVal: HTMLElement;
  private readonly fogBtn: HTMLButtonElement;
  private readonly ctrlBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;

  constructor(actions: StatsActions) {
    this.element = el('div', 'hud-tr');
    const clock = el('div', 'rc-plate hud-clock');
    const stat = (cls: string, label: string, initial: string) => {
      const box = el('div', `hud-stat ${cls}`);
      box.append(el('span', 'hud-stat__label', label));
      const num = el('span', 'hud-stat__num', initial);
      box.append(num);
      clock.append(box);
      return { box, num };
    };
    const mode = stat('hud-stat--mode hidden', 'Raid', '');
    this.modeBox = mode.box;
    this.modeLabel = mode.box.firstElementChild as HTMLElement;
    this.modeVal = mode.num;
    this.killsVal = stat('hud-stat--kills', 'Slain', '0').num;
    const rivals = stat('hud-stat--rivals hidden', 'Rivals', '0');
    this.raidersBox = rivals.box;
    this.raidersVal = rivals.num;
    this.haulVal = stat('hud-stat--haul', 'Haul', '0g').num;
    this.timerVal = stat('hud-stat--time', 'Time', '0:00').num;

    const btn = (id: string, text: string, onClick: () => void, title?: string) => {
      const b = el('button', 'rc-btn rc-btn--sm hud-trbtn', text);
      b.type = 'button';
      b.id = id;
      if (title) b.title = title;
      b.addEventListener('click', () => {
        b.blur(); // a focused button would swallow the next Space (dodge)
        onClick();
      });
      return b;
    };
    this.ctrlBtn = btn('ctrl-scheme-btn', 'MOBA', () => actions.onToggleControlScheme?.(), 'Switch Control Scheme: MOBA Point-and-Click (RMB + QWER) vs Classic WASD');
    this.fogBtn = btn('fog-toggle-btn', 'Torch', actions.onToggleFog);
    this.camBtn = btn('cam-tuner-btn', 'Cam', () => actions.onToggleCameraTuner?.(), 'Camera Tuner (C)');
    const bagBtn = btn('bag-toggle-btn', 'Gear', actions.onToggleBag);
    const menuBtn = btn('hud-menu-btn', 'Menu', actions.onTogglePause);
    const row = el('div', 'tr-btns');
    row.append(this.ctrlBtn, this.fogBtn, this.camBtn, bagBtn, menuBtn);
    this.element.append(clock, row);
  }

  render(s: StatsRender): void {
    this.modeBox.classList.toggle('hidden', !s.mode);
    if (s.mode) {
      setText(this.modeLabel, s.mode.label);
      setText(this.modeVal, s.mode.value);
    }
    setText(this.killsVal, String(s.kills));
    setText(this.haulVal, `${s.haulValue}g`);
    setText(this.timerVal, formatClock(s.remainingSec));
    const tone = clockTone(s.remainingSec);
    this.timerVal.classList.toggle('timer-warn', tone === 'warn');
    this.timerVal.classList.toggle('timer-crit', tone === 'crit');
    this.raidersBox.classList.toggle('hidden', !s.rivals);
    if (s.rivals) setText(this.raidersVal, `${s.rivals.alive}/${s.rivals.total}`);
    this.ctrlBtn.classList.toggle('is-on', s.isMoba);
    setText(this.ctrlBtn, s.isMoba ? 'MOBA' : 'WASD');
    this.fogBtn.classList.toggle('is-on', s.torchFog);
    setText(this.fogBtn, s.fogLabel);
    this.camBtn.classList.toggle('is-on', s.cameraTunerOpen);
  }
}
