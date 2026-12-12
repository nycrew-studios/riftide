import { resolveFeedbackCueId, SFX_CUE_IDS, SFX_MANIFEST, type SfxCueId } from './sfxManifest';
import { isTacticalCue, synthesizeCue, type TacticalCue } from './tacticalSounds';
import { feelTrace, traceEmit } from '../trace/feelTrace';
import {
  compressorMakeupGain,
  cueMix,
  DEFAULT_PLAY_VOLUME,
  distanceGain,
  DISTANT_REPEAT_S,
  linearFalloff,
  DUCK_GAIN,
  LIMITER,
  MASTER_SHELF,
  MAX_HEAR_DIST_M,
  MAX_IMPACT_VOICES,
  MAX_VOICES,
  RETRIGGER_OVERRIDE_RATIO,
  RETRIGGER_WINDOW_S,
} from './sfxMix';

export type LineClearFn = (
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  r?: number
) => boolean;

export interface PlayOptions {
  /** Base linear volume 0..1.5 (default 0.8). The cue's own trim from sfxMix.ts is applied on top. */
  volume?: number;
  /** Base playback rate multiplier (default 1.0) */
  pitch?: number;
  /** Random ±pitch jitter fraction (default: per cue, ~1% for tonal cues, ~5% for airy / percussive ones) */
  pitchJitter?: number;
  /** Explicit wall occlusion override (true -> 700 Hz low-pass + reduced gain) */
  occluded?: boolean;
  /** Stereo pan -1..1 */
  pan?: number;
  /** Marks high-priority cue (ducks regular combat bus cleanly) */
  priority?: boolean;
  /**
   * false = the sound belongs to someone other than the local hero (a squadmate,
   * rival or monster): swings / shots / casts / dashes / skills are mixed clearly
   * lower. Omitted or true = full level.
   */
  local?: boolean;
  /** Only sustained actions get a key. Stop their last beat on cancellation. */
  channelKey?: string;
  /** Alternate the two breath samples without changing the trace ID. */
  exhale?: boolean;
  /** A remote combat sound beyond half the normal range. */
  distant?: boolean;
  maxDistM?: number;
}

type BeaconOptions = { mode: 'activate' | 'pulse' | 'stabilized'; progress?: number; maxDistM?: number };
type Cue = SfxCueId | TacticalCue;
const resolveCue = (key: string): Cue => isTacticalCue(key) ? key : resolveFeedbackCueId(key);
const PRIORITY_CUES = new Set<Cue>(['boss_roar', 'player_hurt', 'guard_break']);

const OCCLUDED_LPF_HZ = 700;
const OCCLUDED_GAIN_SCALE = 0.45;
/** Stolen / replaced voices fade out over a few milliseconds instead of being cut. */
const VOICE_RELEASE_TC_S = 0.006;
/** Voices are assumed to decay roughly this fast when ranking which one to steal. */
const VOICE_DECAY_TC_S = 0.2;

interface ActiveVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  cueId: Cue;
  channelKey?: string;
  isImpact: boolean;
  isPriority: boolean;
  /** Linear gain the voice started at. */
  level: number;
  startedAt: number;
}

/** Ogg assets and cached procedural samples share voice limits, spatial processing and the master limiter. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private combatBus: GainNode | null = null;
  private priorityBus: GainNode | null = null;

  private readonly buffers = new Map<Cue | 'rescue_exhale', AudioBuffer>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private readonly lastVoiceByCue = new Map<Cue, ActiveVoice>();
  private readonly distantStarts = new Map<Cue, number>();
  private loadingPromise: Promise<void> | null = null;

  private muted = false;
  private masterVolume = 0.85;
  private listenerX = 0;
  private listenerY = 1.1;
  private listenerZ = 0;
  private lineClearFn: LineClearFn | null = null;
  /** The world position of the playWorld call in flight, for the feel trace only. */
  private traceWorld: Record<string, unknown> | null = null;
  private readonly baseUrl: string;

  constructor(baseUrl = './') {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }

  public setLineClear(fn: LineClearFn | null): void {
    this.lineClearFn = fn;
  }

  public setListenerPos(x: number, y: number, z: number): void {
    this.listenerX = x;
    this.listenerY = y;
    this.listenerZ = z;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stopTactical();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (!this.masterVolume) this.stopTactical();
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  public getLoadedCount(): number {
    return this.buffers.size;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.masterVolume;

    // Gentle top-end roll-off for the whole mix.
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = MASTER_SHELF.frequencyHz;
    shelf.gain.value = MASTER_SHELF.gainDb;

    // Peak limiter. The threshold sits above any single voice, so it only acts when
    // several sounds stack; it does not ride (pump) the mix.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = LIMITER.thresholdDb;
    limiter.knee.value = LIMITER.kneeDb;
    limiter.ratio.value = LIMITER.ratio;
    limiter.attack.value = LIMITER.attackS;
    limiter.release.value = LIMITER.releaseS;

    // DynamicsCompressorNode boosts everything by an automatic make-up gain; undo it
    // so sounds below the threshold pass at unity.
    const makeupCancel = ctx.createGain();
    makeupCancel.gain.value = 1 / compressorMakeupGain(LIMITER.thresholdDb, LIMITER.kneeDb, LIMITER.ratio);

    const combatBus = ctx.createGain();
    combatBus.gain.value = 1.0;

    const priorityBus = ctx.createGain();
    priorityBus.gain.value = 1.0;

    combatBus.connect(shelf);
    priorityBus.connect(shelf);
    shelf.connect(limiter);
    limiter.connect(makeupCancel);
    makeupCancel.connect(master);
    master.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = master;
    this.combatBus = combatBus;
    this.priorityBus = priorityBus;
    return ctx;
  }

  /**
   * Call from a user pointer/keyboard gesture to resume AudioContext and start preloading all .ogg buffers.
   */
  public unlock(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return Promise.resolve();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return this.preloadAll();
  }

  public preloadAll(): Promise<void> {
    if (this.loadingPromise) return this.loadingPromise;
    const ctx = this.ensureContext();
    if (!ctx || typeof fetch === 'undefined') return Promise.resolve();

    this.loadingPromise = Promise.all(
      SFX_CUE_IDS.map(async (cueId) => {
        if (this.buffers.has(cueId)) return;
        const url = `${this.baseUrl}${SFX_MANIFEST[cueId]}`;
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr);
          this.buffers.set(cueId, decoded);
        } catch {
          // Silently ignore decode errors in restricted headless environments
        }
      })
    ).then(() => undefined);

    return this.loadingPromise;
  }

  /** Soft dip of the combat bus under a priority cue (no hard pump). */
  private duckCombatBus(durationSec = 0.36): void {
    if (!this.ctx || !this.combatBus) return;
    const now = this.ctx.currentTime;
    const g = this.combatBus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(DUCK_GAIN, now + 0.04);
    g.setTargetAtTime(1.0, now + 0.04, durationSec / 3);
  }

  /** Fades a voice out over a few milliseconds and forgets it. */
  private releaseVoice(voice: ActiveVoice, now: number): void {
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, VOICE_RELEASE_TC_S);
      voice.source.stop(now + VOICE_RELEASE_TC_S * 6);
    } catch {
      // ignore already stopped
    }
    this.activeVoices.delete(voice);
    if (this.lastVoiceByCue.get(voice.cueId) === voice) this.lastVoiceByCue.delete(voice.cueId);
  }

  /** Release just one channel, or all procedural voices on mute or scene change. */
  public stopTactical(channelKey?: string): void {
    if (!this.ctx) return;
    for (const v of this.activeVoices) {
      if (isTacticalCue(v.cueId) && (channelKey === undefined || channelKey === v.channelKey)) {
        this.releaseVoice(v, this.ctx.currentTime);
      }
    }
    if (channelKey === undefined) this.distantStarts.clear();
  }

  /** The voice least missed if cut: quietest once its age is accounted for, never a priority cue if avoidable. */
  private pickStealVictim(now: number, impactsOnly: boolean): ActiveVoice | null {
    let victim: ActiveVoice | null = null;
    let victimScore = Infinity;
    for (const pass of [false, true]) {
      for (const v of this.activeVoices) {
        if (impactsOnly && !v.isImpact) continue;
        if (v.isPriority !== pass) continue;
        const score = v.level * Math.exp(-(now - v.startedAt) / VOICE_DECAY_TC_S);
        if (score < victimScore) {
          victim = v;
          victimScore = score;
        }
      }
      if (victim) break;
    }
    return victim;
  }

  /** Accepts sample IDs, procedural cue IDs, feedback keys and move names. */
  public play(keyOrCue: string, opts?: PlayOptions): boolean {
    if (!feelTrace.on) return this.playCue(keyOrCue, opts);
    const world = this.traceWorld;
    this.traceWorld = null;
    const played = this.playCue(keyOrCue, opts);
    const id = resolveCue(keyOrCue);
    traceEmit('sound', id, undefined, {
      volume: opts?.volume ?? DEFAULT_PLAY_VOLUME,
      pitch: opts?.pitch ?? 1,
      priority: opts?.priority ?? (isTacticalCue(id) || PRIORITY_CUES.has(id)),
      channelKey: opts?.channelKey,
      occluded: opts?.occluded,
      played,
      muted: this.muted,
      ...world,
    });
    return played;
  }

  private traceInaudible(keyOrCue: string, x: number, z: number, listenerDist: number, opts?: PlayOptions): false {
    traceEmit('sound', resolveCue(keyOrCue), undefined, {
      x, z, listenerDist, pitch: opts?.pitch ?? 1, channelKey: opts?.channelKey, played: false, inaudible: true,
    });
    return false;
  }

  private playCue(keyOrCue: string, opts?: PlayOptions): boolean {
    if (this.muted || !this.masterVolume) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.combatBus || !this.priorityBus) return false;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const cueId = resolveCue(keyOrCue);
    const tactical = isTacticalCue(cueId);
    const exhale = cueId === 'rescue_breath' && !!opts?.exhale;
    const sampleId = exhale ? 'rescue_exhale' : cueId;
    let buffer = this.buffers.get(sampleId);
    if (!buffer && tactical) {
      buffer = synthesizeCue(ctx, cueId, exhale);
      this.buffers.set(sampleId, buffer);
    }
    if (!buffer) {
      // Kick off lazy load if not yet started
      void this.preloadAll();
      return false;
    }

    const now = ctx.currentTime;
    const mix = tactical ? { category: 'world', gain: 1, jitter: 0, otherGain: 1 } : cueMix(cueId);
    const isImpact = mix.category === 'impact';
    const isPriority = opts?.priority ?? (tactical || PRIORITY_CUES.has(cueId));
    const distant = !isPriority && opts?.distant && mix.category !== 'world' && mix.category !== 'ui';
    if (distant && now - (this.distantStarts.get(cueId) ?? -Infinity) < DISTANT_REPEAT_S) {
      for (const voice of this.activeVoices) if (voice.isPriority) return false;
    }
    const occluded = opts?.occluded ?? false;

    const baseVol = opts?.volume ?? DEFAULT_PLAY_VOLUME;
    const finalVol = Math.max(
      0.0005,
      Math.min(
        1.5,
        baseVol *
          mix.gain *
          (occluded ? OCCLUDED_GAIN_SCALE : 1.0) *
          (opts?.local === false ? mix.otherGain : 1.0)
      )
    );

    // Retrigger guard: the same cue fired again within ~45 ms (several actors acting on
    // one sim tick) would sum into a loud burst. Drop the repeat, unless it is clearly
    // louder (e.g. the local hero's own swing) - then it replaces the earlier voice.
    const prev = this.lastVoiceByCue.get(cueId);
    if (prev && now - prev.startedAt < RETRIGGER_WINDOW_S) {
      if (prev.isPriority && !isPriority) return false;
      if (prev.isPriority === isPriority && finalVol <= prev.level * RETRIGGER_OVERRIDE_RATIO) return false;
      this.releaseVoice(prev, now);
    }

    // Voice caps: at most 3 impact voices and 12 voices overall.
    if (isImpact) {
      let impactCount = 0;
      for (const v of this.activeVoices) if (v.isImpact) impactCount++;
      if (impactCount >= MAX_IMPACT_VOICES) {
        const victim = this.pickStealVictim(now, true);
        if (victim?.isPriority && !isPriority) return false;
        if (victim) this.releaseVoice(victim, now);
      }
    }
    if (this.activeVoices.size >= MAX_VOICES) {
      const victim = this.pickStealVictim(now, false);
      if (victim?.isPriority && !isPriority) return false;
      if (victim) this.releaseVoice(victim, now);
    }

    if (distant) this.distantStarts.set(cueId, now);
    if (isPriority && cueId !== 'rescue_breath' && cueId !== 'exit_tick') {
      this.duckCombatBus(cueId === 'boss_roar' ? 0.55 : 0.32);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const basePitch = opts?.pitch ?? 1.0;
    const jitter = opts?.pitchJitter ?? mix.jitter;
    const rate = basePitch * (1 + (Math.random() * 2 - 1) * jitter);
    source.playbackRate.value = Math.max(0.5, Math.min(2.0, rate));

    const gainNode = ctx.createGain();
    gainNode.gain.value = finalVol;

    let tail: AudioNode = source;

    // Wall-occlusion low-pass BiquadFilterNode (700 Hz)
    if (occluded) {
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = OCCLUDED_LPF_HZ;
      lpf.Q.value = 0.85;
      tail.connect(lpf);
      tail = lpf;
    }

    tail.connect(gainNode);
    tail = gainNode;

    // Optional stereo panning
    if (typeof opts?.pan === 'number' && Math.abs(opts.pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, opts.pan));
      tail.connect(panner);
      tail = panner;
    }

    tail.connect(isPriority ? this.priorityBus : this.combatBus);

    const voice: ActiveVoice = {
      source,
      gain: gainNode,
      cueId,
      channelKey: opts?.channelKey,
      isImpact,
      isPriority,
      level: finalVol,
      startedAt: now,
    };
    this.activeVoices.add(voice);
    this.lastVoiceByCue.set(cueId, voice);
    source.onended = () => {
      this.activeVoices.delete(voice);
      if (this.lastVoiceByCue.get(cueId) === voice) this.lastVoiceByCue.delete(cueId);
    };

    source.start(0);
    return true;
  }

  /**
   * Plays a world-positioned sound with automatic distance falloff, stereo pan,
   * and wall-occlusion check via sim.lineClear(heroPos -> sourcePos).
   */
  public playWorld(
    keyOrCue: string,
    x: number,
    z: number,
    opts?: PlayOptions & { y?: number }
  ): boolean {
    const dx = x - this.listenerX;
    const dz = z - this.listenerZ;
    const dist = Math.hypot(dx, dz);
    const maxRange = opts?.maxDistM ?? MAX_HEAR_DIST_M;
    const atten = maxRange > MAX_HEAR_DIST_M ? linearFalloff(dist, maxRange) : distanceGain(dist, maxRange);
    if (atten <= 0.001) return feelTrace.on ? this.traceInaudible(keyOrCue, x, z, dist, opts) : false;
    const pan = Math.max(-0.85, Math.min(0.85, dx / Math.max(12, maxRange * 0.25)));
    if (feelTrace.on) this.traceWorld = { x, z, listenerDist: dist, atten };

    let occluded = opts?.occluded;
    if (occluded === undefined && this.lineClearFn && dist > 1.2) {
      const sy = opts?.y ?? 1.1;
      occluded = !this.lineClearFn(
        this.listenerX,
        this.listenerY,
        this.listenerZ,
        x,
        sy,
        z,
        0.1
      );
    }

    return this.play(keyOrCue, {
      ...opts,
      volume: (opts?.volume ?? DEFAULT_PLAY_VOLUME) * atten,
      pan,
      occluded: occluded ?? false,
      distant: opts?.local === false && dist > MAX_HEAR_DIST_M / 2,
    });
  }

  /** Play the public portal horn, pulse or stabilization chord on the priority bus. */
  public playPortalBeacon(x: number, z: number, opts: BeaconOptions): boolean {
    const played = this.startBeacon(x, z, opts);
    if (feelTrace.on) traceEmit('sound', `portal_beacon:${opts.mode}`, undefined, { x, z, muted: this.muted, played });
    return played;
  }

  private startBeacon(x: number, z: number, opts: BeaconOptions): boolean {
    if (this.muted || !this.masterVolume) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.priorityBus) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const dx = x - this.listenerX;
    const dz = z - this.listenerZ;
    const dist = Math.hypot(dx, dz);
    const maxRange = opts.maxDistM ?? 180;
    if (dist >= maxRange) return false;

    const atten = linearFalloff(dist, maxRange);
    if (atten <= 0.001) return false;
    const pan = Math.max(-0.85, Math.min(0.85, dx / Math.max(12, maxRange * 0.25)));
    const progress = Math.max(0, Math.min(1, opts.progress ?? 0));
    const now = ctx.currentTime;

    const outGain = ctx.createGain();
    let tail: AudioNode = outGain;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      outGain.connect(panner);
      tail = panner;
    }
    tail.connect(this.priorityBus);

    const spawnTone = (
      type: OscillatorType,
      freqStart: number,
      freqEnd: number,
      durationS: number,
      peakGain: number,
      lpfHz = 1400
    ) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (Math.abs(freqEnd - freqStart) > 0.5) {
        osc.frequency.linearRampToValueAtTime(freqEnd, now + durationS);
      }

      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(lpfHz, now);
      lpf.Q.value = 1.1;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), now + 0.025);
      env.gain.exponentialRampToValueAtTime(0.0001, now + durationS);

      osc.connect(lpf);
      lpf.connect(env);
      env.connect(outGain);
      osc.onended = () => {
        try {
          osc.disconnect();
          lpf.disconnect();
          env.disconnect();
        } catch {
          // ignore cleanup errors
        }
      };
      osc.start(now);
      osc.stop(now + durationS + 0.02);
    };

    if (opts.mode === 'activate') {
      spawnTone('sawtooth', 146.83, 185.0, 1.35, 0.26 * atten, 980);
      spawnTone('triangle', 220.0, 277.18, 1.35, 0.28 * atten, 1500);
      spawnTone('sine', 440.0, 554.37, 0.95, 0.14 * atten, 2400);
    } else if (opts.mode === 'pulse') {
      const baseFreq = 220 + progress * 160;
      spawnTone('triangle', baseFreq, baseFreq * 1.03, 0.48, (0.18 + progress * 0.14) * atten, 1600);
      spawnTone('sine', baseFreq * 1.5, baseFreq * 1.52, 0.42, (0.1 + progress * 0.08) * atten, 2400);
    } else {
      spawnTone('triangle', 329.63, 329.63, 1.1, 0.22 * atten, 2200);
      spawnTone('sine', 493.88, 493.88, 1.1, 0.18 * atten, 2600);
      spawnTone('sine', 659.25, 659.25, 1.0, 0.14 * atten, 3200);
    }
    return true;
  }

  public dispose(): void {
    for (const v of this.activeVoices) {
      try {
        v.source.stop();
      } catch {
        // ignore
      }
    }
    this.activeVoices.clear();
    this.lastVoiceByCue.clear();
    this.distantStarts.clear();
    this.buffers.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
