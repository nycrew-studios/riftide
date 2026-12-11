// SPEC-0002 heal-over-time HUD: the hero's HP bar (a smoothed fill, the regen's ghost segment and its countdown pill,
// AC-8) and the drink slot (its radial fill to the commit, its red flash when a drink is interrupted). RaidHud owns the
// elements; this owns how they show the regen.
import './regenHud.css';
import type { ActorSnapshot } from '../sim/types';
import { feelTrace, traceHud } from '../trace/feelTrace';
import {
  DRINK_INTERRUPT_FLASH_S,
  drinkProgress,
  regenCountdownText,
  regenGhost,
  smoothHpDisplay,
} from '../feedback/drinkFeedback';

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export class HeroHpBar {
  private readonly ghost: HTMLElement;
  private readonly pill: HTMLElement;
  private shownHp = Number.NaN;
  private heroId = -1;
  private lastFrameMs = 0;

  constructor(
    private readonly fill: HTMLElement,
    private readonly val: HTMLElement,
    row: HTMLElement,
  ) {
    this.ghost = document.createElement('div');
    this.ghost.className = 'hp-regen-ghost';
    fill.before(this.ghost);
    this.pill = document.createElement('span');
    this.pill.className = 'regen-pill hidden';
    this.pill.title = 'Healing over time';
    row.append(this.pill);
  }

  /** AC-8: the fill rises smoothly while a regen runs (any other rise, a respawn or a revive, snaps). */
  render(hero: ActorSnapshot): void {
    const now = performance.now();
    const dt = this.lastFrameMs > 0 ? Math.min(0.25, (now - this.lastFrameMs) / 1000) : 0;
    this.lastFrameMs = now;
    if (hero.id !== this.heroId || hero.ko) this.shownHp = Number.NaN; // a new hero, or a KO: start from the sim
    this.heroId = hero.id;
    const regenHp = hero.regenHp ?? 0;
    this.shownHp = smoothHpDisplay(this.shownHp, hero.hp, dt, regenHp > 0);
    const shown = regenGhost(this.shownHp, hero.maxHp, 0).fill;
    const ghost = Math.max(shown, regenGhost(hero.hp, hero.maxHp, regenHp).ghost);
    const hpW = `${(shown * 100).toFixed(1)}%`;
    if (this.fill.style.width !== hpW) this.fill.style.width = hpW;
    const ghostW = `${(ghost * 100).toFixed(1)}%`;
    if (this.ghost.style.width !== ghostW) this.ghost.style.width = ghostW;
    this.ghost.classList.toggle('active', regenHp > 0);
    setText(this.val, `${Math.ceil(hero.hp)}/${Math.ceil(hero.maxHp)}`);
    const countdown = regenCountdownText(hero.regenTicks ?? 0);
    this.pill.classList.toggle('hidden', countdown === '');
    setText(this.pill, countdown ? `✚ ${countdown}` : '');
    if (feelTrace.on) traceHud('regen_icon', countdown ? 'shown' : null);
  }
}

export class DrinkSlotView {
  private flashUntilMs = 0;

  /** Makes the "Interrupted (potion kept)" label for a consumable button. */
  static flashLabel(): HTMLElement {
    const flash = document.createElement('span');
    flash.className = 'cb-flash';
    flash.textContent = 'Interrupted (potion kept)';
    return flash;
  }

  /** The drink slot's radial fill to the commit, and its red flash when a drink is interrupted. */
  render(buttons: readonly HTMLElement[], slotIdx: number, hero: ActorSnapshot | null): void {
    const now = performance.now();
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      const p = i === slotIdx ? drinkProgress(hero) : null;
      btn.classList.toggle('drinking', p !== null);
      btn.style.setProperty('--drink', p === null ? '0' : p.toFixed(3));
      btn.classList.toggle('interrupted', i === slotIdx && now < this.flashUntilMs);
    }
    if (feelTrace.on && now >= this.flashUntilMs) traceHud('drink_slot', null);
  }

  /** The hero's drink ended before its commit; the potion was kept. */
  flashInterrupted(): void {
    this.flashUntilMs = performance.now() + DRINK_INTERRUPT_FLASH_S * 1000;
    if (feelTrace.on) traceHud('drink_slot', 'interrupted');
  }
}
