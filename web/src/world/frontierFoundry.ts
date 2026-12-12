import * as THREE from 'three';
import type { CompiledPillar, CompiledVisualManifest } from './mapTypes';
import { GeoBuilder } from './hollow/hollowGeo';
import { shade } from './hollow/hollowPalette';
import { paint as c, rim, spar, tau } from './frontierCraft';

/** Radial impeller, service railing and pressure vessel. */
export function silo(g: GeoBuilder, glow: GeoBuilder, p: CompiledPillar) {
  const { x, z, radius: r, height: h } = p;
  const body = x > 0 ? c.banner : c.steel;
  const ring = (level: number, thickness: number, width: number, col: typeof c.steel) =>
    rim(g, x, h * level, z, r * 0.99, width, thickness, col);
  g.prism(x, 0, z, r, r * 0.96, 0.49, 16, c.basalt);
  g.prism(x, 0.49, z, r * 0.934, r * 0.934, h * 0.82 - 0.49, 16, body);
  g.prism(x, h * 0.82, z, r * 0.97, r * 0.84, h * 0.18, 16, c.basalt, c.recess);
  ring(0.07, 0.18, 0.4, c.rust);
  ring(0.62, 0.38, 0.42, c.clay);
  ring(0.78, 0.24, 0.36, c.steel);
  rim(g, x, h, z, r * 0.84, 0.3, 0.21, c.steel);
  rim(g, x, h + 0.02, z, r * 0.64, 0.14, 0.11, c.brass);
  for (let i = 0; i < 12; i++) {
    if (i % 2 === 0) continue;
    const t = (tau * i) / 12;
    const u = x + r * 0.92 * Math.sin(t),
      v = z + r * 0.92 * Math.cos(t);
    g.box(u, 0.45, v, 0.32, h * 0.73, 0.36, c.hose, c.steel, { yaw: t });
    glow.box(u + Math.sin(t) * 0.17, h * 0.48, v + Math.cos(t) * 0.17, 0.115, 0.55, 0.08, c.fire, c.fire, {
      yaw: t,
    });
  }
  g.prism(x, h, z, r * 0.19, r * 0.15, 0.46, 10, c.brass, c.copper);
  g.prism(x, h + 0.46, z, r * 0.12, r * 0.1, 0.09, 8, c.steel);
  // Leave a gap in the railing at the ladder.
  for (let i = 1; i <= 15; i++) {
    const at = (i: number): [number, number, number] => [
      x + Math.sin((i * tau) / 16) * r * 0.8,
      h + 0.97,
      z + Math.cos((i * tau) / 16) * r * 0.8,
    ];
    const [u, y, v] = at(i);
    if (i % 2 === 1) g.box(u, h, v, 0.095, 0.98, 0.095, c.brass);
    if (i < 15) spar(g, [u, y, v], at(i + 1), 0.064, c.gold, 0.064, 4);
  }
  for (const s of [-1, 1]) g.box(x + s * 0.48, 0, z + r * 0.96, 0.12, h + 0.64, 0.12, c.gold);
  for (let y = 0.31; y < h + 0.24; y += 0.43) g.box(x, y, z + r * 0.96, 1, 0.075, 0.12, c.steel);
}

/** A jacket around each furnace, with buttresses and vents. */
export function crucible(g: GeoBuilder, glow: GeoBuilder, p: CompiledPillar) {
  const { x, z, radius: r, height: h } = p;
  g.prism(x, 0, z, r, r * 0.93, h * 0.18, 12, c.basalt, c.steel);
  g.prism(x, h * 0.18, z, r * 0.86, r * 0.71, h * 0.75, 12, c.rust, c.recess);
  for (const y of [0.2, 0.64, 0.76, 0.9]) {
    rim(g, x, h * y, z, r * (1 - y * 0.14), 0.6, 0.16, y === 0.76 ? c.copper : c.basalt, 12);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12,
      dx = Math.sin(a),
      dz = Math.cos(a);
    const u = x + dx * r * 0.85,
      v = z + dz * r * 0.85;
    g.box(u, h * 0.14, v, 0.36, h * 0.78, 0.56, c.hose, c.gold, {
      yaw: a,
      taper: 0.92,
      leanX: -dx * 0.32,
      leanZ: -dz * 0.32,
    });
    const t = a + tau / 24;
    glow.box(
      x + Math.sin(t) * r * 0.805,
      h * 0.31,
      z + Math.cos(t) * r * 0.805,
      0.36,
      h * 0.22,
      0.12,
      c.fire,
      c.glass,
      { yaw: t }
    );
  }
  glow.prism(x, h * 0.93, z, r * 0.7, r * 0.71, 0.045, 12, c.fire);
  glow.prism(x, h * 0.93 + 0.05, z, r * 0.5, r * 0.53, 0.01, 12, c.glass);
  rim(g, x, h * 0.93, z, r * 0.87, r * 0.19, 0.32, c.steel, 12);
  for (let i = -2; i <= 2; i++)
    g.box(x + i * r * 0.24, h + 0.025, z, 0.14, 0.13, r * (1.42 - 0.09 * Math.abs(i)), c.basalt);
}

export function foundryWorks(map: CompiledVisualManifest, g: GeoBuilder, glow: GeoBuilder) {
  const silos = map.pillars.filter((p) => p.kind === 'fountain');
  for (const a of silos)
    for (const b of silos) {
      if (a.z !== b.z || a.roomId !== b.roomId || a.x >= b.x) continue;
      // Only span the short service gap above adjacent tanks.
      if (b.x - a.x > a.radius + b.radius + 4) continue;
      for (const s of [-1, 1]) {
        const r = 0.28,
          z = a.z + s * 1.14;
        const left = a.x + a.radius * 0.74,
          right = b.x - b.radius * 0.74;
        const top = a.height + 1.12;
        const col = s > 0 ? c.clay : c.steel;
        for (const x of [left, right]) {
          g.prism(x, a.height - 0.3, z, r, r, 1.7, 8, col);
          g.prism(x, top - 0.58, z, 0.41, 0.41, 0.22, 8, c.hose);
          g.prism(x, top - 0.37, z, 0.36, 0.36, 0.74, 8, c.copper, c.brass);
        }
        spar(g, [left, top, z], [right, top, z], r, col, r, 8);
        for (const x of [left + 0.76, right - 0.76])
          spar(g, [x, top, z], [x + 0.24, top, z], 0.36, c.brass, 0.36, 8);
      }
    }
  // Recessed loading gate rails and lamps flank the exits.
  for (const d of map.doorways) {
    const alongX = d.axis === 'z',
      half = d.width / 2 + 0.42;
    for (const sign of [-1, 1]) {
      const x = d.x + (alongX ? sign * half : 0),
        z = d.z + (alongX ? 0 : sign * half);
      g.box(x, 0, z, 1.04, 3.75, 1.04, c.hose, c.steel);
      for (let i = 0; i < 3; i++) g.box(x, 0.36 + i * 0.48, z, 1.06, 0.2, 1.06, c.brass);
      g.prism(x, 3.75, z, 0.38, 0.32, 0.17, 8, c.steel);
      glow.prism(x, 3.92, z, 0.27, 0.19, 0.32, 6, c.glass);
    }
  }
}

/** Six impellers share one mesh. The two banks turn in opposite directions. */
export function coolingFans(map: CompiledVisualManifest, material: THREE.Material) {
  const silos = map.pillars.filter((p) => p.kind === 'fountain');
  const blades = new GeoBuilder();
  const at = (t: number, r: number, h: number) => [Math.sin(t) * r, h, Math.cos(t) * r];
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    blades.quad(
      at(a, 0.18, 0.12),
      at(a + 0.42, 0.18, 0.22),
      at(a + 0.69, 0.58, 0.19),
      at(a + 0.37, 0.58, 0.04),
      i % 2 ? c.steel : shade(c.steel, 1.5),
      0,
      -1,
      0
    );
  }
  const mesh = new THREE.InstancedMesh(blades.build(), material, silos.length);
  mesh.name = 'ironworks_cooling_fans';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const matrix = new THREE.Matrix4(),
    scale = new THREE.Vector3();
  const update = (elapsed: number) => {
    for (let i = 0; i < silos.length; i++) {
      const p = silos[i];
      const a = elapsed * (i % 2 ? 0.77 : -0.83);
      matrix
        .makeRotationY(a)
        .scale(scale.set(p.radius, 1, p.radius))
        .setPosition(p.x, p.height, p.z);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return {
    mesh,
    update,
    triangles: blades.triangleCount * silos.length,
    dispose() {
      mesh.geometry.dispose();
      mesh.dispose();
    },
  };
}
