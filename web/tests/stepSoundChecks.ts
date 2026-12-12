import { describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/feedback/audio';
import { MAX_VOICES } from '../src/feedback/sfxMix';
import { renderStepSound, type StepSurface } from '../src/feedback/stepSound';

// A short heel strike with midrange boot noise and a bright grit component.
const contact = (rate: number) => Float32Array.from({ length: Math.round(rate * 0.114) }, (_, i) => {
  const t = i / rate;
  const wave = (hz: number) => Math.sin(2 * Math.PI * t * hz);
  return (wave(95) + wave(480) + 0.65 * wave(2100)) * 0.2 * Math.min(1, t / 0.001) * Math.exp(-52 * t);
});
const energy = (samples: Float32Array) => samples.reduce((sum, s) => sum + s * s, 0);
const peak = (samples: Float32Array) => samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);

describe('SPEC-0021 AC-83 · local footstep materials', () => {
  it.each([44100, 48000])('preserves the original step and limits material energy at %i Hz', rate => {
    const original = contact(rate);
    const versions: Float32Array[] = [original];
    expect(renderStepSound(original, rate, 'stone')).toBe(original);
    for (const surface of ['wood', 'meadow', 'iron'] as const) {
      const samples = renderStepSound(original, rate, surface);
      expect(samples.length).toBe(original.length);
      expect(samples.every(Number.isFinite)).toBe(true);
      expect(samples.at(-1)).toBeCloseTo(0, 6);
      expect(peak(samples)).toBeLessThanOrEqual(peak(original) + 1e-6);
      expect(energy(samples) / energy(original)).toBeGreaterThan(0.5);
      expect(energy(samples) / energy(original)).toBeLessThanOrEqual(1.00001);
      for (const other of versions) {
        expect(energy(samples.map((s, i) => s - other[i]))).toBeGreaterThan(energy(original) * 0.02);
      }
      const repeat = renderStepSound(original, rate, surface);
      expect(samples.every((s, i) => s === repeat[i])).toBe(true);
      versions.push(samples);
    }
    expect(original).toEqual(contact(rate));
  });

  it('shares the 45 ms guard and priority limits while reusing one source buffer per material', async () => {
    let now = 1;
    const played: unknown[] = [];
    const buffer = (pcm: Float32Array, sampleRate: number) => ({
      length: pcm.length, sampleRate, getChannelData: () => pcm,
    });
    const original = buffer(contact(48000), 48000);
    const create = vi.fn((channels: number, length: number, rate: number) => buffer(new Float32Array(channels * length), rate));
    const param = () => ({
      value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {},
    });
    class Context {
      get currentTime() { return now; }
      state = 'running';
      createBuffer = create;
      async decodeAudioData() { return original; }
      createGain() { return { gain: param(), connect() {} }; }
      createBiquadFilter() { return { frequency: param(), gain: param(), Q: param(), connect() {} }; }
      createDynamicsCompressor() {
        return { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect() {} };
      }
      createBufferSource() {
        return { playbackRate: param(), buffer: null, connect() {}, start() { played.push(this.buffer); }, stop() {} };
      }
      async close() {}
    }
    vi.stubGlobal('window', { AudioContext: Context });
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    const audio = new AudioEngine();
    const step = (surface: StepSurface) => audio.play('footstep_stone', { surface, volume: 0.28 });
    try {
      await audio.unlock();
      const loaded = audio.getLoadedCount();
      expect(step('wood')).toBe(true);
      expect(played[0]).not.toBe(original);
      now += 0.044;
      expect(step('iron')).toBe(false);
      now += 0.002;
      expect(step('iron')).toBe(true);
      expect(played[1]).not.toBe(played[0]);
      now += 0.05;
      expect(step('wood')).toBe(true);
      expect(played[2]).toBe(played[0]);
      now += 0.05;
      expect(audio.playWorld('footstep_stone', 0, 1, { occluded: true, volume: 0.45 })).toBe(true);
      expect(played[3]).toBe(original);
      now += 0.05;
      expect(step('stone')).toBe(true);
      expect(played[4]).toBe(original);
      // Keep all mock voices active. Priority sounds can replace steps, never the reverse.
      for (let i = 0; i < MAX_VOICES; i++) {
        now += 0.05;
        expect(audio.play('boss_roar')).toBe(true);
      }
      expect(step('meadow')).toBe(false);
      expect(played).toHaveLength(5 + MAX_VOICES);
      expect(create).toHaveBeenCalledTimes(2);
      expect(create).toHaveBeenCalledWith(1, original.length, original.sampleRate);
      expect(audio.getLoadedCount()).toBe(loaded);
    } finally {
      audio.dispose();
      vi.unstubAllGlobals();
    }
  });
});
