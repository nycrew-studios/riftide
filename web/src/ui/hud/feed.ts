// The centre-edge messages of the raid HUD: boss bar (top), banner, the interact prompt (the verb only) and the spectator bar.
// Channel progress and the downed bar live in the action bar (`actionBar.ts`, SPEC-0017). Nothing here goes in the middle.
import type { ActorSnapshot, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../../sim/types';
import type { CompiledVisualManifest } from '../../world/mapTypes';
import { SEAM_STATE } from '../../sim/types';
import { feelTrace, traceHud } from '../../trace/feelTrace';
import { executingPrompt } from '../../feedback/executeTarget';
import { el, setText } from './dom';
import { wireHold } from './touch';

export interface FeedActions {
  onInteract: () => void;
  onInteractHeld?: (held: boolean) => void;
  onStrangerHeld?: (held: boolean) => void;
  touch?: boolean;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
}

/** Show only the charge time supplied by this raid. A missing seam has no known duration. */
export function portalChargeLabel(ticks?: number): string {
  return ticks && ticks > 0 ? ` · ${Math.ceil(ticks / 60)}s` : '';
}

/** Interaction, the prompt and the charge bar all select the same rift. */
export function promptSeam(hero: Pick<ActorSnapshot, 'x' | 'z'> | null, seams: readonly SeamInfo[], reachM: number): SeamInfo | null {
  if (!hero) return null;
  let best: SeamInfo | null = null;
  let bestDist = reachM;
  for (const sm of seams) {
    const d = Math.hypot(hero.x - sm.x, hero.z - sm.z);
    if (d <= bestDist) {
      bestDist = d;
      best = sm;
    }
  }
  return best;
}

/** SPEC-0021 AC-16. A tap starts the channel. Holding the same control while downed gives up. */
export function seamPrompt(seam: SeamInfo | null, raid: RaidStatusInfo | null, control: string): string | null {
  if (!seam) return null;
  if (seam.state === SEAM_STATE.DORMANT) {
    if (raid && raid.tick < raid.firstTearTick) return 'Rift locked';
    return `[TAP ${control}] ${seam.twoStage ? 'Activate rift' : 'Tear rift'}`;
  }
  if (seam.state === SEAM_STATE.OPEN) {
    return seam.twoStage ? `[TAP ${control}] Extract` : 'STEP INSIDE THE RIFT';
  }
  return null;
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
  interactKey: string | boolean = 'F',
  strangerKey = 'V',
  heroTeam?: number,
): string | null {
  if (interactKey === false) return null;
  if (interactKey === true) interactKey = 'F';
  // Only the hero's own channel takes the prompt's place; another player's channel leaves the hero's prompt up.
  const channeling = seams.find((sm) => sm.state === SEAM_STATE.CHANNELING && sm.channeler === heroId);
  if (rs && rs.heroRevivingSlot >= 0) {
    const target = players?.find((p) => p.playerSlot === rs.heroRevivingSlot);
    if (players && (!target?.alive || !target.downed)) return null;
    const stranger = target && heroTeam !== undefined && target.team !== heroTeam;
    const name = target?.name ?? 'DOWNED PLAYER';
    return `HOLD ${stranger ? strangerKey : interactKey} · REVIVE ${name.toUpperCase()}${stranger ? ' (STRANGER)' : ''}`;
  }
  if (rs && (rs.heroExecutingSlot ?? -1) >= 0) {
    // SPEC-0001 AC-7: the hero's finisher on a downed rival.
    const rival = players?.find((p) => p.playerSlot === rs.heroExecutingSlot)?.name ?? 'DOWNED RIVAL';
    return executingPrompt(rival, rs.heroExecutingProgress ?? 0, interactKey);
  }
  if (channeling) return null; // the action bar carries it
  return base;
}

export function bossTitle(roomName: string): string {
  if (roomName === 'The Obsidian Pinnacle (Boss Sanctum)') return 'BELLWARDEN · OBSIDIAN PINNACLE';
  if (roomName === 'The Rupture Heart (Boss Sanctum)') return 'BELLWARDEN · RUPTURE HEART';
  if (roomName === 'Vault Sanctum') return 'BELLWARDEN · VAULT KEEPER';
  return 'BELLWARDEN · ' + roomName.toUpperCase();
}

/** SPEC-0021 AC-71. The authored spawn owns the encounter room, even if the boss moves. */
export function visibleBossRoom(
  manifest: Pick<CompiledVisualManifest, 'spawns' | 'rooms'>,
  viewer: Pick<ActorSnapshot, 'x' | 'z'> | null | undefined,
  boss: Pick<ActorSnapshot, 'id' | 'active' | 'ko' | 'hp'> | undefined,
  visible: ReadonlyMap<number, boolean>,
): string | null {
  if (!viewer || !boss?.active || boss.ko || boss.hp <= 0 || !visible.get(boss.id)) return null;
  const spawn = manifest.spawns.find(s => s.kind === 'bellwarden');
  if (!spawn) return null;
  const room = manifest.rooms.find(r => r.id === spawn.roomId);
  if (!room || viewer.x < room.minX || viewer.x > room.maxX || viewer.z < room.minZ || viewer.z > room.maxZ) return null;
  return room.name;
}

export class HudFeed {
  readonly bossBar: HTMLElement;
  readonly bannerEl: HTMLElement;
  readonly promptEl: HTMLButtonElement;
  readonly strangerEl: HTMLButtonElement;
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
    if (actions.onInteractHeld) wireHold(this.promptEl, actions.onInteractHeld);
    else this.promptEl.addEventListener('click', () => actions.onInteract());
    this.strangerEl = el('button', actions.touch
      ? 'rc-btn tb-revive hidden'
      : 'interact-prompt stranger-prompt rc-plate hidden');
    this.strangerEl.type = 'button';
    if (actions.onStrangerHeld) wireHold(this.strangerEl, actions.onStrangerHeld);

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

  renderBoss(roomName: string | null, hp: number, maxHp: number): void {
    this.bossBar.classList.toggle('hidden', !roomName);
    if (!roomName) return;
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

  renderStranger(name: string | null, control: string, touch: boolean): void {
    this.strangerEl.classList.toggle('hidden', !name);
    const prompt = name ? `[Hold ${control}] Revive ${name} (stranger)` : null;
    if (prompt) {
      setText(this.strangerEl, touch ? 'Revive' : prompt);
      this.strangerEl.setAttribute('aria-label', `Hold to revive ${name} (stranger)`);
    }
    if (feelTrace.on) traceHud('stranger_prompt', prompt, 'prompt');
  }

  renderSpectator(spectating: boolean, target: PlayerRosterEntry | null | undefined): void {
    this.spectatorPanel.classList.toggle('hidden', !spectating);
    if (target) setText(this.spectatorName, `SPECTATING · ${target.name} (${Math.ceil(target.hp)} HP)`);
    else if (spectating) setText(this.spectatorName, 'SPECTATING · WAITING FOR A LIVING SQUADMATE');
  }
}
