import { SEAM_STATE, type PlayerRosterEntry, type SeamInfo } from '../sim/types';

export interface RaidFeedEvent {
  id: string;
  kind: 'kill' | 'down' | 'revive' | 'extract' | 'boss' | 'rift';
  text: string;
  createdAtSec: number;
  important?: boolean;
}

export interface KillFeedSnapshotInput {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  elapsedSec: number;
  kills: number;
  bossAlive: boolean;
  players: PlayerRosterEntry[];
  seams: SeamInfo[];
}

export function diffRaidEvents(
  prev: KillFeedSnapshotInput | null,
  curr: KillFeedSnapshotInput
): RaidFeedEvent[] {
  if (curr.phase !== 'playing') return [];
  if (!prev || curr.elapsedSec + 1 < prev.elapsedSec || prev.phase !== 'playing') {
    return [];
  }

  const out: RaidFeedEvent[] = [];
  const t = curr.elapsedSec;
  let seq = 0;

  if (prev.bossAlive && !curr.bossAlive) {
    out.push({
      id: `boss-${t.toFixed(2)}-${seq++}`,
      kind: 'boss',
      text: 'BOSS SLAIN · Sanctum Vault Unsealed',
      createdAtSec: t,
      important: true,
    });
  }

  const prevPlayers = new Map<number, PlayerRosterEntry>();
  for (const p of prev.players) prevPlayers.set(p.actorId, p);

  let playerKillDetected = false;
  for (const p of curr.players) {
    const old = prevPlayers.get(p.actorId);
    if (!old) continue;
    if (!old.downed && p.downed && p.alive) {
      out.push({
        id: `down-${p.actorId}-${t.toFixed(2)}-${seq++}`,
        kind: 'down',
        text: `${p.name} Downed`,
        createdAtSec: t,
      });
    } else if (old.downed && !p.downed && p.alive) {
      out.push({
        id: `rev-${p.actorId}-${t.toFixed(2)}-${seq++}`,
        kind: 'revive',
        text: `${p.name} Revived`,
        createdAtSec: t,
      });
    }
    if (old.alive && !p.alive && !p.extracted) {
      playerKillDetected = true;
      out.push({
        id: `elim-${p.actorId}-${t.toFixed(2)}-${seq++}`,
        kind: 'kill',
        text: `${p.name} Eliminated`,
        createdAtSec: t,
        important: true,
      });
    }
    if (!old.extracted && p.extracted) {
      out.push({
        id: `ext-${p.actorId}-${t.toFixed(2)}-${seq++}`,
        kind: 'extract',
        text: `${p.name} Extracted`,
        createdAtSec: t,
      });
    }
  }

  if (curr.kills > prev.kills && !playerKillDetected) {
    const delta = curr.kills - prev.kills;
    out.push({
      id: `hk-${t.toFixed(2)}-${seq++}`,
      kind: 'kill',
      text: delta === 1 ? 'Enemy Eliminated (+1 Kill)' : `${delta} Enemies Eliminated`,
      createdAtSec: t,
    });
  }

  const prevSeams = new Map<number, SeamInfo>();
  for (const s of prev.seams) prevSeams.set(s.index, s);
  for (const s of curr.seams) {
    const old = prevSeams.get(s.index);
    if (!old || old.state === s.state) continue;
    const label = `Rift #${s.index + 1}`;
    if (s.state === SEAM_STATE.CHARGING) {
      const ticks = s.chargeTicksLeft || s.chargeTicksTotal;
      const duration = ticks && ticks > 0 ? ` · ${Math.ceil(ticks / 60)}s` : '';
      out.push({
        id: `seam-chg-${s.index}-${t.toFixed(2)}-${seq++}`,
        kind: 'rift',
        text: `${label} Charging${duration}`,
        createdAtSec: t,
        important: true,
      });
    } else if (s.state === SEAM_STATE.CHANNELING) {
      out.push({
        id: `seam-chan-${s.index}-${t.toFixed(2)}-${seq++}`,
        kind: 'rift',
        text: s.twoStage ? `${label} Extracting` : `${label} Tearing Open`,
        createdAtSec: t,
      });
    } else if (s.state === SEAM_STATE.OPEN) {
      const reset = s.twoStage && old.state === SEAM_STATE.CHANNELING;
      out.push({
        id: `seam-open-${s.index}-${t.toFixed(2)}-${seq++}`,
        kind: 'rift',
        text: reset ? `${label} Extraction reset` : `${label} OPEN FOR EXTRACTION`,
        createdAtSec: t,
        important: true,
      });
    } else if (s.state === SEAM_STATE.SHUT) {
      out.push({
        id: `seam-shut-${s.index}-${t.toFixed(2)}-${seq++}`,
        kind: 'rift',
        text: `${label} Collapsed`,
        createdAtSec: t,
      });
    }
  }

  return out;
}

export function computeDangerIntensity(opts: {
  hp: number;
  maxHp: number;
  downed: boolean;
  bleedRatio: number;
}): number {
  if (opts.downed) {
    return Math.max(0.65, Math.min(1, 0.72 + (1 - opts.bleedRatio) * 0.28));
  }
  if (opts.maxHp <= 0) return 0;
  const ratio = opts.hp / opts.maxHp;
  if (ratio >= 0.35) return 0;
  return Math.max(0, Math.min(0.85, ((0.35 - ratio) / 0.35) * 0.85));
}

export class KillFeedController {
  public readonly ticker: HTMLElement;
  public readonly vignette: HTMLElement;
  private entries: RaidFeedEvent[] = [];
  private prevSnapshot: KillFeedSnapshotInput | null = null;
  private readonly maxEntries = 4;
  private readonly ttlSec = 7;

  constructor(parent: HTMLElement) {
    this.vignette = document.createElement('div');
    this.vignette.id = 'low-hp-vignette';
    this.vignette.className = 'low-hp-vignette';

    this.ticker = document.createElement('div');
    this.ticker.id = 'kill-feed';
    this.ticker.className = 'kill-feed hud-feed hidden';
    this.ticker.setAttribute('aria-live', 'polite');

    parent.append(this.vignette, this.ticker);
  }

  public update(
    snap: KillFeedSnapshotInput,
    opts: { paused: boolean; hp: number; maxHp: number; downed: boolean; bleedRatio: number }
  ): void {
    if (snap.phase !== 'playing' || (this.prevSnapshot && snap.elapsedSec + 1 < this.prevSnapshot.elapsedSec)) {
      this.entries = [];
    } else {
      const nextEvents = diffRaidEvents(this.prevSnapshot, snap);
      if (nextEvents.length > 0) {
        this.entries.push(...nextEvents);
        if (this.entries.length > 12) {
          this.entries = this.entries.slice(-12);
        }
      }
    }
    this.prevSnapshot = {
      ...snap,
      players: snap.players.map((p) => ({ ...p })),
      seams: snap.seams.map((s) => ({ ...s })),
    };

    // Expire old feed items
    this.entries = this.entries.filter((e) => snap.elapsedSec - e.createdAtSec <= this.ttlSec);
    const visibleEntries = this.entries.slice(-this.maxEntries);

    const showFeed = snap.phase === 'playing' && !opts.paused && visibleEntries.length > 0;
    this.ticker.classList.toggle('hidden', !showFeed);
    if (showFeed) {
      const html = visibleEntries
        .map(
          (e) =>
            `<div class="kf-row hud-feed__row rc-cut kind-${e.kind}${e.important ? ' important' : ''}"><span class="kf-dot"></span><span>${e.text}</span></div>`
        )
        .join('');
      if (this.ticker.innerHTML !== html) {
        this.ticker.innerHTML = html;
      }
    }

    const danger =
      snap.phase === 'playing'
        ? computeDangerIntensity({
            hp: opts.hp,
            maxHp: opts.maxHp,
            downed: opts.downed,
            bleedRatio: opts.bleedRatio,
          })
        : 0;
    this.vignette.style.opacity = danger > 0.01 ? danger.toFixed(2) : '0';
    this.vignette.classList.toggle('active', danger > 0.01);
  }
}
