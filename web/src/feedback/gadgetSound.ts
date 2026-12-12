import { EV, GADGET_KIND, type GadgetSnapshot, type SimEvent } from '../sim/types';
import type { GadgetCue } from './sfxMix';

/** SPEC-0026 AC-2. A zone slot can be reused. Match the live placement before panning a cue. */
export function gadgetSound(
  event: Pick<SimEvent, 'type' | 'actor' | 'value' | 'value2' | 'x' | 'z'>,
  zones: readonly GadgetSnapshot[],
  team: number,
  visible: (x: number, z: number, radius: number, kind: number) => boolean,
): { cue: GadgetCue; x: number; z: number } | undefined {
  if (event.type !== EV.GADGET || (event.value !== GADGET_KIND.FLARE && event.value !== GADGET_KIND.SMOKE)) return;
  // The WASM event bridge replaces (0, 0) with the caster position. Zone coordinates remain exact.
  const zone = zones.find(g => g.id === event.value2 && g.owner === event.actor && g.kind === event.value &&
    g.ticksLeft > 0 && ((g.x === event.x && g.z === event.z) || (g.x === 0 && g.z === 0)));
  if (!zone || (zone.team !== team && !visible(zone.x, zone.z, zone.radius, zone.kind))) return;
  return { cue: zone.kind === GADGET_KIND.FLARE ? 'gadget_flare' : 'gadget_smoke', x: zone.x, z: zone.z };
}

/** Short spark and rising chime for flare, longer filtered hiss for smoke. */
export function fillGadgetSound(samples: Float32Array, rate: number, cue: GadgetCue): void {
  const flare = cue === 'gadget_flare';
  const smoothing = 1 - Math.exp(-2 * Math.PI * 1700 / rate);
  let seed = 41;
  let filtered = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    filtered += smoothing * (noise - filtered);
    const envelope = Math.min(1, t / (flare ? 0.002 : 0.024), (samples.length - i - 1) / (rate * 0.05));
    samples[i] = envelope * (flare
      ? 0.38 * noise * Math.exp(-80 * t) + 0.16 * Math.sin(2 * Math.PI * (880 * t + 320 * t * t)) * Math.exp(-9 * t)
      : 0.65 * filtered * Math.exp(-3.6 * t));
  }
}
