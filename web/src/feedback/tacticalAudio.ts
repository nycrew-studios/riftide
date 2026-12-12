// SPEC-0036. Events own the onsets and outcomes. Snapshots own the intervening beats.
// No audio clock can outlive a paused, replaced or interrupted simulation channel.
import { GADGET_KIND, SEAM_STATE, type ActorSnapshot, type GadgetSnapshot, type PlayerRosterEntry, type SeamInfo, type SimEvent } from '../sim/types';
import type { AudioEngine } from './audio';
import { MAX_HEAR_DIST_M } from './sfxMix';
import type { TacticalCue } from './tacticalSounds';

export const RESCUE_RANGE_M = 18;
export const BREATH_TICKS = 30;
export const CLICK_TICKS = 60;

type Point = { x: number; z: number };
type Source = Pick<ActorSnapshot, 'x' | 'z' | 'ko' | 'team'>;
type ActorSource = (id: number) => Source | undefined;
type ChannelEvent = Pick<SimEvent, 'tick' | 'actor' | 'other' | 'value' | 'detail'>;
type StartEvent = Pick<SimEvent, 'tick' | 'actor'>;
type ReviveStart = StartEvent & Pick<SimEvent, 'other'> & Partial<Pick<SimEvent, 'value'>>;
type Player = Pick<PlayerRosterEntry, 'actorId' | 'alive' | 'downed' | 'reviveProgress' | 'extracted'>;
type Channel = {
  kind: 'rescue' | 'exit';
  owner: number;
  target: number;
  start: number;
  duration: number;
  beat: number;
  key: string;
};

// Presentation choices for authored moves, never a prediction of whether a hit will land.
const WARN_CASTS = new Set(['wz_nova', 'wz_meteor', 'zzz_sw_judgement']);

export class TacticalAudio {
  private readonly channels = new Map<string, Channel>();
  private readonly completedSeams = new Map<number, number>();

  constructor(
    private readonly audio: Pick<AudioEngine, 'playWorld' | 'stopTactical'>,
    private readonly source: ActorSource,
    private readonly tuning: { reviveTicks: number; seamChannelTicks: number }
  ) {}

  reset(): void {
    this.channels.clear();
    this.completedSeams.clear();
    this.audio.stopTactical();
  }

  private play(cue: TacticalCue, point: Point, channelKey?: string, pitch = 1, exhale = false): void {
    this.audio.playWorld(cue, point.x, point.z, {
      channelKey,
      pitch,
      exhale,
      maxDistM: cue.startsWith('rescue_') ? RESCUE_RANGE_M : MAX_HEAR_DIST_M,
      priority: true,
      volume: 1,
    });
  }

  private stop(channel: Channel): void {
    this.audio.stopTactical(channel.key);
    this.channels.delete(channel.key);
  }

  private start(kind: Channel['kind'], target: number, ev: StartEvent, point: Point, duration: number, pitch = 1, customStart = false): void {
    const key = kind + ':' + target;
    const previous = this.channels.get(key);
    if (previous && previous.start >= ev.tick) return;
    if (previous) this.stop(previous);
    this.channels.set(key, { kind, key, target, owner: ev.actor, start: ev.tick, duration, beat: 0 });
    if (!customStart) this.play(kind === 'rescue' ? 'rescue_start' : 'exit_latch', point, key, pitch);
  }

  reviveStart(ev: ReviveStart, pitch = 1, customStart = false): void {
    const target = this.source(ev.other);
    if (!target || target.ko || !this.source(ev.actor)) return;
    const duration = ev.value !== undefined && ev.value > 0 ? ev.value : this.tuning.reviveTicks;
    this.start('rescue', ev.other, ev, target, duration, pitch, customStart);
  }

  reviveEnd(ev: ChannelEvent): void {
    // A despawn can leave other = -1. The owner can only channel one rescue at a time.
    for (const c of this.channels.values()) {
      if (c.kind !== 'rescue' || c.owner !== ev.actor || ev.tick < c.start) continue;
      if (ev.other >= 0 && c.target !== ev.other) continue;
      this.stop(c);
      const point = this.source(c.target) ?? this.source(c.owner);
      if (ev.detail !== 0 && point) this.play('rescue_cut', point);
    }
  }

  revived(ev: ChannelEvent): void {
    const channel = this.channels.get('rescue:' + ev.actor);
    if (channel && channel.start <= ev.tick) this.stop(channel);
    const target = this.source(ev.actor);
    if (target && !target.ko) this.play('rescue_gasp', target);
  }

  seamStart(ev: ChannelEvent, seams: readonly SeamInfo[]): void {
    const seam = seams.find((s) => s.index === ev.value);
    if (!seam?.twoStage || !this.source(ev.actor)) return;
    this.completedSeams.delete(seam.index);
    this.start('exit', seam.index, ev, seam, this.tuning.seamChannelTicks);
  }

  seamEnd(ev: ChannelEvent, seams: readonly SeamInfo[]): void {
    const c = this.channels.get('exit:' + ev.value);
    if (!c || c.owner !== ev.actor || ev.tick < c.start) return;
    this.stop(c);
    const seam = seams.find((s) => s.index === ev.value);
    if (!seam?.twoStage) return;
    if (ev.detail === 0) this.completedSeams.set(ev.value, ev.tick);
    else if (this.source(ev.actor)) this.play('exit_cut', seam);
  }

  // EXTRACT is confirmed online. A group gets one door sound, with a private result instead for beneficiaries.
  extracted(ev: ChannelEvent, seams: readonly SeamInfo[], includesSelf: boolean): void {
    if (this.completedSeams.get(ev.value) !== ev.tick) return;
    this.completedSeams.delete(ev.value);
    const seam = seams.find((s) => s.index === ev.value);
    if (seam?.twoStage && !includesSelf) this.play('exit_close', seam);
  }

  gadget(ev: Pick<SimEvent, 'actor' | 'value' | 'value2'>, zones: readonly GadgetSnapshot[]): void {
    // Use only the active rendered zone. Event (0,0) can be replaced with the caster position in the bridge.
    const zone = zones.find((g) => g.id === ev.value2 && g.owner === ev.actor && g.kind === ev.value);
    if (!zone || !this.source(ev.actor)) return;
    if (zone.kind === GADGET_KIND.SMOKE) this.play('deploy_smoke', zone);
    if (zone.kind === GADGET_KIND.FLARE) this.play('deploy_flare', zone);
  }

  warn(actorId: number, move: string, team: number): boolean {
    if (!WARN_CASTS.has(move)) return false;
    const actor = this.source(actorId);
    if (!actor || actor.ko || actor.team === team) return false;
    this.play('control_warn', actor);
    return true;
  }

  sync(players: readonly Player[], seams: readonly SeamInfo[]): void {
    for (const c of this.channels.values()) {
      const owner = this.source(c.owner);
      if (!owner || owner.ko) {
        this.stop(c);
        continue;
      }
      if (c.kind === 'rescue') {
        const target = this.source(c.target);
        const player = players.find((p) => p.actorId === c.target);
        if (!target || target.ko || !player?.alive || player.extracted || !player.downed || !player.reviveProgress) {
          this.stop(c);
          continue;
        }
        this.progress(c, target, player.reviveProgress, BREATH_TICKS);
      } else {
        const seam = seams.find((s) => s.index === c.target);
        if (!seam?.twoStage || seam.state !== SEAM_STATE.CHANNELING || seam.channeler !== c.owner) {
          this.stop(c);
          continue;
        }
        this.progress(c, seam, seam.channelProgress, CLICK_TICKS);
      }
    }
  }

  private progress(c: Channel, point: Point, fraction: number, interval: number): void {
    // The first snapshot already includes tick 1. Round away the bridge's float error.
    const elapsed = Math.round(fraction * c.duration);
    if (elapsed >= c.duration) {
      this.stop(c);
      return;
    }
    const beat = Math.floor(elapsed / interval);
    if (beat <= c.beat) return;
    c.beat = beat; // A late update or unmute never replays the backlog.
    if (c.kind === 'rescue') this.play('rescue_breath', point, c.key, 1, beat % 2 === 0);
    else this.play('exit_tick', point, c.key, 2 ** ((1 - beat) * 2 / 12));
  }
}
