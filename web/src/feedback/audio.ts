import {
  resolveFeedbackCueId,
  SFX_CUE_IDS,
  SFX_MANIFEST,
  type SfxCueId,
} from './sfxManifest';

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
  /** Base linear volume 0..1.5 (default 0.85) */
  volume?: number;
  /** Base playback rate multiplier (default 1.0) */
  pitch?: number;
  /** Random ±pitch jitter fraction (default 0.10 = ±10%) */
  pitchJitter?: number;
  /** Explicit wall occlusion override (true -> 700 Hz low-pass + reduced gain) */
  occluded?: boolean;
  /** Stereo pan -1..1 */
  pan?: number;
  /** Marks high-priority cue (ducks regular combat bus cleanly) */
  priority?: boolean;
}

const IMPACT_CUES = new Set<SfxCueId>([
  'impact_flesh',
  'impact_heavy',
  'impact_armor',
  'block_clang',
  'guard_break',
  'arrow_hit',
  'firebolt_boom',
]);

const PRIORITY_CUES = new Set<SfxCueId>(['boss_roar', 'player_hurt', 'guard_break']);

const MAX_SIMULTANEOUS_IMPACTS = 3;
const OCCLUDED_LPF_HZ = 700;
const OCCLUDED_GAIN_SCALE = 0.45;
const MAX_HEAR_DIST_M = 28;

interface ActiveVoice {
  source: AudioBufferSourceNode;
  isImpact: boolean;
  startedAt: number;
}

/**
 * Web Audio API sound engine for Riftide:
 * - Preloads compact Ogg Vorbis assets from SFX_MANIFEST
 * - ±10% pitch jitter on foley/combat cues
 * - Hard cap of 3 simultaneous impact voices
 * - Priority ducking for boss windups/roars & player hurt
 * - Wall-occlusion 700 Hz low-pass BiquadFilterNode + attenuated gain when sim.lineClear() is false
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private combatBus: GainNode | null = null;
  private priorityBus: GainNode | null = null;

  private readonly buffers = new Map<SfxCueId, AudioBuffer>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private loadingPromise: Promise<void> | null = null;

  private muted = false;
  private masterVolume = 0.85;
  private listenerX = 0;
  private listenerY = 1.1;
  private listenerZ = 0;
  private lineClearFn: LineClearFn | null = null;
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
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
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

    // Gentle master dynamics compressor to keep loud combat hits clean
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;

    const combatBus = ctx.createGain();
    combatBus.gain.value = 1.0;

    const priorityBus = ctx.createGain();
    priorityBus.gain.value = 1.0;

    combatBus.connect(limiter);
    priorityBus.connect(limiter);
    limiter.connect(master);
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

  private duckCombatBus(durationSec = 0.36): void {
    if (!this.ctx || !this.combatBus) return;
    const now = this.ctx.currentTime;
    const g = this.combatBus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0.48, now + 0.025);
    g.exponentialRampToValueAtTime(1.0, now + durationSec);
  }

  /**
   * Plays a cue by SfxCueId or any feedback.json key / move name.
   */
  public play(keyOrCue: string, opts?: PlayOptions): boolean {
    if (this.muted) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.combatBus || !this.priorityBus) return false;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const cueId = resolveFeedbackCueId(keyOrCue);
    const buffer = this.buffers.get(cueId);
    if (!buffer) {
      // Kick off lazy load if not yet started
      void this.preloadAll();
      return false;
    }

    const isImpact = IMPACT_CUES.has(cueId);
    const isPriority = opts?.priority ?? PRIORITY_CUES.has(cueId);

    // Enforce max 3 simultaneous impact voices (steal oldest impact voice if full)
    if (isImpact) {
      let impactCount = 0;
      let oldestImpact: ActiveVoice | null = null;
      for (const v of this.activeVoices) {
        if (v.isImpact) {
          impactCount++;
          if (!oldestImpact || v.startedAt < oldestImpact.startedAt) {
            oldestImpact = v;
          }
        }
      }
      if (impactCount >= MAX_SIMULTANEOUS_IMPACTS && oldestImpact) {
        try {
          oldestImpact.source.stop();
        } catch {
          // ignore already stopped
        }
        this.activeVoices.delete(oldestImpact);
      }
    }

    if (isPriority) {
      this.duckCombatBus(cueId === 'boss_roar' ? 0.55 : 0.32);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    // ±10% pitch jitter by default on combat/foley cues
    const basePitch = opts?.pitch ?? 1.0;
    const jitter = opts?.pitchJitter ?? (cueId === 'extract_success' ? 0.0 : 0.1);
    const rate = basePitch * (1 + (Math.random() * 2 - 1) * jitter);
    source.playbackRate.value = Math.max(0.5, Math.min(2.0, rate));

    const occluded = opts?.occluded ?? false;
    const baseVol = opts?.volume ?? 0.85;
    const finalVol = Math.max(0.001, baseVol * (occluded ? OCCLUDED_GAIN_SCALE : 1.0));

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
      isImpact,
      startedAt: ctx.currentTime,
    };
    this.activeVoices.add(voice);
    source.onended = () => {
      this.activeVoices.delete(voice);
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
    if (dist > MAX_HEAR_DIST_M) return false;

    const atten = Math.max(0.08, 1 - dist / MAX_HEAR_DIST_M);
    const pan = Math.max(-0.85, Math.min(0.85, dx / 10));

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
      volume: (opts?.volume ?? 0.85) * atten,
      pan,
      occluded: occluded ?? false,
    });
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
    this.buffers.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
