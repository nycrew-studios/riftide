/**
 * Audits Rupture Valley's full GDD seat plan (web/maps/rupture_valley.spawnplan.json) beyond what
 * check_map.ts can see today (it only knows the 5-squad engine export):
 *   - zero line of sight between any two Solo pads and between any two Trio yards;
 *   - minimum spacing between Solo pads and between Trio squads;
 *   - walking distance (8-connected 0.5 m grid, walls/pillars inflated by the largest pushbox) from every
 *     spawn to the nearest seam, and from every seam to the Boss Sanctum;
 *   - pockets of walkable floor the inflated BFS cannot reach.
 *
 *   cd web && npx tsx tools/audit_rupture_valley.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ArenaJson } from './compile_map';
import { isLineOfSightBlocked } from './mapSquadChecks';
import type { CompiledVisualManifest } from '../src/world/mapTypes';
import type { SpawnPlan } from './gen_rupture_valley';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arena = JSON.parse(fs.readFileSync(path.join(webRoot, 'public/maps/rupture_valley.arena.json'), 'utf8')) as ArenaJson;
const visual = JSON.parse(fs.readFileSync(path.join(webRoot, 'public/maps/rupture_valley.visual.json'), 'utf8')) as CompiledVisualManifest;
const plan = JSON.parse(fs.readFileSync(path.join(webRoot, 'maps/rupture_valley.spawnplan.json'), 'utf8')) as SpawnPlan;

const PUSH = 0.595; // bellwarden, the largest pushbox (check_map.ts)
const CELL = 0.5;
const { minX, maxX, minZ, maxZ } = visual.bounds;
const cols = Math.ceil((maxX - minX) / CELL);
const rows = Math.ceil((maxZ - minZ) / CELL);

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax, vz = bz - az;
  const l = vx * vx + vz * vz;
  const t = l <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

const walk = new Uint8Array(cols * rows);
for (const r of visual.rooms) {
  for (let iz = Math.floor((r.minZ - minZ) / CELL); iz < Math.ceil((r.maxZ - minZ) / CELL); iz++) {
    for (let ix = Math.floor((r.minX - minX) / CELL); ix < Math.ceil((r.maxX - minX) / CELL); ix++) {
      const x = minX + (ix + 0.5) * CELL, z = minZ + (iz + 0.5) * CELL;
      if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
      walk[iz * cols + ix] = 1;
    }
  }
}
for (const w of arena.walls) {
  const [[ax, az], [bx, bz]] = w.points;
  const pad = w.radius + PUSH;
  for (let iz = Math.max(0, Math.floor((Math.min(az, bz) - pad - minZ) / CELL)); iz <= Math.min(rows - 1, Math.ceil((Math.max(az, bz) + pad - minZ) / CELL)); iz++) {
    for (let ix = Math.max(0, Math.floor((Math.min(ax, bx) - pad - minX) / CELL)); ix <= Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + pad - minX) / CELL)); ix++) {
      if (segDist(minX + (ix + 0.5) * CELL, minZ + (iz + 0.5) * CELL, ax, az, bx, bz) < pad) walk[iz * cols + ix] = 0;
    }
  }
}
for (const p of arena.pillars) {
  const pad = p.radius + PUSH;
  for (let iz = Math.floor((p.z - pad - minZ) / CELL); iz <= Math.ceil((p.z + pad - minZ) / CELL); iz++) {
    for (let ix = Math.floor((p.x - pad - minX) / CELL); ix <= Math.ceil((p.x + pad - minX) / CELL); ix++) {
      if (Math.hypot(minX + (ix + 0.5) * CELL - p.x, minZ + (iz + 0.5) * CELL - p.z) < pad) walk[iz * cols + ix] = 0;
    }
  }
}
const cellOf = (x: number, z: number) => Math.floor((z - minZ) / CELL) * cols + Math.floor((x - minX) / CELL);

/** Dijkstra-lite (octile, integer costs 10/14) from a set of sources; returns metres per cell. */
function distanceField(sources: Array<{ x: number; z: number }>): Float32Array {
  const d = new Int32Array(cols * rows).fill(0x7fffffff);
  const buckets: number[][] = [];
  for (const s of sources) { const c = cellOf(s.x, s.z); d[c] = 0; (buckets[0] ??= []).push(c); }
  const steps = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
  for (let cost = 0; cost < buckets.length; cost++) {
    const b = buckets[cost];
    if (!b) continue;
    for (const c of b) {
      if (d[c] !== cost) continue;
      const cx = c % cols, cz = (c - cx) / cols;
      for (const [dx, dz, w] of steps) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
        const n = nz * cols + nx;
        if (!walk[n] || (dx && dz && (!walk[cz * cols + nx] || !walk[nz * cols + cx]))) continue;
        if (cost + w < d[n]) { d[n] = cost + w; (buckets[cost + w] ??= []).push(n); }
      }
    }
  }
  const out = new Float32Array(cols * rows);
  for (let i = 0; i < d.length; i++) out[i] = d[i] === 0x7fffffff ? Infinity : (d[i] / 10) * CELL;
  return out;
}

const errors: string[] = [];
const seams = arena.raid.seams;
const seamField = distanceField(seams);

// Unreachable pockets (from the seams: every seam must reach every walkable cell).
let pockets = 0;
const pocketSamples: string[] = [];
for (let i = 0; i < walk.length; i++) {
  if (walk[i] && !Number.isFinite(seamField[i])) {
    pockets++;
    if (pocketSamples.length < 6) pocketSamples.push(`(${(minX + ((i % cols) + 0.5) * CELL).toFixed(1)}, ${(minZ + (Math.floor(i / cols) + 0.5) * CELL).toFixed(1)})`);
  }
}

// LOS + spacing between pads.
const solo = plan.camps.flatMap((c) => c.soloPads.map((p, k) => ({ ...p, tag: `${c.id}/${k ? 'R' : 'L'}` })));
const trio = plan.camps.map((c) => ({ ...c.trioSeats[0], seats: c.trioSeats, tag: c.id }));
let soloMin = Infinity, trioMin = Infinity, soloLos = 0, trioLos = 0;
for (let i = 0; i < solo.length; i++) {
  for (let j = i + 1; j < solo.length; j++) {
    soloMin = Math.min(soloMin, Math.hypot(solo[i].x - solo[j].x, solo[i].z - solo[j].z));
    if (!isLineOfSightBlocked(solo[i].x, solo[i].z, solo[j].x, solo[j].z, arena)) { soloLos++; errors.push(`Solo LOS ${solo[i].tag} <-> ${solo[j].tag}`); }
  }
}
for (let i = 0; i < trio.length; i++) {
  for (let j = i + 1; j < trio.length; j++) {
    for (const a of trio[i].seats) for (const b of trio[j].seats) {
      trioMin = Math.min(trioMin, Math.hypot(a.x - b.x, a.z - b.z));
      if (!isLineOfSightBlocked(a.x, a.z, b.x, b.z, arena)) { trioLos++; errors.push(`Trio LOS ${trio[i].tag} <-> ${trio[j].tag}`); }
    }
  }
}

const walkTo = (p: { x: number; z: number }) => seamField[cellOf(p.x, p.z)];
const soloWalk = solo.map(walkTo);
const trioWalk = trio.map(walkTo);
const heart = distanceField([{ x: 0, z: 0 }]);
const fmt = (a: number[]) => `min ${Math.min(...a).toFixed(0)} m · max ${Math.max(...a).toFixed(0)} m · spread ${(Math.max(...a) - Math.min(...a)).toFixed(0)} m`;

console.log('[audit_rupture_valley] Rupture Valley full-plan audit');
console.log(`  Solo pads            : ${solo.length}, min spacing ${soloMin.toFixed(1)} m, LOS pairs ${soloLos}`);
console.log(`  Trio yards           : ${trio.length}, min seat spacing ${trioMin.toFixed(1)} m, LOS pairs ${trioLos}`);
console.log(`  Solo walk -> seam    : ${fmt(soloWalk)}`);
console.log(`  Trio walk -> seam    : ${fmt(trioWalk)}`);
for (const c of plan.camps) console.log(`    ${c.id.padEnd(3)} ${c.name.padEnd(22)} yard ${walkTo(c.trioSeats[0]).toFixed(0).padStart(4)} m  billets ${walkTo(c.soloPads[0]).toFixed(0)} / ${walkTo(c.soloPads[1]).toFixed(0)} m`);
console.log(`  Seam -> Sanctum walk : ${seams.map((s) => `${s.notes} ${heart[cellOf(s.x, s.z)].toFixed(0)} m`).join(' · ')}`);
console.log(`  Unreached floor      : ${pockets} cells of 0.5 m ${pocketSamples.join(' ')}`);
if (soloMin < 14) errors.push(`Solo pads closer than 14 m (${soloMin.toFixed(1)} m)`);
if (Math.min(...soloWalk, ...trioWalk) < 40) errors.push('A spawn is within a 40 m walk of a seam');
if (!Number.isFinite(Math.max(...soloWalk, ...trioWalk))) errors.push('A spawn cannot walk to any seam');
if (errors.length) {
  for (const e of errors.slice(0, 20)) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('[audit_rupture_valley] PASSED');
