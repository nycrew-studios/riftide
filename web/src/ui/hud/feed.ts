// The centre-edge messages of the raid HUD: boss bar (top), banner, the interact prompt (the verb only) and the spectator bar.
// Channel progress and the downed bar live in the action bar (`actionBar.ts`, SPEC-0017). Nothing here goes in the middle.
import type { ActorSnapshot, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../../sim/types';
import { SEAM_STATE } from '../../sim/types';
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { executingPrompt } from '../../feedback/executeTarget';
import { el, setText } from './dom';

export interface FeedActions {
  onInteract: () => void;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
}

/** The interact prompt's seam reach, metres. */
export const SEAM_PROMPT_RANGE_M = 2.65;

/** The seam the interact prompt is about: the nearest within `SEAM_PROMPT_RANGE_M` of the hero, or null. */
export function promptSeam(hero: Pick<ActorSnapshot, 'x' | 'z'> | null, seams: readonly SeamInfo[]): SeamInfo | null {
  if (!hero) return null;
  let best: SeamInfo | null = null;
  let bestDist = SEAM_PROMPT_RANGE_M;
  for (const sm of seams) {
    const d = Math.hypot(hero.x - sm.x, hero.z - sm.z);
    if (d <= bestDist) {
      bestDist = d;
      best = sm;
    }
  }
  return best;
}

/**
 * The name of the player the hero is reviving, or null. Only a player who is still down and alive counts: a target that
 * died, recovered or left the roster ends the revive instruction at once (#65).
 */
export function reviveTargetName(
  rs: Pick<RaidStatusInfo, 'heroRevivingSlot'> | null | undefined,
  players: PlayerRosterEntry[] | undefined,
): string | null {
  if (!rs || rs.heroRevivingSlot < 0) return null;
  const target = players?.find((p) => p.playerSlot === rs.heroRevivingSlot);
  if (!target || !target.alive || !target.downed) return null;
  return target.name;
}

/**
 * The text of the interact prompt, or null. The prompt keeps only the verb (SPEC-0017 §3.1): no percentage and no seconds.
 * Progress and time of a revive, a tear charge or a channel live in the action bar, so those return the plain verb or nothing.
 * `canAct` is false while the hero is downed, eliminated or spectating: then no action is named at all (#65).
 */
export function derivePrompt(
  base: string | null,
  rs: RaidStatusInfo | null | undefined,
  seams: SeamInfo[],
  players: PlayerRosterEntry[] | undefined,
  heroId = -1,
  canAct = true,
  strangerKey = 'V',
): string | null {
  if (!canAct) return null;
  // Only the hero's own channel takes the prompt's place; another player's channel leaves the hero's prompt up.
  const channeling = seams.find((sm) => sm.state === SEAM_STATE.CHANNELING && sm.channeler === heroId);
  const open = seams.find((sm) => sm.state === SEAM_STATE.OPEN);
  const revivingName = reviveTargetName(rs, players);
  if (revivingName !== null && rs) {
    const target = players?.find((p) => p.playerSlot === rs.heroRevivingSlot);
    const name = revivingName.toUpperCase();
    const heroTeam = players?.find((p) => p.actorId === heroId)?.team;
    // SPEC-0003 §3.3: a stranger revive is held on V.
    const stranger = target && heroTeam !== undefined && target.team !== heroTeam;
    return stranger ? `HOLD ${strangerKey} · REVIVE ${name} (STRANGER)` : `HOLD F · REVIVE ${name}`;
  }
  if (rs && (rs.heroExecutingSlot ?? -1) >= 0) {
    // SPEC-0001 AC-7: the hero's finisher on a downed rival.
    const rival = players?.find((p) => p.playerSlot === rs.heroExecutingSlot)?.name ?? 'DOWNED RIVAL';
    return executingPrompt(rival, rs.heroExecutingProgress ?? 0);
  }
  if (channeling) return null; // the action bar carries it
  if (open && !base) return open.twoStage ? '[F] EXTRACT' : 'STEP INSIDE THE RIFT';
  return base;
}

export function bossTitle(roomName: string): string {
  if (roomName.includes('Obsidian')) return 'BELLWARDEN · OBSIDIAN PINNACLE';
  if (roomName.includes('Rupture')) return 'BELLWARDEN · RUPTURE HEART';
  return 'BELLWARDEN · VAULT KEEPER';
}

export function showsBoss(bossAlive: boolean, roomName: string, activeTitle?: string): boolean {
  return bossAlive && (!!activeTitle || roomName === 'Vault Sanctum' || roomName.includes('Boss Sanctum'));
}

export class HudFeed {
  readonly bossBar: HTMLElement;
  readonly bannerEl: HTMLElement;
  readonly promptEl: HTMLButtonElement;
  readonly spectatorPanel: HTMLElement;
  private readonly bossName: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossHp: HTMLElement;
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
    return [this.bossBar, this.bannerEl, this.spectatorPanel];
  }

  renderBoss(show: boolean, roomName: string, hp: number, maxHp: number, activeTitle?: string): void {
    this.bossBar.classList.toggle('hidden', !show);
    this.bossBar.classList.toggle('frostveil-keeper', !!activeTitle);
    if (!show) return;
    setText(this.bossName, activeTitle ?? bossTitle(roomName));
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

  renderSpectator(spectating: boolean, target: PlayerRosterEntry | null | undefined): void {
    this.spectatorPanel.classList.toggle('hidden', !spectating);
    if (target) setText(this.spectatorName, `SPECTATING · ${target.name} (${Math.ceil(target.hp)} HP)`);
    else if (spectating) setText(this.spectatorName, 'SPECTATING · WAITING FOR A LIVING SQUADMATE');
  }
}
