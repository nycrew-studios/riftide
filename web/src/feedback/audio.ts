import { isTacticalCue, synthesizeCue } from './tacticalSounds';
import { SFX_CUE_IDS, SFX_MANIFEST, type SfxCueId } from './sfxManifest';
import type { SampleRange } from './combatSfx';
import { feelTrace, traceEmit } from '../trace/feelTrace';
import { fillRescueSound } from './rescueSound';
import { fillGadgetSound } from './gadgetSound';
import { renderStepSound, type StepSurface } from './stepSound';
import {
  isChannelCue,
  isGadgetCue,
  compressorMakeupGain,
  cueMix,
  DEFAULT_PLAY_VOLUME,
  distanceGain,
  linearFalloff,
  DUCK_GAIN,
  LIMITER,
  MASTER_SHELF,
  MAX_HEAR_DIST_M,
  MAX_IMPACT_VOICES,
  MAX_VOICES,
  priorityCue,
  resolveMixedCue,
  type MixedCue,
  canReplaceVoice,
  RETRIGGER_WINDOW_S,
  DISTANT_REPEAT_S,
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

export interface PlayOptions extends SampleRange {
  distant?: boolean;
  channelKey?: string;
  exhale?: boolean;
  /** Ground under the local hero, only for an explicit stride contact. */
  surface?: StepSurface;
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
  /** Optional expanded hearing range in meters (used for global portal alerts). */
  maxDistM?: number;
}

const OCCLUDED_LPF_HZ = 700;
const OCCLUDED_GAIN_SCALE = 0.45;
/** Stolen / replaced voices fade out over a few milliseconds instead of being cut. */
const VOICE_RELEASE_TC_S = 0.006;
/** Voices are assumed to decay roughly this fast when ranking which one to steal. */
const VOICE_DECAY_TC_S = 0.2;

interface ActiveVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  retriggerKey: string;
  channelKey?: string;
  tactical: boolean;
  isImpact: boolean;
  isPriority: boolean;
  /** Linear gain the voice started at. */
  level: number;
  startedAt: number;
}

/**
 * Web Audio API sound engine for Riftide:
 * - Preloads compact Ogg Vorbis assets from SFX_MANIFEST
 * - Per-cue trims / pitch jitter from sfxMix.ts (call sites pass relative volumes only)
 * - Retrigger guard: one cue cannot stack on itself within 45 ms
 * - Voice caps: 12 voices total, 3 impact voices (oldest / quietest is faded out)
 * - Other actors' attack sounds are mixed below the local hero's (`local: false`)
 * - Smooth distance falloff to silence at 28 m, stereo pan, wall-occlusion low-pass
 * - Master chain: gentle high-shelf cut -> peak limiter (make-up gain cancelled) -> master gain
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private combatBus: GainNode | null = null;
  private priorityBus: GainNode | null = null;

  private readonly buffers = new Map<MixedCue | 'rescue_exhale', AudioBuffer>();
  private readonly stepBuffers = new Map<StepSurface, AudioBuffer>();
  private readonly distantStarts = new Map<MixedCue, number>();
  private readonly activeVoices = new Set<ActiveVoice>();
  private readonly lastVoiceByCue = new Map<string, ActiveVoice>();
  private readonly pendingLoads = new Map<SfxCueId, Promise<void>>();
  private preloadStarted = false;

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

  /** A raid-wide, non-positional strike. Inharmonic partials decay into the existing priority mix. */
  public playCacheBell(open: boolean): void {
    const ctx = this.ensureContext();
    if (feelTrace.on) traceEmit('sound', open ? 'bell_cache_open' : 'bell_cache_start', undefined, { muted: this.muted });
    if (!ctx || !this.priorityBus || this.muted || ctx.state !== 'running') return;
    const base = open ? 392 : 261.63;
    for (const [multiple, volume, decay] of [[1, .15, 2.6], [2.01, .085, 1.8], [2.72, .06, 1.2], [4.13, .04, .55]]) {
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      tone.frequency.value = base * multiple;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume, t + .006);
      gain.gain.exponentialRampToValueAtTime(.0001, t + decay);
      tone.connect(gain).connect(this.priorityBus);
      tone.start(t);
      tone.stop(t + decay);
    }
  }

  public setLineClear(fn: LineClearFn | null): void {
    this.lineClearFn = fn;
  }

  public setListenerPos(x: number, y: number, z: number): void {
    this.listenerX = x;
    this.listenerY = y;
    this.listenerZ = z;
  }

  public stopTactical(key?: string): void {
    if (!this.ctx) return;
    for (const voice of this.activeVoices) {
      if (voice.tactical && (key === undefined || voice.channelKey === key)) this.releaseVoice(voice, this.ctx.currentTime);
    }
    if (key === undefined) this.distantStarts.clear();
  }

  public setMuted(muted: boolean): void {
    if (muted) this.stopTactical();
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

  public async preloadAll(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || typeof fetch === 'undefined') return;
    this.preloadStarted = true;
    // SPEC-0021 AC-34: an unlock can retry a failed file while other files still load.
    await Promise.all(SFX_CUE_IDS.map(cueId => {
      if (this.buffers.has(cueId)) return;
      const pending = this.pendingLoads.get(cueId);
      if (pending) return pending;
      const load = this.loadCue(ctx, cueId).finally(() => {
        if (this.ctx === ctx) this.pendingLoads.delete(cueId);
      });
      this.pendingLoads.set(cueId, load);
      return load;
    }));
  }

  private async loadCue(ctx: AudioContext, cueId: SfxCueId): Promise<void> {
    try {
      const res = await fetch(this.baseUrl + SFX_MANIFEST[cueId]);
      if (!res.ok) return;
      const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
      if (this.ctx === ctx) this.buffers.set(cueId, decoded);
    } catch {
      // A failed request or decode stays silent until a later unlock succeeds.
    }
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
    if (this.lastVoiceByCue.get(voice.retriggerKey) === voice) this.lastVoiceByCue.delete(voice.retriggerKey);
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

  /**
   * Plays a cue by SfxCueId or any feedback.json key / move name.
   */
  public play(keyOrCue: string, opts?: PlayOptions): boolean {
    if (!feelTrace.on) return this.playCue(keyOrCue, opts);
    const world = this.traceWorld;
    this.traceWorld = null;
    const played = this.playCue(keyOrCue, opts);
    traceEmit('sound', resolveMixedCue(keyOrCue), undefined, {
      volume: opts?.volume ?? DEFAULT_PLAY_VOLUME,
      priority: opts?.priority ?? priorityCue(keyOrCue),
      played,
      muted: this.muted,
      channelKey: opts?.channelKey,
      pitch: opts?.pitch ?? 1,
      occluded: opts?.occluded,
      ...(opts?.surface !== undefined && { surface: opts.surface }),
      ...(opts?.sampleStartS !== undefined && { sampleStartS: opts.sampleStartS }),
      ...(opts?.sampleEndS !== undefined && { sampleEndS: opts.sampleEndS }),
      ...world,
    });
    return played;
  }

  private traceInaudible(keyOrCue: string, x: number, z: number, listenerDist: number): false {
    traceEmit('sound', resolveMixedCue(keyOrCue), undefined, { x, z, listenerDist, played: false, inaudible: true });
    return false;
  }

  private playCue(keyOrCue: string, opts?: PlayOptions): boolean {
    if (this.muted || !this.masterVolume) return false;
    const start = opts?.sampleStartS ?? 0;
    const duration = opts?.sampleEndS !== undefined ? opts.sampleEndS - start : undefined;
    if (!Number.isFinite(start) || start < 0 ||
        (duration !== undefined && (!Number.isFinite(duration) || duration <= 0))) return false;
    const ctx = this.ensureContext();
    if (!ctx || !this.combatBus || !this.priorityBus) return false;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const cueId = resolveMixedCue(keyOrCue);
    const exhale = cueId === 'rescue_breath' && !!opts?.exhale;
    const sampleId = exhale ? 'rescue_exhale' : cueId;
    let buffer = this.buffers.get(sampleId);
    if (!buffer && isTacticalCue(cueId)) {
      buffer = synthesizeCue(ctx, cueId, exhale);
      this.buffers.set(sampleId, buffer);
    }
    if (!buffer && (isChannelCue(cueId) || isGadgetCue(cueId))) {
      buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.65), ctx.sampleRate);
      if (isChannelCue(cueId)) fillRescueSound(buffer.getChannelData(0), ctx.sampleRate, cueId);
      else fillGadgetSound(buffer.getChannelData(0), ctx.sampleRate, cueId);
      this.buffers.set(cueId, buffer);
    }
    if (!buffer) {
      // Allow a lazy first load. A missed event never queues playback or retries a request.
      if (!this.preloadStarted) void this.preloadAll();
      return false;
    }

    const now = ctx.currentTime;
    const mix = cueMix(cueId);
    const isImpact = mix.category === 'impact';
    const isPriority = opts?.priority ?? priorityCue(keyOrCue);
    const distant = !isPriority && opts?.distant && mix.category !== "world" && mix.category !== "ui";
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
    // Draw and release can arrive together in a network catch-up frame.
    // They use different portions of the same recording.
    const retriggerKey = opts?.sampleEndS === undefined ? cueId : cueId + ':draw';
    const prev = this.lastVoiceByCue.get(retriggerKey);
    if (prev && now - prev.startedAt < RETRIGGER_WINDOW_S) {
      if (!canReplaceVoice(prev, isPriority, finalVol)) return false;
      this.releaseVoice(prev, now);
    }

    // Voice caps: at most 3 impact voices and 12 voices overall.
    if (isImpact) {
      let impactCount = 0;
      for (const v of this.activeVoices) if (v.isImpact) impactCount++;
      if (impactCount >= MAX_IMPACT_VOICES) {
        const victim = this.pickStealVictim(now, true);
        if (!victim || !canReplaceVoice(victim, isPriority)) return false;
        this.releaseVoice(victim, now);
      }
    }
    if (this.activeVoices.size >= MAX_VOICES) {
      const victim = this.pickStealVictim(now, false);
      if (!victim || !canReplaceVoice(victim, isPriority)) return false;
      this.releaseVoice(victim, now);
    }

    if (isPriority) {
      this.duckCombatBus(cueId === 'boss_roar' ? 0.55 : 0.32);
    }

    const source = ctx.createBufferSource();
    // All materials share the stone cue's guard and voice budget. Leave other
    // actors, muffled movement and landing aliases on the original recording.
    const surface = opts?.surface;
    if (keyOrCue === 'footstep_stone' && surface && surface !== 'stone' && !occluded && opts?.local !== false) {
      let variant = this.stepBuffers.get(surface);
      if (!variant) {
        variant = ctx.createBuffer(1, buffer.length, buffer.sampleRate);
        variant.getChannelData(0).set(renderStepSound(buffer.getChannelData(0), buffer.sampleRate, surface));
        this.stepBuffers.set(surface, variant);
      }
      buffer = variant;
    }
    source.buffer = buffer;

    const basePitch = opts?.pitch ?? 1.0;
    const jitter = opts?.pitchJitter ?? mix.jitter;
    const rate = basePitch * (1 + (Math.random() * 2 - 1) * jitter);
    source.playbackRate.value = Math.max(0.5, Math.min(2.0, rate));

    const gainNode = ctx.createGain();
    gainNode.gain.value = finalVol;
    // Soften the two cut edges only. The source uses buffer seconds, while
    // gain ramps run on the context clock and must follow playback rate.
    if (start > 0) {
      gainNode.gain.setValueAtTime(0, now);
      gainNode.gain.linearRampToValueAtTime(finalVol, now + 0.002 / source.playbackRate.value);
    }
    if (duration !== undefined) {
      const end = now + duration / source.playbackRate.value;
      gainNode.gain.setValueAtTime(finalVol, Math.max(now, end - 0.006));
      gainNode.gain.linearRampToValueAtTime(0, end);
    }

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
      retriggerKey,
      channelKey: opts?.channelKey,
      tactical: isTacticalCue(cueId),
      isImpact,
      isPriority,
      level: finalVol,
      startedAt: now,
    };
    this.activeVoices.add(voice);
    if (distant) this.distantStarts.set(cueId, now);
    this.lastVoiceByCue.set(retriggerKey, voice);
    source.onended = () => {
      this.activeVoices.delete(voice);
      if (this.lastVoiceByCue.get(retriggerKey) === voice) this.lastVoiceByCue.delete(retriggerKey);
    };

    if (duration !== undefined) source.start(now, start, duration);
    else if (start > 0) source.start(now, start);
    else source.start(0);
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
    const maxRange = opts?.maxDistM && opts.maxDistM > 0 ? opts.maxDistM : MAX_HEAR_DIST_M;
    if (dist >= maxRange) return feelTrace.on ? this.traceInaudible(keyOrCue, x, z, dist) : false;

    const atten = maxRange > MAX_HEAR_DIST_M ? linearFalloff(dist, maxRange) : distanceGain(dist, maxRange);
    if (atten <= 0.001) return feelTrace.on ? this.traceInaudible(keyOrCue, x, z, dist) : false;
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
      distant: opts?.local === false && dist > MAX_HEAR_DIST_M / 2,
      volume: (opts?.volume ?? DEFAULT_PLAY_VOLUME) * atten,
      pan,
      occluded: occluded ?? false,
    });
  }

  /**
   * Synthesizes loud, spatial extraction portal horn, pulse, and stabilization beacons
   * routed through the priority bus so players hear activation across the map.
   */
  public playPortalBeacon(
    x: number,
    z: number,
    opts: { mode: 'activate' | 'pulse' | 'stabilized'; progress?: number; maxDistM?: number }
  ): boolean {
    if (feelTrace.on) traceEmit('sound', `portal_beacon:${opts.mode}`, undefined, { x, z, muted: this.muted });
    if (this.muted) return false;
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
    this.stepBuffers.clear();
    this.pendingLoads.clear();
    this.preloadStarted = false;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
