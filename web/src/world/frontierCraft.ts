import * as THREE from 'three';
import type { GeoBuilder } from './hollow/hollowGeo';
import { rgb, shade, type RGB } from './hollow/hollowPalette';
import palette from './palette_frontier.json';

const swatches = Object.entries(palette.colors).map(([name, hex]) => [name, rgb(hex)]);
export const paint = Object.fromEntries(swatches) as Record<keyof typeof palette.colors, RGB>;
export const tau = Math.PI * 2;
type V = [number, number, number];

/** A tapered spar, cable or pipe between arbitrary endpoints. */
export function spar(g: GeoBuilder, a: V, b: V, r: number, color: RGB, tip = r, sides = 6) {
  const start = new THREE.Vector3(...a),
    end = new THREE.Vector3(...b);
  const axis = end.clone().sub(start).normalize();
  const ref = Math.abs(axis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = axis.clone().cross(ref).normalize(),
    v = axis.clone().cross(u);
  const point = (o: THREE.Vector3, t: number, radius: number) =>
    o
      .clone()
      .addScaledVector(u, radius * Math.cos(t))
      .addScaledVector(v, radius * Math.sin(t))
      .toArray();
  for (let i = 0; i < sides; i++) {
    const t = (tau * i) / sides,
      next = (tau * (i + 1)) / sides;
    g.quad(
      point(start, t, r),
      point(start, next, r),
      point(end, next, tip),
      point(end, t, tip),
      color,
      a[0],
      a[1],
      a[2]
    );
  }
}

/** A lip with a visible opening. The center stays clear for light, water or a cap. */
export function rim(
  g: GeoBuilder,
  x: number,
  y: number,
  z: number,
  radius: number,
  thickness: number,
  height: number,
  color: RGB,
  sides = 16
) {
  const point = (t: number, r: number, dy: number) => [x + Math.cos(t) * r, y + dy, z + Math.sin(t) * r];
  for (let i = 0; i < sides; i++) {
    const t = (tau * i) / sides,
      b = (tau * (i + 1)) / sides,
      q = radius - thickness;
    const a0 = point(t, radius, height),
      a1 = point(b, radius, height);
    const b0 = point(t, q, height),
      b1 = point(b, q, height);
    g.quad(a0, a1, b1, b0, shade(color, 1.3), x, y, z);
    g.quad(a0, a1, point(b, radius, 0), point(t, radius, 0), color, x, y, z);
    const outside = point((t + b) / 2, radius * 1.1, 0);
    g.quad(b0, b1, point(b, q, 0), point(t, q, 0), shade(color, 0.56), outside[0], y, outside[2]);
  }
}

export function lantern(
  g: GeoBuilder,
  glow: GeoBuilder,
  x: number,
  y: number,
  z: number,
  s: number,
  tint = paint.glass
) {
  g.prism(x, y - 0.62 * s, z, 0.1 * s, 0.43 * s, 0.3 * s, 6, paint.brass);
  glow.prism(x, y - 0.32 * s, z, 0.4 * s, 0.4 * s, 0.65 * s, 6, tint);
  g.prism(x, y + 0.33 * s, z, 0.49 * s, 0.13 * s, 0.39 * s, 6, paint.copper, paint.gold);
  for (let i = 0; i < 6; i += 2) {
    const a = (i * tau) / 6;
    g.box(
      x + Math.cos(a) * 0.4 * s,
      y - 0.33 * s,
      z + Math.sin(a) * 0.4 * s,
      0.067 * s,
      0.67 * s,
      0.067 * s,
      paint.brass
    );
  }
}
