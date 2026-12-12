import type { RescueCue } from './sfxMix';

// SPEC-0026. Rescue uses a high register. Exit uses a lower register.
// A falling interval signals interruption. Only the success chord plays simultaneously.
const notesByCue: Record<RescueCue, number[]> = {
  revive_stone: [783.99, 1046.5, 1318.51],
  revive_stranger: [329.63, 392, 329.63],
  revive_start: [523.25, 783.99],
  revive_success: [523.25, 659.25, 783.99],
  revive_pulse: [659.25],
  revive_cancel: [523.25, 349.23],
  exit_start: [196, 293.66],
  exit_pulse: [246.94],
  exit_cancel: [196, 130.81],
};

export function fillRescueSound(samples: Float32Array, rate: number, cue: RescueCue): void {
  const chord = cue === 'revive_success';
  const notes = notesByCue[cue];
  for (let i = 0; i < samples.length; i++) {
    let value = 0;
    for (let n = 0; n < notes.length; n++) {
      const t = i / rate - (chord ? 0 : n * 0.12);
      if (t < 0) continue;
      const envelope = Math.min(1, t / 0.008) * Math.exp(-t * (chord ? 7 : 12));
      value += Math.sin(2 * Math.PI * notes[n] * t) * envelope;
    }
    samples[i] = value * (chord ? 0.13 : 0.25) * Math.min(1, (samples.length - i - 1) / (rate * 0.04));
  }
}
