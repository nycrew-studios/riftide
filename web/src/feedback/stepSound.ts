export type StepSurface = 'stone' | 'wood' | 'iron' | 'meadow';

/**
 * SPEC-0021 AC-83. Keep the recorded heel and the timing of the original mono
 * step. Render the material into the same voice, once per surface per context.
 */
export function renderStepSound(stone: Float32Array, rate: number, surface: StepSurface): Float32Array {
  if (surface === 'stone') return stone;
  const out = new Float32Array(stone.length);
  let peak = 0, energy = 0;
  for (const v of stone) {
    peak = Math.max(peak, Math.abs(v));
    energy += v * v;
  }
  if (!peak) return out;

  const tau = 2 * Math.PI;
  const smooth = (hz: number) => 1 - Math.exp(-tau * hz / rate);
  const sole = smooth(surface === 'wood' ? 850 : 390);
  const high = smooth(2700), low = smooth(980);
  let body = 0, air = 0, leaf = 0, seed = 41;
  let outPeak = 0, outEnergy = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const onset = Math.min(1, t / 0.002);
    const tail = Math.min(1, (out.length - 1 - i) / (rate * 0.012));
    body += sole * (stone[i] - body);
    let v: number;
    if (surface === 'meadow') {
      // Dampen the grit and leave a short brushing sound after the contact.
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      air += high * (noise - air);
      leaf += low * (noise - leaf);
      v = body + peak * 0.47 * (air - leaf) * Math.min(1, t / 0.018) * Math.exp(-21 * t);
    } else if (surface === 'wood') {
      const plank = Math.sin(tau * 230 * t) + 0.47 * Math.sin(tau * 410 * t);
      v = body + peak * 0.29 * onset * plank * Math.exp(-55 * t);
    } else {
      // Short inharmonic partials keep the plate sound below the combat cues.
      const ring = Math.sin(tau * 970 * t) + 0.55 * Math.sin(tau * 1520 * t);
      v = stone[i] + peak * 0.19 * onset * ring * Math.exp(-34 * t);
    }
    out[i] = v * tail;
    outEnergy += out[i] * out[i];
    outPeak = Math.max(outPeak, Math.abs(out[i]));
  }
  // Match the recording's energy without increasing its peak.
  if (outEnergy > 0) {
    const gain = Math.min(Math.sqrt(energy / outEnergy), peak / outPeak);
    for (let i = 0; i < out.length; i++) out[i] *= gain;
  }
  return out;
}
