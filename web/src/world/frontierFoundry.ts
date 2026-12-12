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
  // Cool inspection lights, a brass turbine boss and ribbed heat exchangers.
  glow.prism(x, h + 0.012, z, r * 0.53, r * 0.53, 0.014, 16, shade(c.coolant, 0.092));
  g.prism(x, h + 0.55, z, r * 0.1, r * 0.065, 0.15, 8, c.copper, c.gold);
  for (const s of [-1, 1]) {
    const a = s * 0.55;
    const panel = (t: number, y: number, dist: number, w: number, height: number, col: typeof c.steel) =>
      g.box(
        x + Math.sin(t) * r * dist,
        y * h,
        z + Math.cos(t) * r * dist,
        w * r,
        h * height,
        0.18,
        col,
        col,
        { yaw: t }
      );
    panel(a, 0.16, 0.92, 0.43, 0.42, c.hose);
    for (let j = 0; j < 4; j++) panel(a, 0.19 + j * 0.09, 0.949, 0.38, 0.042, c.conduit);
    panel(a, 0.55, 0.95, 0.42, 0.05, c.gilt);
    for (const t of [0.8, 1.29]) {
      const u = x + Math.sin(s * t) * r * 0.944;
      const v = z + Math.cos(s * t) * r * 0.944;
      g.prism(u, 0.19 * h, v, 0.16, 0.16, h * 0.54, 6, c.copper);
      g.prism(u, 0.42 * h, v, 0.21, 0.21, 0.3, 6, c.steel, c.gold);
    }
  }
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
  // A bank of hot slag collects along the lip, broken by veins of liquid metal.
  const level = h * 0.93;
  glow.prism(x, level, z, r * 0.7, r * 0.71, 0.045, 12, shade(c.fire, 0.62));
  rim(g, x, level, z, r * 0.87, r * 0.19, 0.32, c.steel, 12);
  const hot = (i: number, radius: number, swirl: number) => {
    const angle = (tau * i) / 24 + swirl + z;
    return [x + r * Math.sin(angle) * radius, level + 0.061, z + r * Math.cos(angle) * radius];
  };
  const edge = (i: number) =>
    hot(i, 0.37 + 0.085 * Math.sin((i * tau) / 8) + 0.033 * Math.cos((i * tau) / 3), 0.33);
  for (let i = 0; i < 24; i++) {
    const a = edge(i),
      b = edge(i + 1);
    glow.tri(x, level + 0.15, z, a[0], a[1], a[2], b[0], b[1], b[2], c.gold, x, 0, z);
    if (i % 4 !== 0) {
      g.quad(
        hot(i, 0.51 + 0.07 * Math.sin(i), 0.12),
        hot(i + 0.88, 0.54, 0.12),
        hot(i + 0.88, 0.68, 0),
        hot(i, 0.68, 0),
        i % 2 ? c.rust : c.oxide,
        x,
        0,
        z
      );
    }
  }
  // A raised runner pours into the pot. Keep the feed assembly inside the collision circle.
  const tap = level + r * 0.54;
  const lip = z - r * 0.32;
  g.box(x, level - 0.2, z - r * 0.73, r * 0.72, tap - level + 0.32, r * 0.38, c.hose, c.copper);
  for (const s of [-1, 1]) {
    const u = x + s * r * 0.25;
    g.box(u, tap - 0.21, z - r * 0.61, r * 0.16, 0.57, r * 0.66, c.steel, c.brass);
    g.prism(u, tap + 0.36, z - r * 0.74, 0.15, 0.13, 0.14, 6, c.stone);
    // Bronze side lugs and hinge pins for lifting the vat.
    const v = x + s * r * 0.82;
    g.box(v, h * 0.62, z, r * 0.33, h * 0.54, r * 0.4, c.copper, c.gold, { taper: 0.72 });
    g.prism(v, h * 1.16, z, r * 0.105, r * 0.105, 0.19, 8, c.hose, c.stone);
    g.box(v, h * 0.81, z + r * 0.21, r * 0.12, 0.68, 0.16, c.steel);
  }
  glow.box(x, tap, z - r * 0.59, r * 0.36, 0.15, r * 0.58, c.fire, c.gold);
  // Adjacent sections share the same ring as the flow bends over the lip.
  const stream = (i: number, section: number) => {
    const angle = (i * tau) / 8;
    const radius = r * [0.16, 0.135, 0.085][section];
    const dy = radius * Math.cos(angle);
    return [
      x + radius * Math.sin(angle),
      [tap + 0.07 + dy, tap - 0.26 + dy * 0.53, level][section],
      [lip - 0.18, lip + 0.31 + dy * 0.85, z + dy][section],
    ];
  };
  for (let i = 0; i < 8; i++) {
    for (const j of [0, 1]) {
      glow.quad(
        stream(i, j),
        stream(i + 1, j),
        stream(i + 1, j + 1),
        stream(i, j + 1),
        j ? c.glass : c.gold,
        x,
        tap - 0.26,
        lip + 0.31
      );
    }
  }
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
  for (const p of map.pillars) {
    if (p.kind !== 'urn') continue;
    const { x, z, radius: r, height: h } = p;
    // Handwheel above the steam vent. The stem connects to the cap.
    g.prism(x, h, z, 0.16, 0.16, 0.49, 6, c.copper, c.gold);
    rim(g, x, h + 0.29, z, r * 0.43, 0.13, 0.15, c.clay, 10);
    for (let i = 0; i < 3; i++) {
      g.box(x, h + 0.33, z, r * 0.78, 0.095, 0.11, c.clay, c.saffron, { yaw: (i * tau) / 6 });
    }
    for (const s of [-1, 1]) {
      const u = x + s * r * 0.63;
      g.prism(u, 0.2 * h, z + r * 0.63, 0.13, 0.13, 0.59 * h, 6, c.brass, c.gold);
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
      at(a + 0.37, 0.58, 0.04),
      at(a + 0.69, 0.58, 0.19),
      at(a + 0.71, 0.622, 0.22),
      at(a + 0.39, 0.622, 0.07),
      i % 3 === 0 ? c.gold : c.rail,
      0,
      -1,
      0
    );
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
