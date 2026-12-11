// The centre-edge messages of the raid HUD: boss bar (top), banner, the channel / interact prompt, the spectator bar and the
// downed panel. Phase 5 (SPEC-0017) moves the channel prompt and the downed panel into the action bar (`#raid-actions`);
// until then they sit just above it. Nothing here goes in the middle of the screen.
import './hud.css';
import type { PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../../sim/types';
import { SEAM_STATE } from '../../sim/types';
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { el, setText } from './dom';

export interface FeedActions {
  onInteract: () => void;
  onGiveUp?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
}

/** The text of the interact / channel prompt, or null. A revive or seam channel in progress overrides the plain prompt. */
export function derivePrompt(
  base: string | null,
  rs: RaidStatusInfo | null | undefined,
  seams: SeamInfo[],
  players: PlayerRosterEntry[] | undefined,
): string | null {
  const channeling = seams.find((sm) => sm.state === SEAM_STATE.CHANNELING);
  const charging = seams.find((sm) => sm.state === SEAM_STATE.CHARGING);
  const open = seams.find((sm) => sm.state === SEAM_STATE.OPEN);
  if (rs && rs.heroRevivingSlot >= 0) {
    // Named from the roster: a squadmate or a stranger, whoever the channel is on.
    const name = players?.find((p) => p.playerSlot === rs.heroRevivingSlot)?.name ?? 'DOWNED PLAYER';
    return `REVIVING ${name.toUpperCase()}… ${Math.round(rs.heroRevivingProgress * 100)}% (HOLD F)`;
  }
  if (channeling) {
    return channeling.twoStage
      ? `PORTING OUT… ${Math.round(channeling.channelProgress * 100)}% (STAY INSIDE CIRCLE)`
      : `TEARING EXTRACTION RIFT… ${Math.round(channeling.channelProgress * 100)}%`;
  }
  if (open && !base) {
    const secLeft = Math.ceil(open.openTicksLeft / 60);
    return open.twoStage
      ? `PORTAL STABILIZED · TOUCH [F] FOR 5s TO EXTRACT (${secLeft}s)`
      : `EXTRACTION RIFT OPEN · STEP INSIDE (${secLeft}s)`;
  }
  if (charging && !base) {
    const secLeft = Math.max(1, Math.ceil((charging.chargeTicksLeft ?? 0) / 60));
    return `PORTAL CHARGING… ${secLeft}s TO STABILIZE`;
  }
  return base;
}

export function bossTitle(roomName: string): string {
  if (roomName.includes('Obsidian')) return 'BELLWARDEN · OBSIDIAN PINNACLE';
  if (roomName.includes('Rupture')) return 'BELLWARDEN · RUPTURE HEART';
  return 'BELLWARDEN · VAULT KEEPER';
}

export function showsBoss(bossAlive: boolean, roomName: string): boolean {
  return bossAlive && (roomName === 'Vault Sanctum' || roomName.includes('Boss Sanctum'));
}

export class HudFeed {
  readonly bossBar: HTMLElement;
  readonly bannerEl: HTMLElement;
  readonly promptEl: HTMLButtonElement;
  readonly downedPanel: HTMLElement;
  readonly spectatorPanel: HTMLElement;
  private readonly bossName: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossHp: HTMLElement;
  private readonly downedFill: HTMLElement;
  private readonly downedTimer: HTMLElement;
  private readonly giveUpFill: HTMLElement;
  private readonly spectatorName: HTMLElement;

  constructor(actions: FeedActions) {
    // Boss bar (top centre)
    this.bossBar = el('div', 'boss-bar rc-plate hidden');
    const head = el('div', 'boss-header');
    this.bossName = el('span', 'boss-name', 'BELLWARDEN · VAULT KEEPER');
    this.bossHp = el('span', 'boss-hp', '6000/6000');
    head.append(this.bossName, this.bossHp);
    const bar = el('div', 'rc-bar rc-bar--enemy hud-bar');
    const track = el('div', 'hud-bar__track boss-track');
    this.bossFill = el('div', 'bar-fill boss-fill');
    track.append(this.bossFill);
    bar.append(track);
    this.bossBar.append(head, bar);

    this.bannerEl = el('div', 'raid-banner rc-plate');
    this.promptEl = el('button', 'interact-prompt rc-plate hidden');
    this.promptEl.type = 'button';
    this.promptEl.addEventListener('click', () => actions.onInteract());

    // Downed / crawl / give-up panel (Epic 3). Phase 5 replaces it with the downed action bar.
    this.downedPanel = el('div', 'downed-panel rc-plate rc-plate--coral hidden');
    this.downedPanel.id = 'downed-panel';
    const dHead = el('div', 'downed-head');
    dHead.append(el('span', 'downed-title', 'DOWNED · CRAWL TO COVER OR RIFT'));
    this.downedTimer = el('span', 'downed-timer', '60s');
    dHead.append(this.downedTimer);
    const dBar = el('div', 'rc-bar rc-bar--sm hud-bar downed-bar');
    const dTrack = el('div', 'hud-bar__track downed-track');
    this.downedFill = el('div', 'bar-fill downed-fill');
    dTrack.append(this.downedFill);
    dBar.append(dTrack);
    const dFoot = el('div', 'downed-foot');
    const giveUpWrap = el('div', 'giveup-wrap');
    const giveUpTrack = el('div', 'giveup-track');
    this.giveUpFill = el('div', 'giveup-fill');
    giveUpTrack.append(this.giveUpFill);
    giveUpWrap.append(el('span', 'downed-hint', 'Hold [F] to Give Up'), giveUpTrack);
    const giveUp = el('button', 'rc-btn rc-btn--sm danger-btn', 'Give Up');
    giveUp.type = 'button';
    giveUp.id = 'give-up-btn';
    giveUp.addEventListener('click', () => actions.onGiveUp?.());
    dFoot.append(giveUpWrap, giveUp);
    this.downedPanel.append(dHead, dBar, dFoot);

    // Squad spectator bar on death (Epic 3)
    this.spectatorPanel = el('div', 'spectator-panel rc-plate hidden');
    this.spectatorPanel.id = 'spectator-panel';
    this.spectatorName = el('span', 'spectator-name', 'SPECTATING SQUADMATE');
    const mk = (text: string, cls: string, fn: () => void, id?: string) => {
      const b = el('button', `rc-btn rc-btn--sm ${cls}`, text);
      b.type = 'button';
      if (id) b.id = id;
      b.addEventListener('click', fn);
      return b;
    };
    this.spectatorPanel.append(
      this.spectatorName,
      mk('← Prev', '', () => actions.onSpectateCycle?.(-1)),
      mk('Next →', '', () => actions.onSpectateCycle?.(1)),
      mk('Leave Raid', 'danger-btn', () => actions.onLeaveSpectate?.(), 'spectate-leave-btn'),
    );
  }

  /** Every element the HUD appends to its root, in stacking order. */
  elements(): HTMLElement[] {
    return [this.bossBar, this.bannerEl, this.downedPanel, this.spectatorPanel];
  }

  renderBoss(show: boolean, roomName: string, hp: number, maxHp: number): void {
    this.bossBar.classList.toggle('hidden', !show);
    if (!show) return;
    setText(this.bossName, bossTitle(roomName));
    const pct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    this.bossFill.style.width = `${pct.toFixed(1)}%`;
    setText(this.bossHp, `${Math.ceil(hp)} / ${Math.ceil(maxHp)}`);
  }

  renderBanner(text: string | null): void {
    if (text) {
      setText(this.bannerEl, text);
      this.bannerEl.classList.add('show');
    } else {
      this.bannerEl.classList.remove('show');
    }
  }

  renderPrompt(prompt: string | null, hidden: boolean): void {
    this.promptEl.classList.toggle('hidden', !prompt || hidden);
    if (prompt) setText(this.promptEl, prompt);
    if (feelTrace.on) traceHud('interact_prompt', !prompt || hidden ? null : prompt, 'prompt');
  }

  renderDowned(isDowned: boolean, rs: RaidStatusInfo | null | undefined, giveUpProgress: number): void {
    this.downedPanel.classList.toggle('hidden', !isDowned);
    if (feelTrace.on) traceHud('downed_panel', isDowned ? 'shown' : null);
    if (!isDowned || !rs) return;
    this.downedFill.style.width = `${Math.round(rs.heroBleedRatio * 100)}%`;
    setText(
      this.downedTimer,
      rs.heroBeingRevivedProgress > 0 ? `REVIVING ${Math.round(rs.heroBeingRevivedProgress * 100)}%` : `${Math.ceil(rs.heroBleedSeconds)}s`,
    );
    this.giveUpFill.style.width = `${Math.round(Math.max(0, Math.min(1, giveUpProgress)) * 100)}%`;
  }

  renderSpectator(spectating: boolean, target: PlayerRosterEntry | null | undefined): void {
    this.spectatorPanel.classList.toggle('hidden', !spectating);
    if (target) setText(this.spectatorName, `SPECTATING · ${target.name} (${Math.ceil(target.hp)} HP)`);
    else if (spectating) setText(this.spectatorName, 'SPECTATING · WAITING FOR A LIVING SQUADMATE');
  }
}
