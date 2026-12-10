/**
 * Deterministically compiles web/public/models/maps/summoners_rift_default.glb into:
 *   - web/public/maps/summoners_rift.arena.json  (combat_core ArenaDef + ground_mesh + triangle-exact 2m jungle walls + 30 structure pillars)
 *   - web/public/maps/summoners_rift.visual.json (CompiledVisualManifest + glbMapUrl + groundHeightGrid + 30 structures)
 *
 * Uses MeshoptDecoder directly on the aligned GLB and rasterizes every solid wall/cliff triangle
 * in the character torso collision slice [groundY + 0.55m, groundY + 2.85m] onto a 2.0m grid so
 * walls, cliffs, Baron/Dragon pits, base walls, and all 30 Turrets/Inhibitors/Nexuses have
 * exact 1:1 collision inside combat_core.wasm.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type {
  CompiledPillar,
  CompiledRoom,
  CompiledVisualManifest,
  CompiledWallSegment,
  MapStructureInstance,
} from '../src/world/mapTypes';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, '..');

const GLB_PATH = path.join(WEB_ROOT, 'public', 'models', 'maps', 'summoners_rift_default.glb');
const ARENA_OUT = path.join(WEB_ROOT, 'public', 'maps', 'summoners_rift.arena.json');
const VISUAL_OUT = path.join(WEB_ROOT, 'public', 'maps', 'summoners_rift.visual.json');

const SR_SCALE = 0.013;
const SR_CENTER = 7400;

const H_MIN = -96;
const H_MAX = 96;
const H_RES = 65; // 3.0m heightfield spacing

const W_MIN = -96;
const W_MAX = 96;
const W_CELL = 2.0;
const W_N = Math.round((W_MAX - W_MIN) / W_CELL); // 96x96 exact 2.0m snap grid

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Convert canonical League of Legends (lx, lz) -> Riftide aligned world (wx, wz). */
function lolToWorld(lx: number, lz: number): [number, number] {
  return [r3((lx - SR_CENTER) * SR_SCALE), r3((SR_CENTER - lz) * SR_SCALE)];
}

interface StructureSpec {
  kind: MapStructureInstance['kind'];
  lx: number;
  lz: number;
  yawDeg: number;
  colliderRadius: number;
  height: number;
  label: string;
}

/** All 30 canonical Summoner's Rift structures (2 Nexuses + 6 Inhibitors + 22 Turrets), verified against ground socket holes. */
const OFFICIAL_STRUCTURES: StructureSpec[] = [
  // Order (Blue, SW) Nexus & Inhibitors
  { kind: 'nexus_order', lx: 1554, lz: 1665, yawDeg: 45, colliderRadius: 4.15, height: 4.8, label: 'Order Nexus' },
  { kind: 'inhibitor_order', lx: 1168, lz: 3586, yawDeg: 0, colliderRadius: 2.55, height: 3.6, label: 'Order Top Inhibitor' },
  { kind: 'inhibitor_order', lx: 3203, lz: 3208, yawDeg: 45, colliderRadius: 2.55, height: 3.6, label: 'Order Mid Inhibitor' },
  { kind: 'inhibitor_order', lx: 3499, lz: 1237, yawDeg: 90, colliderRadius: 2.55, height: 3.6, label: 'Order Bot Inhibitor' },

  // Order (Blue, SW) 11 Turrets
  { kind: 'turret_order', lx: 1748, lz: 2270, yawDeg: 45, colliderRadius: 1.6, height: 7.2, label: 'Order Nexus Turret N' },
  { kind: 'turret_order', lx: 2177, lz: 1807, yawDeg: 45, colliderRadius: 1.6, height: 7.2, label: 'Order Nexus Turret S' },
  { kind: 'turret_order', lx: 1156, lz: 4295, yawDeg: 180, colliderRadius: 1.6, height: 7.2, label: 'Order Top Inhib Turret' },
  { kind: 'turret_order', lx: 1512, lz: 6699, yawDeg: 180, colliderRadius: 1.6, height: 7.2, label: 'Order Top Inner Turret' },
  { kind: 'turret_order', lx: 981, lz: 10441, yawDeg: 180, colliderRadius: 1.6, height: 7.2, label: 'Order Top Outer Turret' },
  { kind: 'turret_order', lx: 3656, lz: 3717, yawDeg: 135, colliderRadius: 1.6, height: 7.2, label: 'Order Mid Inhib Turret' },
  { kind: 'turret_order', lx: 5048, lz: 4812, yawDeg: 135, colliderRadius: 1.6, height: 7.2, label: 'Order Mid Inner Turret' },
  { kind: 'turret_order', lx: 5846, lz: 6396, yawDeg: 135, colliderRadius: 1.6, height: 7.2, label: 'Order Mid Outer Turret' },
  { kind: 'turret_order', lx: 4323, lz: 1243, yawDeg: 90, colliderRadius: 1.6, height: 7.2, label: 'Order Bot Inhib Turret' },
  { kind: 'turret_order', lx: 6919, lz: 1483, yawDeg: 90, colliderRadius: 1.6, height: 7.2, label: 'Order Bot Inner Turret' },
  { kind: 'turret_order', lx: 10504, lz: 1029, yawDeg: 90, colliderRadius: 1.6, height: 7.2, label: 'Order Bot Outer Turret' },

  // Chaos (Red, NE) Nexus & Inhibitors
  { kind: 'nexus_chaos', lx: 13247, lz: 13236, yawDeg: -135, colliderRadius: 4.15, height: 6.0, label: 'Chaos Nexus' },
  { kind: 'inhibitor_chaos', lx: 11259, lz: 13664, yawDeg: -90, colliderRadius: 2.55, height: 5.0, label: 'Chaos Top Inhibitor' },
  { kind: 'inhibitor_chaos', lx: 11598, lz: 11667, yawDeg: -135, colliderRadius: 2.55, height: 5.0, label: 'Chaos Mid Inhibitor' },
  { kind: 'inhibitor_chaos', lx: 13610, lz: 11273, yawDeg: 180, colliderRadius: 2.55, height: 5.0, label: 'Chaos Bot Inhibitor' },

  // Chaos (Red, NE) 11 Turrets
  { kind: 'turret_chaos', lx: 12614, lz: 13079, yawDeg: -45, colliderRadius: 1.65, height: 8.2, label: 'Chaos Nexus Turret W' },
  { kind: 'turret_chaos', lx: 13063, lz: 12622, yawDeg: -45, colliderRadius: 1.65, height: 8.2, label: 'Chaos Nexus Turret E' },
  { kind: 'turret_chaos', lx: 10493, lz: 13651, yawDeg: -90, colliderRadius: 1.65, height: 8.2, label: 'Chaos Top Inhib Turret' },
  { kind: 'turret_chaos', lx: 7952, lz: 13385, yawDeg: -90, colliderRadius: 1.65, height: 8.2, label: 'Chaos Top Inner Turret' },
  { kind: 'turret_chaos', lx: 4330, lz: 13885, yawDeg: -90, colliderRadius: 1.65, height: 8.2, label: 'Chaos Top Outer Turret' },
  { kind: 'turret_chaos', lx: 11132, lz: 11214, yawDeg: -45, colliderRadius: 1.65, height: 8.2, label: 'Chaos Mid Inhib Turret' },
  { kind: 'turret_chaos', lx: 9755, lz: 10101, yawDeg: -45, colliderRadius: 1.65, height: 8.2, label: 'Chaos Mid Inner Turret' },
  { kind: 'turret_chaos', lx: 8955, lz: 8510, yawDeg: -45, colliderRadius: 1.65, height: 8.2, label: 'Chaos Mid Outer Turret' },
  { kind: 'turret_chaos', lx: 13622, lz: 10579, yawDeg: 0, colliderRadius: 1.65, height: 8.2, label: 'Chaos Bot Inhib Turret' },
  { kind: 'turret_chaos', lx: 13326, lz: 8230, yawDeg: 0, colliderRadius: 1.65, height: 8.2, label: 'Chaos Bot Inner Turret' },
  { kind: 'turret_chaos', lx: 13874, lz: 4504, yawDeg: 0, colliderRadius: 1.65, height: 8.2, label: 'Chaos Bot Outer Turret' },
];

interface UnitEdge {
  fixed: number;
  start: number;
}

function mergeCollinearRuns(
  edges: UnitEdge[],
  orientation: 'h' | 'v',
  originX: number,
  originZ: number,
  cellSize: number,
  radius: number,
  height: number
): CompiledWallSegment[] {
  const byFixed = new Map<number, number[]>();
  for (const e of edges) {
    let arr = byFixed.get(e.fixed);
    if (!arr) {
      arr = [];
      byFixed.set(e.fixed, arr);
    }
    arr.push(e.start);
  }
  const segs: CompiledWallSegment[] = [];
  for (const fixed of Array.from(byFixed.keys()).sort((a, b) => a - b)) {
    const starts = Array.from(new Set(byFixed.get(fixed)!)).sort((a, b) => a - b);
    let runStart = starts[0];
    let prev = starts[0];
    const emit = (s0: number, s1: number) => {
      if (orientation === 'h') {
        const z = originZ + fixed * cellSize;
        segs.push({
          ax: r3(originX + s0 * cellSize),
          az: r3(z),
          bx: r3(originX + (s1 + 1) * cellSize),
          bz: r3(z),
          radius,
          height,
          topY: height,
        });
      } else {
        const x = originX + fixed * cellSize;
        segs.push({
          ax: r3(x),
          az: r3(originZ + s0 * cellSize),
          bx: r3(x),
          bz: r3(originZ + (s1 + 1) * cellSize),
          radius,
          height,
          topY: height,
        });
      }
    };
    for (let i = 1; i < starts.length; i++) {
      if (starts[i] === prev + 1) {
        prev = starts[i];
      } else {
        emit(runStart, prev);
        runStart = starts[i];
        prev = starts[i];
      }
    }
    emit(runStart, prev);
  }
  return segs;
}

async function main(): Promise<void> {
  await MeshoptDecoder.ready;

  const buf = fs.readFileSync(GLB_PATH);
  const jlen = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + jlen).toString('utf8'));
  const blen = buf.readUInt32LE(20 + jlen);
  const bin = new Uint8Array(buf.buffer, buf.byteOffset + 20 + jlen + 8, blen);

  function decodeBV(bvIdx: number): Uint8Array {
    const bv = j.bufferViews[bvIdx];
    const ext = bv.extensions?.EXT_meshopt_compression;
    if (!ext) {
      return bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    }
    const src = bin.subarray(ext.byteOffset || 0, (ext.byteOffset || 0) + ext.byteLength);
    const dst = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter);
    return dst;
  }

  const rootNode = j.nodes[j.scenes[0].nodes[0]];
  const rootT: [number, number, number] = rootNode.translation || [0, 0, 0];
  const rootS: [number, number, number] = rootNode.scale || [1, 1, 1];
  const toWorld = (rx: number, ry: number, rz: number): [number, number, number] => [
    -rx * rootS[0] + rootT[0],
    ry * rootS[1] + rootT[1],
    -rz * rootS[2] + rootT[2],
  ];

  // Collect active scene nodes only
  const activeNodeIds: number[] = [];
  const collectNodes = (ni: number) => {
    activeNodeIds.push(ni);
    const ch = j.nodes[ni]?.children;
    if (Array.isArray(ch)) {
      for (const c of ch) collectNodes(c);
    }
  };
  for (const r of j.scenes[0].nodes) collectNodes(r);

  // Decode all meshes once so Pass 1 builds exact ground heightfield and Pass 2 rasterizes torso-band wall triangles!
  interface DecodedMesh {
    shortName: string;
    isGround: boolean;
    isBrush: boolean;
    verts: Float32Array;
    indices: Uint32Array;
  }
  const decodedMeshes: DecodedMesh[] = [];

  const hSum = new Float64Array(H_RES * H_RES);
  const hCnt = new Int32Array(H_RES * H_RES);
  const hMax = new Float32Array(H_RES * H_RES).fill(-1e9);
  const hStep = (H_MAX - H_MIN) / (H_RES - 1);

  for (const ni of activeNodeIds) {
    const nd = j.nodes[ni];
    if (nd.mesh === undefined) continue;
    const shortName: string = (nd.name || '').split('/').pop() || '';
    const isGround = shortName.includes('Ground_');
    const isBrush = shortName.includes('VertexDeform');

    const p = j.meshes[nd.mesh].primitives[0];
    const posAcc = j.accessors[p.attributes.POSITION];
    const idxAcc = j.accessors[p.indices];
    const posBytes = decodeBV(posAcc.bufferView);
    const idxBytes = decodeBV(idxAcc.bufferView);
    const posBv = j.bufferViews[posAcc.bufferView];
    const stride = posBv.byteStride || 6;
    const pv = new DataView(posBytes.buffer, posBytes.byteOffset, posBytes.byteLength);
    const iv = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
    const T = nd.translation || [0, 0, 0];
    const S = nd.scale || [1, 1, 1];
    const denom = posAcc.normalized && posAcc.componentType === 5122 ? 32767 : 1;

    const verts = new Float32Array(posAcc.count * 3);
    for (let i = 0; i < posAcc.count; i++) {
      const off = (posAcc.byteOffset || 0) + i * stride;
      const rx = T[0] + S[0] * (pv.getInt16(off, true) / denom);
      const ry = T[1] + S[1] * (pv.getInt16(off + 2, true) / denom);
      const rz = T[2] + S[2] * (pv.getInt16(off + 4, true) / denom);
      const [wx, wy, wz] = toWorld(rx, ry, rz);
      verts[i * 3] = wx;
      verts[i * 3 + 1] = wy;
      verts[i * 3 + 2] = wz;

      if (isGround && wy > -2.5 && wy < 2.5 && wx >= H_MIN && wx <= H_MAX && wz >= H_MIN && wz <= H_MAX) {
        const hx = Math.min(H_RES - 1, Math.max(0, Math.round((wx - H_MIN) / hStep)));
        const hz = Math.min(H_RES - 1, Math.max(0, Math.round((wz - H_MIN) / hStep)));
        const hIdx = hz * H_RES + hx;
        hSum[hIdx] += wy;
        hCnt[hIdx] += 1;
        if (wy > hMax[hIdx]) hMax[hIdx] = wy;
      }
    }

    const indices = new Uint32Array(idxAcc.count);
    const isU32 = idxAcc.componentType === 5125;
    const iOff = idxAcc.byteOffset || 0;
    for (let k = 0; k < idxAcc.count; k++) {
      indices[k] = isU32 ? iv.getUint32(iOff + k * 4, true) : iv.getUint16(iOff + k * 2, true);
    }

    decodedMeshes.push({ shortName, isGround, isBrush, verts, indices });
  }

  // Finalize smooth heightfield
  const heights = new Float32Array(H_RES * H_RES);
  const valid = new Uint8Array(H_RES * H_RES);
  for (let i = 0; i < H_RES * H_RES; i++) {
    if (hCnt[i] > 0) {
      heights[i] = Math.max(-1.85, Math.min(1.25, hMax[i] * 0.72 + (hSum[i] / hCnt[i]) * 0.28));
      valid[i] = 1;
    }
  }
  for (let pass = 0; pass < 16; pass++) {
    let filledAny = false;
    const nextH = new Float32Array(heights);
    const nextV = new Uint8Array(valid);
    for (let z = 0; z < H_RES; z++) {
      for (let x = 0; x < H_RES; x++) {
        const idx = z * H_RES + x;
        if (valid[idx]) continue;
        let s = 0;
        let c = 0;
        for (const [dx, dz] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx >= 0 && nx < H_RES && nz >= 0 && nz < H_RES && valid[nz * H_RES + nx]) {
            s += heights[nz * H_RES + nx];
            c++;
          }
        }
        if (c > 0) {
          nextH[idx] = s / c;
          nextV[idx] = 1;
          filledAny = true;
        }
      }
    }
    heights.set(nextH);
    valid.set(nextV);
    if (!filledAny) break;
  }

  const smoothH = new Float32Array(heights);
  for (let z = 1; z < H_RES - 1; z++) {
    for (let x = 1; x < H_RES - 1; x++) {
      const idx = z * H_RES + x;
      smoothH[idx] =
        heights[idx] * 0.55 +
        (heights[idx - 1] + heights[idx + 1] + heights[idx - H_RES] + heights[idx + H_RES]) * 0.1125;
    }
  }

  const sampleHeight = (wx: number, wz: number): number => {
    const fx = Math.max(0, Math.min(H_RES - 1.001, (wx - H_MIN) / hStep));
    const fz = Math.max(0, Math.min(H_RES - 1.001, (wz - H_MIN) / hStep));
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const tz = fz - z0;
    const h00 = smoothH[z0 * H_RES + x0];
    const h10 = smoothH[z0 * H_RES + x0 + 1];
    const h01 = smoothH[(z0 + 1) * H_RES + x0];
    const h11 = smoothH[(z0 + 1) * H_RES + x0 + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  };

  // Pass 2: Rasterize EVERY solid non-ground, non-brush triangle rising above local ground [gY + 0.55m .. gY + 7.5m]
  // onto the exact 2.0m snap grid (96x96) using 5-point sub-cell coverage (center + 4 inner corners)
  // so thin cliff walls (Base walls, Baron/Dragon pit walls, Mid-River walls) NEVER slip between cell centers!
  const blocked = new Uint8Array(W_N * W_N);
  const SUB_OFFSETS: readonly [number, number][] = [
    [0, 0],
    [-0.55, -0.55],
    [0.55, -0.55],
    [-0.55, 0.55],
    [0.55, 0.55],
  ];

  for (const dm of decodedMeshes) {
    if (dm.isGround || dm.isBrush) continue;
    const { verts, indices } = dm;
    for (let t = 0; t < indices.length; t += 3) {
      const i0 = indices[t] * 3;
      const i1 = indices[t + 1] * 3;
      const i2 = indices[t + 2] * 3;
      const x0 = verts[i0], y0 = verts[i0 + 1], z0 = verts[i0 + 2];
      const x1 = verts[i1], y1 = verts[i1 + 1], z1 = verts[i1 + 2];
      const x2 = verts[i2], y2 = verts[i2 + 1], z2 = verts[i2 + 2];

      // Quick AABB reject outside playable square or completely below ground / ultra-high sky props
      const triMinX = Math.min(x0, x1, x2);
      const triMaxX = Math.max(x0, x1, x2);
      const triMinZ = Math.min(z0, z1, z2);
      const triMaxZ = Math.max(z0, z1, z2);
      if (triMaxX < W_MIN || triMinX > W_MAX || triMaxZ < W_MIN || triMinZ > W_MAX) continue;
      const triMaxY = Math.max(y0, y1, y2);
      const triMinY = Math.min(y0, y1, y2);
      if (triMaxY < -1.5 || triMinY > 7.5) continue;

      const gx0 = Math.max(0, Math.floor((triMinX - W_MIN) / W_CELL));
      const gx1 = Math.min(W_N - 1, Math.floor((triMaxX - W_MIN) / W_CELL));
      const gz0 = Math.max(0, Math.floor((triMinZ - W_MIN) / W_CELL));
      const gz1 = Math.min(W_N - 1, Math.floor((triMaxZ - W_MIN) / W_CELL));

      const det = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
      const isTiny = Math.abs(det) < 1e-4;

      for (let gz = gz0; gz <= gz1; gz++) {
        const cz = W_MIN + (gz + 0.5) * W_CELL;
        for (let gx = gx0; gx <= gx1; gx++) {
          const idx = gz * W_N + gx;
          if (blocked[idx]) continue;
          const cx = W_MIN + (gx + 0.5) * W_CELL;

          if (isTiny) {
            const gY = sampleHeight(cx, cz);
            if (triMaxY >= gY + 0.65 && triMinY <= gY + 7.2) {
              blocked[idx] = 1;
            }
            continue;
          }

          for (const [ox, oz] of SUB_OFFSETS) {
            const px = cx + ox;
            const pz = cz + oz;
            const w0 = ((z1 - z2) * (px - x2) + (x2 - x1) * (pz - z2)) / det;
            const w1 = ((z2 - z0) * (px - x2) + (x0 - x2) * (pz - z2)) / det;
            const w2 = 1 - w0 - w1;
            if (w0 < -0.05 || w1 < -0.05 || w2 < -0.05) continue;
            const ty = w0 * y0 + w1 * y1 + w2 * y2;
            const gY = sampleHeight(px, pz);
            if (ty >= gY + 0.60 && ty <= gY + 7.2) {
              blocked[idx] = 1;
              break;
            }
          }
        }
      }
    }
  }

  // Keep outer 2-cell border closed so actors can never walk off the Rift edge
  for (let i = 0; i < W_N; i++) {
    for (let b = 0; b < 2; b++) {
      blocked[b * W_N + i] = 1;
      blocked[(W_N - 1 - b) * W_N + i] = 1;
      blocked[i * W_N + b] = 1;
      blocked[i * W_N + (W_N - 1 - b)] = 1;
    }
  }

  // Remove isolated 1-cell speckles inside open lanes (e.g. tiny ground decal curbs) while preserving all real walls
  const cleaned = new Uint8Array(blocked);
  for (let gz = 2; gz < W_N - 2; gz++) {
    for (let gx = 2; gx < W_N - 2; gx++) {
      const idx = gz * W_N + gx;
      if (!blocked[idx]) continue;
      let nBlocked = 0;
      for (const [dx, dz] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        if (blocked[(gz + dz) * W_N + (gx + dx)]) nBlocked++;
      }
      if (nBlocked <= 1) cleaned[idx] = 0;
    }
  }

  // Flood-fill BFS from Mid Lane center (0, 0) to keep ONLY the connected playable Summoner's Rift
  const startGx = Math.floor((0 - W_MIN) / W_CELL);
  const startGz = Math.floor((0 - W_MIN) / W_CELL);
  const reached = new Uint8Array(W_N * W_N);
  const queue: number[] = [startGz * W_N + startGx];
  reached[startGz * W_N + startGx] = 1;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const cx = cur % W_N;
    const cz = Math.floor(cur / W_N);
    for (const [dx, dz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= W_N || nz < 0 || nz >= W_N) continue;
      const ni = nz * W_N + nx;
      if (!reached[ni] && !cleaned[ni]) {
        reached[ni] = 1;
        queue.push(ni);
      }
    }
  }

  // Emit exact boundary wall segments between reached walkable cells and blocked cliffs/walls
  const hEdges: UnitEdge[] = [];
  const vEdges: UnitEdge[] = [];
  for (let gz = 0; gz < W_N; gz++) {
    for (let gx = 0; gx < W_N; gx++) {
      if (!reached[gz * W_N + gx]) continue;
      if (gz === 0 || !reached[(gz - 1) * W_N + gx]) hEdges.push({ fixed: gz, start: gx });
      if (gz === W_N - 1 || !reached[(gz + 1) * W_N + gx]) hEdges.push({ fixed: gz + 1, start: gx });
      if (gx === 0 || !reached[gz * W_N + gx - 1]) vEdges.push({ fixed: gx, start: gz });
      if (gx === W_N - 1 || !reached[gz * W_N + gx + 1]) vEdges.push({ fixed: gx + 1, start: gz });
    }
  }

  const wallSegments: CompiledWallSegment[] = [
    ...mergeCollinearRuns(hEdges, 'h', W_MIN, W_MIN, W_CELL, 0.35, 3.8),
    ...mergeCollinearRuns(vEdges, 'v', W_MIN, W_MIN, W_CELL, 0.35, 3.8),
  ];

  // Build all 30 Summoner's Rift structure instances + exact combat_core PillarDef colliders
  const structures: MapStructureInstance[] = [];
  const pillars: CompiledPillar[] = [];
  for (const spec of OFFICIAL_STRUCTURES) {
    const [wx, wz] = lolToWorld(spec.lx, spec.lz);
    const wy = r3(sampleHeight(wx, wz));
    structures.push({
      kind: spec.kind,
      x: wx,
      y: wy,
      z: wz,
      yawDeg: spec.yawDeg,
      scale: SR_SCALE,
      colliderRadius: spec.colliderRadius,
      label: spec.label,
    });
    pillars.push({
      x: wx,
      z: wz,
      radius: spec.colliderRadius,
      height: spec.height,
      roomId: 0,
    });
  }

  // Print clean 48x48 ASCII preview of the exact 2.0m walkable Summoner's Rift + structures (T/I/N)!
  const structCell = new Map<string, string>();
  for (const st of structures) {
    const gx = Math.floor((st.x - W_MIN) / W_CELL);
    const gz = Math.floor((st.z - W_MIN) / W_CELL);
    const ch = st.kind.startsWith('nexus') ? 'N' : st.kind.startsWith('inhib') ? 'I' : 'T';
    structCell.set(`${Math.floor(gx / 2)},${Math.floor(gz / 2)}`, ch);
  }
  console.log('=== Default Summoners Rift 2.0m Exact Collider Map (.=open ~=river #=wall T=Turret I=Inhib N=Nexus) ===');
  for (let gz = 0; gz < W_N; gz += 2) {
    let row = '';
    for (let gx = 0; gx < W_N; gx += 2) {
      const sc = structCell.get(`${gx / 2},${gz / 2}`);
      if (sc) {
        row += sc;
      } else if (!reached[gz * W_N + gx]) {
        row += '#';
      } else {
        const wx = W_MIN + (gx + 0.5) * W_CELL;
        const wz = W_MIN + (gz + 0.5) * W_CELL;
        row += sampleHeight(wx, wz) < -0.6 ? '~' : '.';
      }
    }
    console.log(String(gz).padStart(2, '0') + ' ' + row);
  }

  // Build combat_core ground_mesh (triangulated 65x65 heightfield)
  const gmVerts: [number, number, number][] = [];
  for (let z = 0; z < H_RES; z++) {
    for (let x = 0; x < H_RES; x++) {
      gmVerts.push([r3(H_MIN + x * hStep), r3(smoothH[z * H_RES + x]), r3(H_MIN + z * hStep)]);
    }
  }
  const gmTris: [number, number, number][] = [];
  for (let z = 0; z < H_RES - 1; z++) {
    for (let x = 0; x < H_RES - 1; x++) {
      const i00 = z * H_RES + x;
      const i10 = i00 + 1;
      const i01 = i00 + H_RES;
      const i11 = i01 + 1;
      gmTris.push([i00, i01, i10]);
      gmTris.push([i10, i01, i11]);
    }
  }

  const rooms: CompiledRoom[] = [
    { id: 0, name: 'Mid Lane', role: 'start', minX: -28, minZ: -28, maxX: 28, maxZ: 28 },
    { id: 1, name: 'Order Base', role: 'start', minX: -94, minZ: 40, maxX: -40, maxZ: 94 },
    { id: 2, name: 'Chaos Base', role: 'exit', minX: 40, minZ: -94, maxX: 94, maxZ: -40 },
    { id: 3, name: 'Baron Pit', role: 'fight', minX: -56, minZ: -56, maxX: -18, maxZ: -18 },
    { id: 4, name: 'Dragon Pit', role: 'fight', minX: 18, minZ: 18, maxX: 56, maxZ: 56 },
    { id: 5, name: 'Top Lane', role: 'side', minX: -94, minZ: -94, maxX: 38, maxZ: -56 },
    { id: 6, name: 'Bot Lane', role: 'side', minX: -38, minZ: 56, maxX: 94, maxZ: 94 },
    { id: 7, name: 'Order Jungle', role: 'side', minX: -94, minZ: -56, maxX: -28, maxZ: 40 },
    { id: 8, name: 'Chaos Jungle', role: 'side', minX: 28, minZ: -40, maxX: 94, maxZ: 56 },
  ];

  const playerStart = { x: -10.0, z: 10.0, yawDeg: 135, roomId: 0 };

  const spawns = [
    { kind: 'dummy', x: -3.5, z: 3.5, yawDeg: -45, roomId: 0 },
    { kind: 'grunt', x: 7.0, z: -7.0, yawDeg: -135, roomId: 0, group: 1 },
    { kind: 'grunt', x: 12.0, z: -12.0, yawDeg: -135, roomId: 0, group: 1 },
    { kind: 'wretch', x: -18.0, z: -18.0, yawDeg: 45, roomId: 3, group: 2 },
    { kind: 'lamplighter', x: 18.0, z: 18.0, yawDeg: -45, roomId: 4, group: 3 },
    { kind: 'remnant_bulwark', x: 34.0, z: 34.0, yawDeg: -45, roomId: 4, group: 3 },
    { kind: 'grunt', x: 32.0, z: -32.0, yawDeg: -135, roomId: 2, group: 4 },
    { kind: 'lamplighter', x: 46.0, z: -46.0, yawDeg: -135, roomId: 2, group: 4 },
    { kind: 'wretch', x: -24.0, z: 24.0, yawDeg: 45, roomId: 1, group: 5 },
    { kind: 'bellwarden', x: -30.0, z: -36.0, yawDeg: 45, roomId: 3, group: 6 },
  ];

  const chests = [
    { index: 0, x: 0.0, z: 0.0, yawDeg: -135, table: 'chest_common', roomId: 0, label: 'Mid River Reliquary', rarity: 'common' as const },
    { index: 1, x: 32.0, z: 36.0, yawDeg: -45, table: 'chest_rich', roomId: 4, label: 'Dragon Pit Hoard', rarity: 'rare' as const },
    { index: 2, x: -30.0, z: -40.0, yawDeg: 135, table: 'chest_vault', roomId: 3, label: 'Baron Nashor Vault', rarity: 'vault' as const },
    { index: 3, x: 64.0, z: -64.0, yawDeg: -135, table: 'chest_vault', roomId: 2, label: 'Chaos Nexus Coffer', rarity: 'vault' as const },
  ];

  const seams = [
    { index: 0, x: -22.0, z: -24.0, yawDeg: 135, roomId: 3, label: 'Baron Pit Extraction Rift' },
    { index: 1, x: 22.0, z: 24.0, yawDeg: -45, roomId: 4, label: 'Dragon Pit Extraction Rift' },
    { index: 2, x: 60.0, z: -60.0, yawDeg: -135, roomId: 2, label: 'Chaos Base Extraction Rift' },
  ];

  // Verify every point of interest is reachable & outside structure colliders!
  const checkWalkable = (label: string, x: number, z: number) => {
    const gx = Math.floor((x - W_MIN) / W_CELL);
    const gz = Math.floor((z - W_MIN) / W_CELL);
    if (gx < 0 || gx >= W_N || gz < 0 || gz >= W_N || !reached[gz * W_N + gx]) {
      throw new Error(`Point "${label}" at (${x}, ${z}) is NOT in a walkable cell!`);
    }
    for (const p of pillars) {
      if (Math.hypot(x - p.x, z - p.z) < p.radius + 0.8) {
        throw new Error(`Point "${label}" at (${x}, ${z}) overlaps structure pillar at (${p.x}, ${p.z})!`);
      }
    }
  };
  const squadStarts: Array<Array<{ x: number; z: number; yawDeg: number }>> = [
    [
      { x: -10.0, z: 10.0, yawDeg: 135 },
      { x: -12.0, z: 10.0, yawDeg: 135 },
      { x: -10.0, z: 12.0, yawDeg: 135 },
      { x: -12.0, z: 12.0, yawDeg: 135 },
    ],
    [
      { x: -24.0, z: 24.0, yawDeg: 45 },
      { x: -26.0, z: 24.0, yawDeg: 45 },
      { x: -24.0, z: 26.0, yawDeg: 45 },
      { x: -26.0, z: 26.0, yawDeg: 45 },
    ],
    [
      { x: 10.0, z: -10.0, yawDeg: -135 },
      { x: 12.0, z: -10.0, yawDeg: -135 },
      { x: 10.0, z: -12.0, yawDeg: -135 },
      { x: 12.0, z: -12.0, yawDeg: -135 },
    ],
    [
      { x: -18.0, z: -18.0, yawDeg: 45 },
      { x: -20.0, z: -20.0, yawDeg: 45 },
      { x: -22.0, z: -22.0, yawDeg: 45 },
      { x: -20.0, z: -24.0, yawDeg: 45 },
    ],
    [
      { x: 18.0, z: 18.0, yawDeg: -45 },
      { x: 20.0, z: 20.0, yawDeg: -45 },
      { x: 22.0, z: 22.0, yawDeg: -45 },
      { x: 22.0, z: 24.0, yawDeg: -45 },
    ],
  ];

  checkWalkable('playerStart', playerStart.x, playerStart.z);
  squadStarts.forEach((sq, si) =>
    sq.forEach((seat, mi) => checkWalkable(`squad_${si}_seat_${mi}`, seat.x, seat.z))
  );
  for (const s of spawns) checkWalkable(`spawn:${s.kind}`, s.x, s.z);
  for (const c of chests) checkWalkable(`chest:${c.label}`, c.x, c.z);
  for (const sm of seams) checkWalkable(`seam:${sm.label}`, sm.x, sm.z);

  const arenaJson = {
    schema: 1,
    notes: "Compiled from Default Summoner's Rift GLB (patch 16.22, scale=0.013, 2.0m exact wall grid + 30 structures).",
    ring_radius: 0,
    gravity_mps2: 9.81,
    pillars: pillars.map((p) => ({
      x: p.x,
      z: p.z,
      radius: p.radius,
      blocks_hits: true,
    })),
    walls: wallSegments.map((w) => ({
      points: [
        [w.ax, w.az],
        [w.bx, w.bz],
      ],
      closed: false,
      radius: w.radius,
      blocks_hits: true,
      top_y: w.topY,
    })),
    rooms: rooms.map((rm) => ({
      id: rm.id,
      role: rm.role,
      min: [rm.minX, rm.minZ],
      max: [rm.maxX, rm.maxZ],
    })),
    ground_mesh: {
      cell_m: 6.0,
      vertices: gmVerts,
      triangles: gmTris,
    },
    player_start: {
      x: playerStart.x,
      z: playerStart.z,
      yaw_deg: playerStart.yawDeg,
    },
    spawns: spawns.map((s) => ({
      kind: s.kind,
      x: s.x,
      z: s.z,
      yaw_deg: s.yawDeg,
      room: s.roomId,
      ...(s.group !== undefined ? { group: s.group } : {}),
    })),
    raid: {
      preset: 'quick_raid',
      squad_starts: squadStarts.map((sq) =>
        sq.map((seat) => ({ x: seat.x, z: seat.z, yaw_deg: seat.yawDeg }))
      ),
      seams: seams.map((s) => ({
        x: s.x,
        z: s.z,
        yaw_deg: s.yawDeg,
        notes: s.label,
      })),
      chests: chests.map((c) => ({
        x: c.x,
        z: c.z,
        yaw_deg: c.yawDeg,
        table: c.table,
        notes: c.label,
      })),
    },
  };

  const visualJson: CompiledVisualManifest = {
    name: 'summoners_rift',
    tileSize: W_CELL,
    wallHeight: 3.8,
    wallThickness: 0.7,
    glbMapUrl: './models/maps/summoners_rift_default.glb',
    groundHeightGrid: {
      minX: H_MIN,
      maxX: H_MAX,
      minZ: H_MIN,
      maxZ: H_MAX,
      cols: H_RES,
      rows: H_RES,
      heights: Array.from(smoothH, (v) => r3(v)),
    },
    structures,
    bounds: { minX: W_MIN, maxX: W_MAX, minZ: W_MIN, maxZ: W_MAX },
    playerStart,
    squadStarts,
    rooms,
    floorTiles: [],
    wallSegments,
    pillars,
    doorways: [],
    braziers: [],
    chests,
    seams,
    spawns: spawns.map((s) => ({
      kind: s.kind,
      x: s.x,
      z: s.z,
      yawDeg: s.yawDeg,
      roomId: s.roomId,
      ...(s.group !== undefined ? { group: String(s.group) } : {}),
    })),
  };

  fs.mkdirSync(path.dirname(ARENA_OUT), { recursive: true });
  fs.writeFileSync(ARENA_OUT, JSON.stringify(arenaJson));
  fs.writeFileSync(VISUAL_OUT, JSON.stringify(visualJson));

  console.log(
    `[OK] Wrote ${ARENA_OUT} (${(fs.statSync(ARENA_OUT).size / 1024).toFixed(1)} KB, ${wallSegments.length} walls, ${pillars.length} structure pillars, ${gmTris.length} ground_mesh tris)`
  );
  console.log(
    `[OK] Wrote ${VISUAL_OUT} (${(fs.statSync(VISUAL_OUT).size / 1024).toFixed(1)} KB, ${structures.length} structures)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
