import type { ReliquaryInfo } from '../sim/types';
import type { AudioEngine } from './audio';

/** SPEC-0034. A locked cache sends INTERACT. Once unlocked it is an ordinary searchable chest. */
export function cachePrompt(r: ReliquaryInfo, heroId: number, x: number, z: number, control = 'F'): string | null {
  if (heroId === r.channeller) return null;
  if (Math.hypot(x - r.x, z - r.z) > r.reach) return 'Bell Cache · Move closer';
  if (!r.bossDefeated && !r.hasKey) return 'Bell Cache · Defeat Bellwarden + find West Shrine sigil';
  if (!r.bossDefeated) return 'Bell Cache · Defeat the Bellwarden';
  if (!r.hasKey) return 'Bell Cache · Find the West Shrine sigil';
  if (r.channeller >= 0) return 'Bell Cache · In use';
  return r.progressTicks ? `[${control}] Resume unlocking Bell Cache` : `[${control}] Unlock Bell Cache`;
}

/** The snapshot owns the marker and its lifetime. Replay and reconnect must never replay old audio. */
export class CacheCues {
  private lastToll: number | null = null;
  private lastClick = -1;

  reset(): void {
    this.lastToll = null;
    this.lastClick = -1;
  }

  update(r: ReliquaryInfo | null, heroId: number, audio: Pick<AudioEngine, 'play' | 'playCacheBell'>, banner: (text: string) => void): void {
    if (!r) {
      this.reset();
      return;
    }
    if (this.lastToll !== null && r.tollTick > this.lastToll && r.markerTicks > 0) {
      audio.playCacheBell(Boolean(r.done));
      banner(r.done ? 'Bell Cache unlocked · Grand Hall' : 'Bell Cache unlocking · Grand Hall');
    }
    this.lastToll = Math.max(this.lastToll ?? 0, r.tollTick);

    // Short ratchet clicks follow progress. No timer or looping sound survives a pause or a despawn.
    if (r.channeller !== heroId || heroId < 0 || r.done) {
      this.lastClick = -1;
    } else if (!r.pauseTicks && Math.floor(r.progressTicks / 36) !== this.lastClick) {
      this.lastClick = Math.floor(r.progressTicks / 36);
      audio.play('ui_click', { volume: 0.18 });
    }
  }
}

/** Public cache location only. The marker never follows the key holder. */
export function cacheMarker(x: number, y: number, scale: number, pulse: number): string {
  return `<g data-bell-cache="" transform="translate(${x} ${y}) scale(${scale})" pointer-events="none">
    <title>Bell Cache</title>
    <circle r="${7 + pulse * 4}" fill="none" stroke="#ffb841" stroke-width="1" opacity="${1 - pulse * .7}"/>
    <path d="M0 -7L7 0 0 7 -7 0Z" fill="#291907" stroke="#ffd580"/>
    <path d="M-3 2Q-2 1 -2 -1A2 2 0 1 1 2 -1Q2 1 3 2Z M-1 3H1" fill="#ffd580" stroke="#ffd580" stroke-width=".7"/>
  </g>`;
}
