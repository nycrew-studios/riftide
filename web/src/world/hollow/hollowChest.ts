import { GeoBuilder } from './hollowGeo';
import { rgb } from './hollowPalette';

/** Local multipliers over the existing per-instance rarity and search colours. */
export function parishChest() {
  const base = new GeoBuilder();
  const lid = new GeoBuilder();
  const wood = rgb('#e7d4c4');
  const steel = rgb('#635c68');
  const brass = rgb('#fff5dd');
  const recess = rgb('#423444');
  base.box(0, 0, 0, 1.06, 0.44, 0.60, wood, recess);
  base.box(0, 0.02, 0, 1.09, 0.08, 0.63, steel, steel);
  base.box(0, 0.37, 0, 1.09, 0.06, 0.63, steel, wood);
  base.box(0, 0.26, 0.32, 0.18, 0.18, 0.06, brass, brass);
  // The origin is the existing rear hinge. The open lid must show a lined underside.
  lid.box(0, 0, 0.30, 1.10, 0.095, 0.64, steel, steel, { bottom: true });
  lid.box(0, 0.095, 0.30, 1.06, 0.155, 0.61, wood, wood, { taper: 0.78 });
  for (const side of [-1, 1]) {
    const x = side * 0.37;
    base.box(x, 0.014, 0, 0.11, 0.42, 0.65, steel, brass);
    lid.box(x, 0.069, 0.30, 0.115, 0.195, 0.66, steel, steel, { taper: 0.77 });
    lid.box(x, 0.262, 0.30, 0.045, 0.008, 0.46, brass, brass);
  }
  lid.box(0, 0.25, 0.30, 0.245, 0.015, 0.245, steel, steel, { yaw: Math.PI / 4 });
  lid.box(0, 0.265, 0.30, 0.14, 0.012, 0.14, brass, brass, { yaw: Math.PI / 4 });
  return { base: base.build(), lid: lid.build() };
}
