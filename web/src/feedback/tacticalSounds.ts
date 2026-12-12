// SPEC-0036. Each cue uses one cached mono buffer, one spatial filter and one voice.
// Durations and offsets are in seconds. All noise comes from a local, repeatable seed.
class Foley {
  private seed = 0x14273;
  private samples: Float32Array;
  private readonly rate: number;
  private end = 0;

  constructor(rate: number) {
    this.rate = rate;
    this.samples = new Float32Array(Math.ceil(rate * 0.5));
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // Excite a band-pass filter with air or friction. Vary the pressure every 8–25 ms.
  // Normalize the noise energy across bandwidths so narrow resonances still carry.
  band(at: number, length: number, hz: number, q: number, gain: number, attack: number, breath = false): void {
    const start = Math.round(at * this.rate);
    const size = Math.round(length * this.rate);
    this.end = Math.max(this.end, start + size);
    if (this.end > this.samples.length) {
      const longer = new Float32Array(Math.max(this.end, this.samples.length * 2));
      longer.set(this.samples);
      this.samples = longer;
    }
    const w = 2 * Math.PI * Math.min(hz / this.rate, 0.45);
    const alpha = Math.sin(w) / (2 * q);
    const a = 2 * Math.cos(w) / (1 + alpha);
    const b = (1 - alpha) / (1 + alpha);
    const drive = Math.sqrt(alpha / (1 + alpha)) * gain;
    const rise = Math.max(1, Math.round(attack * this.rate));
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    let pressure = 1, slope = 0, left = 0;
    for (let i = 0; i < size; i++) {
      if (left === 0) {
        left = Math.ceil((0.008 + this.random() * 0.017) * this.rate);
        slope = (1 + (this.random() - 0.5) * (breath ? 0.32 : 0.9) - pressure) / left;
      }
      left--;
      pressure += slope;
      const x = this.random() * 2 - 1;
      const y = drive * (x - x2) + a * y1 - b * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      const envelope = i < rise ? i / rise : (size - 1 - i) / (size - rise);
      const shape = breath ? envelope * envelope * (3 - 2 * envelope) : envelope * envelope;
      this.samples[start + i] += y * pressure * shape;
    }
  }

  // Air through the throat and mouth. Overlap adjacent vowel resonances as the jaw opens.
  breath(at: number, length: number, hz: number, q: number, gain: number, attack: number): void {
    this.band(at, length, hz, q, gain, attack, true);
  }

  // A short impact excites several inharmonic modes. Higher modes die away first.
  strike(at: number, hz: number, length: number, gain: number): void {
    this.band(at, 0.024, hz * 4.8, 0.75, gain * 0.65, 0.001);
    this.band(at, length, hz, 14, gain, 0.004);
    this.band(at + 0.001, length * 0.66, hz * 1.63, 18, gain * 0.65, 0.002);
    this.band(at, length * 0.39, hz * 2.74, 12, gain * 0.42, 0.001);
  }

  bolt(at: number, gain: number): void {
    this.strike(at, 654, 0.088, gain);
    this.band(at, 0.16, 2123, 148, gain * 0.48, 0.002);
    this.band(at, 0.102, 3562, 90, gain * 0.26, 0.001);
    this.strike(at + 0.023, 358, 0.105, gain * 0.55);
  }

  // Short, uneven bursts give cloth folds and burning sparks separate edges.
  scatter(at: number, span: number, count: number, hz: number, gain: number): void {
    for (let i = 0; i < count; i++) {
      const t = (i + this.random()) / count;
      this.band(at + span * t, 0.009 + this.random() * 0.027, hz * (0.6 + this.random()),
        1.4, gain * (1 - t * 0.7) * (0.35 + this.random()), 0.001);
    }
  }

  finish(ctx: AudioContext, peak: number): AudioBuffer {
    // Add two quiet early reflections to the dry signal.
    const near = Math.round(this.rate * 0.013);
    const far = Math.round(this.rate * 0.031);
    const buffer = ctx.createBuffer(1, this.end + far, this.rate);
    const output = buffer.getChannelData(0);
    for (let i = 0; i < this.end; i++) {
      const dry = this.samples[i];
      output[i] += dry;
      output[i + near] += 0.17 * dry;
      output[i + far] -= 0.085 * dry;
    }
    let max = 0;
    for (const value of output) max = Math.max(max, Math.abs(value));
    const scale = peak / Math.max(max, 0.001);
    for (let i = 0; i < output.length; i++) output[i] *= scale;
    return buffer;
  }
}

// Each recipe returns its peak before the world mix. Leave headroom for simultaneous actors.
const sounds = {
  rescue_start(f: Foley) {
    f.band(0, 0.19, 580, 1, 0.8, 0.023);
    f.scatter(0, 0.16, 13, 2200, 0.55);
    f.band(0.085, 0.26, 1250, 1.3, 0.7, 0.082);
    f.strike(0.19, 184, 0.14, 0.65);
    return 0.64;
  },
  rescue_breath(f: Foley, exhale: boolean) {
    // The inhale draws air through a narrow opening. The open exhale has a lower resonance.
    if (exhale) {
      f.breath(0, 0.445, 475, 5, 0.95, 0.073);
      f.breath(0.022, 0.34, 1220, 6, 0.48, 0.095);
      f.breath(0.067, 0.37, 362, 7, 0.75, 0.138);
      f.breath(0.015, 0.36, 2810, 3, 0.16, 0.041);
    } else {
      f.breath(0, 0.31, 635, 6, 0.65, 0.108);
      f.breath(0.01, 0.39, 1360, 6, 0.57, 0.185);
      f.breath(0.058, 0.35, 910, 7, 0.83, 0.18);
      f.breath(0.095, 0.29, 2600, 3.2, 0.22, 0.12);
    }
    return 0.41;
  },
  rescue_cut(f: Foley) {
    f.band(0, 0.085, 1800, 0.9, 0.86, 0.034);
    f.scatter(0.012, 0.055, 7, 3200, 0.66);
    f.strike(0.057, 265, 0.125, 1);
    return 0.67;
  },
  rescue_gasp(f: Foley) {
    f.breath(0, 0.16, 1060, 5, 0.85, 0.018);
    f.breath(0.024, 0.32, 1820, 4, 0.57, 0.072);
    f.breath(0.035, 0.39, 790, 5, 1, 0.105);
    f.breath(0.17, 0.46, 475, 3.7, 0.92, 0.095);
    f.breath(0.23, 0.35, 1260, 2, 0.33, 0.056);
    return 0.69;
  },
  exit_latch(f: Foley) {
    f.strike(0, 540, 0.11, 0.68);
    f.band(0.016, 0.18, 960, 1.5, 0.42, 0.061);
    f.scatter(0.028, 0.09, 6, 3460, 0.48);
    f.strike(0.145, 193, 0.27, 1);
    f.bolt(0.16, 0.66);
    return 0.75;
  },
  exit_tick(f: Foley) {
    f.bolt(0, 1);
    return 0.62;
  },
  exit_cut(f: Foley) {
    f.bolt(0, 0.85);
    f.strike(0.065, 475, 0.12, 0.85);
    f.strike(0.17, 316, 0.13, 0.56);
    return 0.71;
  },
  exit_close(f: Foley) {
    f.band(0, 0.32, 330, 0.9, 0.6, 0.115);
    f.strike(0.126, 113, 0.56, 1);
    f.strike(0.132, 274, 0.36, 0.76);
    f.strike(0.206, 630, 0.175, 0.37);
    f.scatter(0.16, 0.25, 11, 1800, 0.26);
    return 0.82;
  },
  deploy_smoke(f: Foley) {
    f.strike(0, 144, 0.19, 1);
    f.band(0.012, 0.71, 710, 0.85, 0.82, 0.074);
    f.band(0.015, 0.59, 3110, 0.7, 0.48, 0.036);
    return 0.71;
  },
  deploy_flare(f: Foley) {
    f.band(0, 0.12, 2400, 1, 0.72, 0.046);
    f.band(0.052, 0.48, 1310, 0.8, 0.48, 0.06);
    f.scatter(0.045, 0.55, 31, 4480, 1.15);
    return 0.78;
  },
  control_warn(f: Foley) {
    f.strike(0, 205, 0.14, 0.83);
    f.strike(0.002, 680, 0.085, 0.45);
    f.strike(0.113, 163, 0.26, 1.3);
    f.strike(0.115, 470, 0.135, 0.78);
    return 0.88;
  },
};

export type TacticalCue = keyof typeof sounds;

export function isTacticalCue(id: string): id is TacticalCue {
  return Object.hasOwn(sounds, id);
}

export function synthesizeCue(ctx: AudioContext, id: TacticalCue, exhale = false): AudioBuffer {
  const foley = new Foley(ctx.sampleRate);
  const peak = sounds[id](foley, exhale);
  return foley.finish(ctx, peak);
}
