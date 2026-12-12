import { EV, type SimBridge, type SimEvent } from '../sim/types';
import type { RescueCue } from './sfxMix';

type ChannelEvent = Pick<SimEvent, 'type' | 'tick' | 'actor' | 'other' | 'detail'>;
export const CHANNEL_KINDS = ['exit', 'revive'] as const;
type ChannelKind = typeof CHANNEL_KINDS[number];
type Channel = { actor: number; target: number; start: number; beat: number };
const REVIVE_GONE = 7; // combat/downed.h

/** SPEC-0026 AC-1. A downed player can channel an exit while a teammate revives them. */
export class ChannelAudio {
  private readonly current: Partial<Record<ChannelKind, Channel>> = {};

  clear(): void {
    this.current.exit = this.current.revive = undefined;
  }

  event(ev: ChannelEvent, hero: number): RescueCue | undefined {
    const exit = ev.type === EV.SEAM_CHANNEL || ev.type === EV.SEAM_CHANNEL_END;
    if (hero < 0 || (ev.actor !== hero && (exit || ev.other !== hero))) return;
    const kind = exit ? 'exit' : 'revive';
    const active = this.current[kind];
    if (ev.type === EV.REVIVE || ev.type === EV.SEAM_CHANNEL) {
      if (active && ev.tick <= active.start) return;
      this.current[kind] = { actor: ev.actor, target: ev.other, start: ev.tick, beat: 0 };
      // The existing spatial rescue cue also reaches the participants.
      return exit ? 'exit_start' : undefined;
    }
    if (ev.type !== EV.SEAM_CHANNEL_END && ev.type !== EV.REVIVE_END) return;
    // The sim can remove the patient before it ends the rescuer's channel.
    const removed = ev.detail === REVIVE_GONE && ev.other === -1;
    if (!active || active.actor !== ev.actor || ev.tick < active.start ||
        (!exit && active.target !== ev.other && !removed)) return;
    this.current[kind] = undefined;
    // EXTRACT and REVIVED already have separate success cues.
    if (ev.detail !== 0) return exit ? 'exit_cancel' : 'revive_cancel';
  }

  pulse(kind: ChannelKind, tick: number, sim: Pick<SimBridge, 'getPlayers' | 'getSeams'>): RescueCue | undefined {
    const c = this.current[kind];
    if (!c) return;
    const beat = Math.floor((tick - c.start) / 60);
    if (beat <= c.beat) return;
    c.beat = beat; // Skip missed beats after a network correction.
    const running = kind === 'exit'
      ? sim.getSeams().some(s => s.channeler === c.actor && s.channelProgress > 0)
      : sim.getPlayers().some(p => p.actorId === c.target && p.alive && p.downed && (p.reviveProgress ?? 0) > 0);
    if (!running) {
      this.current[kind] = undefined;
      return;
    }
    return kind === 'exit' ? 'exit_pulse' : 'revive_pulse';
  }
}
