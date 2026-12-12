import './stepSoundChecks';
import './stepSurfaceChecks';
import './localStepsChecks';
import fs from 'node:fs';
import path from 'node:path';
import { AudioEngine, type PlayOptions } from '../src/feedback/audio';
import { TacticalAudio } from '../src/feedback/tacticalAudio';
import { enableFeelTrace, feelTrace } from '../src/trace/feelTrace';
import { SEAM_STATE } from '../src/sim/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fillRescueSound } from '../src/feedback/rescueSound';
import { ChannelAudio } from '../src/feedback/channelAudio';
import { CHANNEL_CUES } from '../src/feedback/sfxMix';
import { EV, type SeamInfo, type PlayerRosterEntry } from '../src/sim/types';
import { canReplaceVoice, cueMix, priorityCue, resolveMixedCue } from '../src/feedback/sfxMix';
import {
  FEEDBACK_CUE_MAP,
  resolveFeedbackCue,
  SFX_CUE_IDS,
  SFX_MANIFEST,
} from '../src/feedback/sfxManifest';

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ROOT = path.resolve(__dirname, '..');

describe('SPEC-0026 AC-1/2: rescue and extraction priority', () => {
  const start = { type: EV.REVIVE, tick: 6, actor: 2, other: 3, detail: 0 };
  const exit = { ...start, type: EV.SEAM_CHANNEL, other: -1 };
  const sim = {
    getPlayers: () => [{ actorId: 3, alive: true, downed: true, reviveProgress: 0.2 } as PlayerRosterEntry],
    getSeams: () => [{ channeler: 2, channelProgress: 0.2 } as SeamInfo],
  };
  it('limits rescue pulses and interruptions to the two participants', () => {
    for (const hero of [2, 3, 4]) {
      const channel = new ChannelAudio();
      channel.event(start, hero);
      expect(channel.pulse('revive', 65, sim)).toBeUndefined();
      expect(channel.pulse('revive', 66, sim)).toBe(hero === 4 ? undefined : 'revive_pulse');
      expect(channel.pulse('revive', 66, sim)).toBeUndefined();
      const cancel = { ...start, tick: 67, type: EV.REVIVE_END, detail: 1 };
      expect(channel.event(cancel, hero)).toBe(hero === 4 ? undefined : 'revive_cancel');
      expect(channel.event(cancel, hero)).toBeUndefined();
      expect(channel.pulse('revive', 126, sim)).toBeUndefined();
    }
  });
  it('cancels once for the rescuer when the patient leaves through a portal', () => {
    const channel = new ChannelAudio();
    channel.event(start, 2);
    const gone = { ...start, type: EV.REVIVE_END, tick: 70, detail: 7, other: -1 };
    expect(channel.event({ ...gone, tick: 5 }, 2)).toBeUndefined();
    expect(channel.event({ ...gone, actor: 4 }, 2)).toBeUndefined();
    expect(channel.event({ ...gone, other: 4 }, 2)).toBeUndefined();
    expect(channel.event({ ...gone, detail: 2 }, 2)).toBeUndefined();
    expect(channel.pulse('revive', 69, sim)).toBe('revive_pulse');
    expect(channel.event(gone, 2)).toBe('revive_cancel');
    expect(channel.event(gone, 2)).toBeUndefined();
    expect(channel.pulse('revive', 126, sim)).toBeUndefined();
  });
  it('keeps the exit private, skips missed beats and distinguishes success from interruption', () => {
    const channel = new ChannelAudio();
    expect(channel.event(exit, 3)).toBeUndefined();
    expect(channel.event(exit, 2)).toBe('exit_start');
    expect(channel.event(exit, 2)).toBeUndefined();
    expect(channel.pulse('exit', 190, sim)).toBe('exit_pulse');
    expect(channel.pulse('exit', 191, sim)).toBeUndefined();
    const end = { ...exit, tick: 202, type: EV.SEAM_CHANNEL_END };
    expect(channel.event({ ...end, detail: 2 }, 2)).toBe('exit_cancel');
    channel.event({ ...exit, tick: 230 }, 2);
    expect(channel.event({ ...end, tick: 529 }, 2)).toBeUndefined();
    expect(channel.pulse('exit', 530, sim)).toBeUndefined();
  });
  it('stops on lost state or scene reset without another confirmation', () => {
    const channel = new ChannelAudio();
    channel.event(exit, 2);
    expect(channel.pulse('exit', 66, { ...sim, getSeams: () => [] })).toBeUndefined();
    expect(channel.pulse('exit', 126, sim)).toBeUndefined();
    channel.event(start, 3);
    channel.clear();
    expect(channel.pulse('revive', 66, sim)).toBeUndefined();
  });
  it.each(['exit', 'revive'])('preserves both timers when %s starts first on the same tick', first => {
    const channel = new ChannelAudio();
    const patient = { ...start, actor: 3, other: 2 };
    for (const action of first === 'exit' ? [exit, patient] : [patient, exit]) channel.event(action, 2);
    const both = {
      ...sim,
      getPlayers: () => [{ ...sim.getPlayers()[0], actorId: 2 }],
    };
    expect(channel.pulse('exit', 66, both)).toBe('exit_pulse');
    expect(channel.pulse('revive', 66, both)).toBe('revive_pulse');
    expect(channel.event({ ...patient, tick: 67, type: EV.REVIVE_END, detail: 2 }, 2)).toBe('revive_cancel');
    expect(channel.pulse('revive', 126, both)).toBeUndefined();
    expect(channel.pulse('exit', 126, both)).toBe('exit_pulse');
    channel.clear();
    expect(channel.pulse('exit', 186, both)).toBeUndefined();
  });
  it('gives each channel phase its own priority sound', () => {
    const ids = [...CHANNEL_CUES, 'extract_success', 'potion_drink'].map(resolveMixedCue);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CHANNEL_CUES.every(priorityCue)).toBe(true);
    const waves = CHANNEL_CUES.map(cue => {
      const samples = new Float32Array(5200);
      fillRescueSound(samples, 8000, cue);
      return Buffer.from(samples.buffer).toString('base64');
    });
    expect(new Set(waves).size).toBe(waves.length);
  });
  it('distinguishes both rescue cues, the potion and the exit channel', () => {
    const ids = ['revive_start', 'revive_success', 'potion_drink', 'tear_channel'].map(resolveMixedCue);
    expect(new Set(ids).size).toBe(4);
    expect(ids.map(priorityCue)).toEqual([true, true, false, true]);
    expect(priorityCue('cast_gather')).toBe(false);
    expect(priorityCue('extract_success')).toBe(true);
    expect(cueMix('revive_start').jitter).toBe(0);
    expect(cueMix('revive_success').jitter).toBe(0);
  });

  it('keeps urgent voices at capacity and lets the exit override a louder ordinary cast', () => {
    const urgent = { isPriority: true, level: 0.1 };
    const ordinary = { isPriority: false, level: 0.8 };
    expect(canReplaceVoice(urgent, false)).toBe(false);
    expect(canReplaceVoice(urgent, false, 1)).toBe(false);
    expect(canReplaceVoice(ordinary, true, 0.1)).toBe(true);
    expect(canReplaceVoice(ordinary, false, 0.8)).toBe(false);
    expect(canReplaceVoice(ordinary, false, 1.2)).toBe(true);
  });

  it('renders two distinct, deterministic rescue sounds with a silent release', () => {
    const render = (cue: 'revive_start' | 'revive_success') => {
      const samples = new Float32Array(5200);
      fillRescueSound(samples, 8000, cue);
      expect(samples.some(v => Math.abs(v) > 0.1)).toBe(true);
      expect(samples.every(v => Math.abs(v) < 1)).toBe(true);
      expect(Math.abs(samples[samples.length - 1])).toBe(0);
      return samples;
    };
    const start = render('revive_start');
    expect(start).toEqual(render('revive_start'));
    expect(start).not.toEqual(render('revive_success'));
  });
});

describe('Gate 7: Audio & Feedback Manifest Validation', () => {
  it('resolves every SFX manifest entry to a valid non-empty Ogg Vorbis file', () => {
    expect(SFX_CUE_IDS.length).toBeGreaterThanOrEqual(20);
    let totalBytes = 0;

    for (const id of SFX_CUE_IDS) {
      const rel = SFX_MANIFEST[id];
      const fullPath = path.join(WEB_ROOT, 'public', rel);
      expect(fs.existsSync(fullPath), `Missing audio asset ${rel}`).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.length, `Empty audio asset ${rel}`).toBeGreaterThan(256);
      // Ogg magic bytes: "OggS"
      expect(buf.subarray(0, 4).toString('ascii'), `Invalid Ogg header in ${rel}`).toBe('OggS');
      totalBytes += buf.length;
    }

    // Budget: <= 2 MB total
    expect(totalBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('maps every reaction & feedback cue key from poses/feedback.json to a valid Ogg asset', () => {
    const feedback = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'poses', 'feedback.json'), 'utf8')
    );

    const keysToValidate = new Set<string>(Object.keys(FEEDBACK_CUE_MAP));
    if (feedback.weight?.reactions) {
      for (const k of Object.keys(feedback.weight.reactions)) keysToValidate.add(k);
    }
    if (feedback.audio?.cues) {
      for (const k of Object.keys(feedback.audio.cues)) keysToValidate.add(k);
    }
    if (feedback.sounds) {
      for (const k of Object.keys(feedback.sounds)) keysToValidate.add(k);
    }

    for (const key of keysToValidate) {
      const assetRel = resolveFeedbackCue(key);
      expect(assetRel, `Unresolved cue key: ${key}`).toBeTruthy();
      const fullPath = path.join(WEB_ROOT, 'public', assetRel);
      expect(fs.existsSync(fullPath), `Resolved asset missing for ${key}: ${assetRel}`).toBe(true);
    }
  });
});

describe('Playtest: portal audio fades linearly with distance', () => {
  it('scales gain linearly to silence at max range with no loudness floor', async () => {
    const { linearFalloff } = await import('../src/feedback/sfxMix');
    expect(linearFalloff(0, 180)).toBe(1);
    expect(linearFalloff(90, 180)).toBeCloseTo(0.5, 6);
    expect(linearFalloff(171, 180)).toBeCloseTo(0.05, 6);
    expect(linearFalloff(180, 180)).toBe(0);
    expect(linearFalloff(250, 180)).toBe(0);
    // Equal distance steps lose equal gain: the curve is a straight line, not a floor-clamped ramp.
    const steps = [0, 30, 60, 90, 120, 150].map((d) => linearFalloff(d, 180));
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i - 1] - steps[i]).toBeCloseTo(30 / 180, 6);
    }
  });
});

const startEvent = { tick: 10, actor: 2, other: 3, value: 0, detail: 0 };
const rescueTarget = { actorId: 3, alive: true, downed: true, extracted: false };
const seam: SeamInfo = {
  index: 0, x: 5, z: 6, channeler: 2, twoStage: true, state: SEAM_STATE.CHANNELING,
  channelProgress: 0, openTicksLeft: 300,
};
const tuning = { reviveTicks: 300, seamChannelTicks: 300 };

function channels() {
  const sources = new Map([2, 3, 4].map((id) => [id, { x: id, z: 1, ko: false, team: 1 }] as const));
  const calls: Array<{ cue: string; options?: PlayOptions }> = [];
  const stopTactical = vi.fn();
  const tactical = new TacticalAudio({
    playWorld(cue, _x, _z, options) {
      calls.push({ cue, options });
      return true;
    },
    stopTactical,
  }, (id) => sources.get(id), tuning);
  const progress = (ticks: number, duration = 300) =>
    tactical.sync([{ ...rescueTarget, reviveProgress: ticks / duration }], []);
  return { tactical, sources, stopTactical, progress, calls, ids: () => calls.map((call) => call.cue) };
}

describe('SPEC-0036 channel audio', () => {
  it.each([
    { value: undefined, duration: 300, pitch: undefined, count: 9 },
    { value: 0, duration: 300, pitch: 1, count: 9 },
    { value: 180, duration: 180, pitch: 1.3, count: 5 },
  ])('uses the accepted duration and onset pitch for $duration ticks', ({ value, duration, pitch, count }) => {
    const { tactical, progress, calls, ids } = channels();
    tactical.reviveStart({ ...startEvent, value }, pitch);
    for (let tick = 1; tick < duration; tick++) progress(tick, duration);
    tactical.reviveEnd({ ...startEvent, tick: 10 + duration - 1 });
    tactical.revived({ ...startEvent, tick: 10 + duration - 1, actor: 3, other: 2, value: 250 });
    expect(ids()).toEqual(['rescue_start', ...Array(count).fill('rescue_breath'), 'rescue_gasp']);
    expect(calls[0].options).toMatchObject({ pitch: pitch ?? 1, maxDistM: 18, priority: true });
  });

  it.each([1, 2, 3, 4, 5, 6, 7])('stops rescue on reason %i and ignores stale snapshots', (detail) => {
    const { tactical, progress, ids, stopTactical } = channels();
    tactical.reviveStart(startEvent);
    tactical.reviveStart(startEvent);
    progress(29);
    expect(ids()).toEqual(['rescue_start']);
    progress(30);
    progress(30);
    tactical.reviveEnd({ ...startEvent, tick: 41, detail });
    tactical.reviveEnd({ ...startEvent, tick: 41, detail });
    progress(60);
    expect(ids()).toEqual(['rescue_start', 'rescue_breath', 'rescue_cut']);
    expect(stopTactical).toHaveBeenCalledTimes(1);
    expect(stopTactical).toHaveBeenCalledWith('rescue:3');
  });

  it('skips missed beats, isolates retries and clears on lost actors, lost progress or reset', () => {
    const { tactical, sources, progress, ids } = channels();
    tactical.reviveStart(startEvent);
    progress(152);
    progress(90);
    progress(0);
    progress(180);
    tactical.reviveStart({ ...startEvent, tick: 200 });
    tactical.reviveEnd({ ...startEvent, tick: 12, detail: 2 });
    progress(30);
    sources.delete(2);
    progress(60);
    tactical.reviveStart({ ...startEvent, actor: 4, tick: 270 });
    tactical.reset();
    progress(90);
    expect(ids()).toEqual(['rescue_start', 'rescue_breath', 'rescue_start', 'rescue_breath', 'rescue_start']);
  });

  it.each([1, 2, 3, 4, 5])('cuts only an accepted two-stage channel on reason %i', (detail) => {
    const { tactical, ids, stopTactical } = channels();
    tactical.seamStart(startEvent, [{ ...seam, twoStage: false }]);
    tactical.seamEnd({ ...startEvent, detail }, [seam]);
    expect(ids()).toEqual([]);
    tactical.seamStart(startEvent, [seam]);
    tactical.sync([], [{ ...seam, channelProgress: 0.2 }]);
    tactical.seamEnd({ ...startEvent, tick: 71, detail }, [seam]);
    tactical.sync([], [{ ...seam, channelProgress: 0.4 }]);
    expect(ids()).toEqual(['exit_latch', 'exit_tick', 'exit_cut']);
    expect(stopTactical).toHaveBeenCalledWith('exit:0');
  });

  it.each([true, false])('plays four clicks and at most one group chord, beneficiary = %s', (self) => {
    const { tactical, ids, calls } = channels();
    tactical.seamStart(startEvent, [seam]);
    for (let ticks = 1; ticks < 300; ticks++) tactical.sync([], [{ ...seam, channelProgress: ticks / 300 }]);
    const end = { ...startEvent, tick: 309 };
    tactical.seamEnd(end, [seam]);
    expect(ids()).toEqual(['exit_latch', ...Array(4).fill('exit_tick')]);
    tactical.extracted(end, [seam], self);
    tactical.extracted({ ...end, actor: 4 }, [seam], self);
    expect(ids().filter((id) => id === 'exit_close')).toHaveLength(self ? 0 : 1);
    expect(calls.every((c) => c.options?.maxDistM === 28)).toBe(true);
  });

  it('stops on a missing end event without inventing a result', () => {
    const { tactical, ids } = channels();
    tactical.seamStart(startEvent, [seam]);
    tactical.sync([], [{ ...seam, channeler: 4 }]);
    tactical.sync([], [{ ...seam, channelProgress: 0.8 }]);
    tactical.extracted(startEvent, [seam], false);
    expect(ids()).toEqual(['exit_latch']);
  });
});

// A graph stub exercises the actual spatial path, synthesis, retrigger guard and trace without a browser.
function audioGraph() {
  const param = () => ({
    value: 0, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {},
  });
  const clock = { now: 0 };
  const sources: Array<{ buffer: AudioBuffer; playbackRate: { value: number }; stop: ReturnType<typeof vi.fn> }> = [];
  class Context {
    readonly sampleRate = 48000;
    readonly state = 'running';
    get currentTime() { return clock.now; }
    createGain() { return { gain: param(), connect() {} }; }
    createBiquadFilter() { return { gain: param(), Q: param(), frequency: param(), connect() {} }; }
    createDynamicsCompressor() {
      return { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect() {} };
    }
    createBuffer(_channels: number, length: number) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    }
    async decodeAudioData() { return this.createBuffer(1, 8); }
    createBufferSource() {
      const source = { buffer: {} as AudioBuffer, playbackRate: param(), stop: vi.fn(), connect() {}, start() {} };
      sources.push(source);
      return source;
    }
  }
  vi.stubGlobal('window', { AudioContext: Context });
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  const audio = new AudioEngine();
  const tactical = new TacticalAudio(audio, () => ({ x: 2, z: 1, ko: false, team: 1 }), tuning);
  return { audio, tactical, clock, sources };
}

describe('SPEC-0036 Web Audio', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    feelTrace.on = false;
  });

  it('synthesizes distinct, finite samples without fetching an asset', () => {
    const { audio, sources } = audioGraph();
    const signatures = new Set<string>();
    for (const id of ['rescue_start', 'rescue_breath', 'rescue_cut', 'rescue_gasp', 'exit_latch', 'exit_tick',
      'exit_cut', 'exit_close', 'deploy_smoke', 'deploy_flare', 'control_warn']) {
      expect(audio.play(id)).toBe(true);
      const samples = sources.at(-1)!.buffer.getChannelData(0);
      const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThan(1);
      signatures.add(samples.length + ':' + peak);
    }
    expect(signatures.size).toBe(11);
  });

  it('alternates cached breaths by beat even after a skipped update (SPEC-0036 AC-8)', () => {
    const { tactical, clock, sources } = audioGraph();
    tactical.reviveStart(startEvent);
    const breath = (beat: number) => {
      clock.now = beat / 2;
      tactical.sync([{ ...rescueTarget, reviveProgress: beat / 10 }], []);
      return sources.at(-1)!.buffer;
    };
    const inhale = breath(1);
    const exhale = breath(2);
    expect(inhale).not.toBe(exhale);
    for (const buffer of [inhale, exhale]) {
      const samples = buffer.getChannelData(0);
      expect(samples.length).toBeLessThan(48000 / 2);
      expect(samples[0]).toBe(0);
      expect(samples.at(-1)).toBe(0);
    }
    expect(breath(4)).toBe(exhale);
    expect(breath(5)).toBe(inhale);
    expect(sources).toHaveLength(5);
  });

  it('traces the requested stone pitch, stops on mute and resumes on the next beat only', () => {
    const { audio, tactical, sources, clock } = audioGraph();
    const trace = enableFeelTrace();
    trace.clear();
    tactical.reviveStart({ ...startEvent, value: 180 }, 1.3);
    expect(trace.entries()[0].data).toMatchObject({ played: true, pitch: 1.3, priority: true });
    expect(sources[0].playbackRate.value).toBe(1.3);
    audio.setMuted(true);
    expect(sources[0].stop).toHaveBeenCalledOnce();
    tactical.sync([{ ...rescueTarget, reviveProgress: 0.5 }], []);
    expect(trace.entries().at(-1)?.data).toMatchObject({ played: false, muted: true });
    audio.setMuted(false);
    tactical.sync([{ ...rescueTarget, reviveProgress: 0.5 }], []);
    expect(sources).toHaveLength(1);
    clock.now = 2;
    tactical.sync([{ ...rescueTarget, reviveProgress: 120 / 180 }], []);
    expect(sources).toHaveLength(2);
    tactical.reset();
    expect(sources[1].stop).toHaveBeenCalledOnce();
    audio.setMasterVolume(0);
    expect(audio.play('control_warn')).toBe(false);
    trace.clear();
  });

  it('honours the shorter rescue range and the normal final channel range', () => {
    const { audio } = audioGraph();
    audio.setLineClear(() => false);
    expect(audio.playWorld('rescue_start', 18, 0, { maxDistM: 18 })).toBe(false);
    expect(audio.playWorld('rescue_start', 16, 0, { maxDistM: 18 })).toBe(true);
    expect(audio.playWorld('exit_latch', 28, 0)).toBe(false);
    expect(audio.playWorld('exit_latch', 22, 0)).toBe(true);
  });

  it('limits repeated distant combat under a warning and keeps local cues', async () => {
    const { audio, clock } = audioGraph();
    await audio.preloadAll();
    expect(audio.play('control_warn')).toBe(true);
    const cast = (x: number) => audio.playWorld('cast_1', x, 0, { local: false });
    expect(cast(18)).toBe(true);
    clock.now = 0.1;
    expect(cast(18)).toBe(false);
    expect(cast(4)).toBe(true);
    clock.now = 0.21;
    expect(cast(18)).toBe(true);
  });
});
