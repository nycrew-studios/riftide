// SPEC-0027. Original mono samples synthesized once per AudioContext. All layers of a cue
// share a single voice, spatial filter and release envelope. No timers or looping nodes.
type Layer = {
  offset: number;
  duration: number;
  from: number;
  to: number;
  gain: number;
  attack: number;
  noise: boolean;
};

function tone(offset: number, duration: number, from: number, to: number, gain: number, attack = 0.005): Layer {
  return { offset, duration, from, to, gain, attack, noise: false };
}

// A band of breath or friction between two low-pass cutoffs.
function air(offset: number, duration: number, low: number, high: number, gain: number, attack: number): Layer {
  return { offset, duration, from: low, to: high, gain, attack, noise: true };
}

const sounds = {
  rescue_start: [air(0, 0.22, 400, 3300, 0.42, 0.018), tone(0.035, 0.29, 260, 392, 0.21, 0.04)],
  rescue_breath: [air(0, 0.36, 300, 1800, 0.49, 0.095), tone(0, 0.38, 196, 220, 0.14, 0.10)],
  rescue_cut: [air(0, 0.12, 800, 4800, 0.4, 0.004), tone(0, 0.16, 415, 110, 0.26)],
  rescue_gasp: [
    air(0, 0.28, 440, 3200, 0.52, 0.06),
    tone(0.025, 0.34, 523, 523, 0.2), tone(0.13, 0.45, 784, 784, 0.19), tone(0.14, 0.4, 1047, 1047, 0.08),
  ],
  exit_latch: [
    tone(0, 0.13, 175, 82, 0.32), air(0, 0.07, 900, 6500, 0.29, 0.002),
    tone(0.085, 0.22, 1175, 1175, 0.18), tone(0.085, 0.18, 1765, 1765, 0.1),
  ],
  exit_tick: [tone(0, 0.105, 1245, 1175, 0.25, 0.002), tone(0.005, 0.15, 587, 587, 0.17)],
  exit_cut: [tone(0, 0.09, 880, 659, 0.24), tone(0.09, 0.17, 370, 147, 0.32)],
  exit_close: [tone(0, 0.47, 220, 220, 0.23), tone(0, 0.42, 330, 330, 0.15), tone(0.01, 0.3, 554, 554, 0.13)],
  deploy_smoke: [tone(0, 0.12, 160, 60, 0.37), air(0, 0.59, 180, 2400, 0.58, 0.035)],
  deploy_flare: [air(0, 0.14, 1800, 7400, 0.32, 0.003), tone(0, 0.32, 510, 1680, 0.22), tone(0.19, 0.2, 1670, 1850, 0.11)],
  control_warn: [
    tone(0, 0.095, 660, 932, 0.29), tone(0, 0.085, 330, 466, 0.16),
    tone(0.1, 0.13, 932, 988, 0.3), tone(0.1, 0.13, 466, 494, 0.17),
  ],
};

export type TacticalCue = keyof typeof sounds;

export function isTacticalCue(id: string): id is TacticalCue {
  return Object.hasOwn(sounds, id);
}

export function synthesizeCue(ctx: AudioContext, id: TacticalCue): AudioBuffer {
  const rate = ctx.sampleRate;
  const layers = sounds[id];
  const seconds = Math.max(...layers.map((l) => l.offset + l.duration));
  const buffer = ctx.createBuffer(1, Math.ceil(seconds * rate), rate);
  const samples = buffer.getChannelData(0);
  let seed = 0x14273;
  for (const l of layers) {
    const start = Math.floor(l.offset * rate);
    const length = Math.floor(l.duration * rate);
    const low = 1 - Math.exp(-2 * Math.PI * l.from / rate);
    const high = 1 - Math.exp(-2 * Math.PI * l.to / rate);
    let slow = 0;
    let fast = 0;
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const envelope = t < l.attack ? t / l.attack : ((l.duration - t) / (l.duration - l.attack)) ** 2;
      let sample: number;
      if (l.noise) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const white = seed / 2147483648 - 1;
        slow += low * (white - slow);
        fast += high * (white - fast);
        sample = fast - slow;
      } else {
        phase += 2 * Math.PI * (l.from + (l.to - l.from) * i / length) / rate;
        sample = Math.sin(phase);
      }
      samples[start + i] += sample * envelope * l.gain;
    }
  }
  return buffer;
}
