import * as THREE from 'three';
import type { CompiledRoom, CompiledVisualManifest } from './mapTypes';
import type { LosUniforms } from './losOcclusion';
import type { ArtThemeConfig } from './artTheme';
import { applyDeathsDoorShader } from './deathsDoorShader';
import { applyChiaroscuroShader } from './stylizedShader';

export interface ExteriorTerrainResult {
  group: THREE.Group;
  dispose(): void;
}

/** Deterministic pseudo-noise for sculpted rocky cliff terraces outside the dungeon footprint. */
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  for (let i = 0; i < 4; i++) {
    sum += valueNoise2D(x * freq, z * freq) * amp;
    freq *= 2.04;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Signed distance from (x, z) to the union of all playable room rectangles.
 * Negative inside a room, 0 on the room perimeter, positive outside all rooms.
 */
function signedDistanceOutsideRooms(x: number, z: number, rooms: readonly CompiledRoom[]): number {
  let minOutside = Infinity;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i];
    const dx = Math.max(r.minX - x, 0, x - r.maxX);
    const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
    if (dx === 0 && dz === 0) {
      // Inside room: return negative distance to nearest wall
      const dEdge = Math.min(x - r.minX, r.maxX - x, z - r.minZ, r.maxZ - z);
      minOutside = Math.min(minOutside, -dEdge);
    } else {
      minOutside = Math.min(minOutside, Math.hypot(dx, dz));
    }
  }
  return minOutside;
}

function createWallAoTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 64;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Soft vertical alpha gradient: darkest at the center (wall base), fading cleanly to 0 at edges
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, 'rgba(16, 20, 26, 0.0)');
  grad.addColorStop(0.32, 'rgba(16, 20, 26, 0.36)');
  grad.addColorStop(0.5, 'rgba(14, 18, 24, 0.62)');
  grad.addColorStop(0.68, 'rgba(16, 20, 26, 0.36)');
  grad.addColorStop(1.0, 'rgba(16, 20, 26, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Creates a sculpted terraced slate cliff rock buttress geometry for layered exterior formations
 * (chunky layered subterranean stone strata — never puffy spheres or jagged spikes).
 */
function createRoundedCliffBoulderGeo(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);
    const n1 = fbm2D(vx * 1.65 + 3.1, vz * 1.65 + vy * 0.7 + 7.4);
    const n2 = fbm2D(vx * 3.1 - 4.2, vz * 3.1 + 2.6);
    const rad = 0.78 + n1 * 0.34 + (n2 - 0.5) * 0.14;
    vx *= rad * 1.12;
    vz *= rad * 1.06;
    // Stratified cliff ledge silhouette: broad stepped plateau top & flared solid base
    if (vy < -0.15) {
      vy = -0.32 + (vy + 0.15) * 0.22;
      vx *= 1.18;
      vz *= 1.18;
    } else {
      const steppedY = Math.round(vy * 3.0) / 3.0;
      const blendedY = vy * 0.65 + steppedY * 0.35;
      vy = Math.min(0.68, blendedY * (0.70 + n1 * 0.24));
    }
    pos.setXYZ(i, vx, vy + 0.30, vz);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Eliminates empty void space outside dungeon perimeter walls by building:
 *  1. Continuous sculpted exterior rocky cliffside earth & dark outer ground skirt
 *     extending 60m beyond the playable footprint in every direction
 *  2. Layered flanking cliff formations grounding outer walls, boulders, and stalagmites
 *  3. Subtle stone base curb/plinth trim + soft floor-to-wall contact shadow/AO aprons
 */
export function buildExteriorTerrainAndGrounding(
  manifest: CompiledVisualManifest,
  losUniforms?: LosUniforms,
  shadowTint = '#2a3852',
  theme?: ArtThemeConfig
): ExteriorTerrainResult {
  const group = new THREE.Group();
  group.name = 'ExteriorCliffTerrainAndGrounding';
  const isPainted = theme?.id === 'vaultbreakers';
  const isHades = theme?.id === 'chiaroscuro';
  const useChiaroscuro = isPainted || isHades;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  // ---------------------------------------------------------------------------
  // 1. Continuous sculpted rocky cliffside terrain + outer dark earth skirt
  // ---------------------------------------------------------------------------
  const skirtPad = 62.0;
  const minX = manifest.bounds.minX - skirtPad;
  const maxX = manifest.bounds.maxX + skirtPad;
  const minZ = manifest.bounds.minZ - skirtPad;
  const maxZ = manifest.bounds.maxZ + skirtPad;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  const segX = 56;
  const segZ = 48;
  const terrainGeo = new THREE.PlaneGeometry(spanX, spanZ, segX, segZ);
  terrainGeo.rotateX(-Math.PI * 0.5);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  terrainGeo.translate(cx, 0, cz);

  const pos = terrainGeo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const cEarthNear = new THREE.Color(isHades ? '#262b3d' : isPainted ? '#4b4037' : '#474c43');
  const cRockMid = new THREE.Color(isHades ? '#1b1e2e' : isPainted ? '#3a3134' : '#3b4147');
  const cMossRidge = new THREE.Color(isHades ? '#342c44' : isPainted ? '#4f5739' : '#535c49');
  const cDeepRim = new THREE.Color(isHades ? '#0b0c15' : isPainted ? '#1d1624' : '#232a36');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    const dOut = signedDistanceOutsideRooms(vx, vz, manifest.rooms);

    const nMacro = fbm2D(vx * 0.055 + 11.3, vz * 0.055 - 4.7);
    const nMid = fbm2D(vx * 0.16 - 2.4, vz * 0.16 + 8.1);
    const nFine = fbm2D(vx * 0.42 + 5.2, vz * 0.42 + 1.9);

    let y = -0.45;
    if (dOut < -0.35) {
      // Safely depressed beneath interior flagstones (zero z-fighting)
      y = -0.45;
    } else if (dOut < 0.45) {
      // Smooth ramp up under the wall centerline so no hairline seam opens at the wall foot
      const t = (dOut + 0.35) / 0.80;
      const smooth = t * t * (3 - 2 * t);
      y = -0.45 + smooth * 0.42;
    } else {
      // Solid exterior rocky ground shelf rising into layered stratified cliffs
      const distRamp = Math.min(1.0, (dOut - 0.45) / 14.0);
      const farRamp = Math.min(1.0, Math.max(0.0, (dOut - 10.0) / 26.0));
      // Gentle stepped rock terraces (softened quantization)
      const rawH = (nMacro * 1.85 + nMid * 0.72 + nFine * 0.20) * (0.28 + 0.72 * distRamp);
      const terrace = Math.floor(rawH * 1.4) / 1.4;
      const sculptedH = rawH * 0.62 + terrace * 0.38;
      y = -0.06 + sculptedH * (0.65 + 1.25 * farRamp) + farRamp * 1.35;
    }
    pos.setY(i, y);

    // Painterly rock-earth vertex color blending
    tmpCol.copy(cEarthNear);
    const rockMix = Math.min(1.0, Math.max(0.0, (dOut - 1.2) / 10.0));
    tmpCol.lerp(cRockMid, rockMix * 0.78);
    const mossFactor = Math.max(0, Math.min(1, (nMid - 0.42) * 2.2)) * (1.0 - Math.min(1, dOut / 32));
    tmpCol.lerp(cMossRidge, mossFactor * 0.48);
    const farDark = Math.min(1.0, Math.max(0.0, (dOut - 18.0) / 34.0));
    tmpCol.lerp(cDeepRim, farDark * 0.82);

    const shadeVar = 0.88 + nFine * 0.24;
    colors[i * 3] = tmpCol.r * shadeVar;
    colors[i * 3 + 1] = tmpCol.g * shadeVar;
    colors[i * 3 + 2] = tmpCol.b * shadeVar;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  geometries.push(terrainGeo);

  const terrainMat = useChiaroscuro
    ? applyChiaroscuroShader(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          vertexColors: true,
          roughness: 0.90,
          metalness: 0.04,
          flatShading: isHades,
        }),
        {
          celStrength: isHades ? 0.55 : 0.24,
          painterlyPatch: 0.14,
          shadowTint,
          los: losUniforms,
          losMinAmbient: 0.36,
          variantTag: isHades ? 'hades_exterior_terrain' : 'vb_exterior_terrain',
        }
      )
    : applyDeathsDoorShader(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.02,
          flatShading: false,
        }),
        {
          family: 'stone_moss',
          mossStrength: 0.32,
          mossUpBias: 0.72,
          worldPatchStrength: 0.14,
          baseContactHeight: 0.0,
          shadowTint,
          los: losUniforms,
          losMinAmbient: 0.14, // Keep subtle dark rocky cliff silhouette outside walls (never bare void!)
          variantTag: 'dd_exterior_terrain',
        }
      );
  materials.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.name = 'exterior_cliff_terrain';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // ---------------------------------------------------------------------------
  // 2. Layered flanking sculpted rocky cliff formations (1 InstancedMesh)
  // ---------------------------------------------------------------------------
  const boulderGeo = createRoundedCliffBoulderGeo();
  geometries.push(boulderGeo);

  const boulderMat = useChiaroscuro
    ? applyChiaroscuroShader(
        new THREE.MeshStandardMaterial({
          color: isHades ? '#343a50' : '#524744',
          roughness: 0.88,
          metalness: 0.06,
          flatShading: isHades,
        }),
        {
          celStrength: isHades ? 0.65 : 0.30,
          painterlyPatch: 0.14,
          baseAoHeight: 0.55,
          baseAoStrength: 0.42,
          rimStrength: isHades ? 0.16 : 0.12,
          rimColor: isHades ? '#8ba4cf' : '#c9a679',
          shadowTint,
          los: losUniforms,
          losMinAmbient: 0.36,
          variantTag: isHades ? 'hades_exterior_cliffs' : 'vb_exterior_cliffs',
        }
      )
    : applyDeathsDoorShader(
        new THREE.MeshStandardMaterial({
          color: '#464d56',
          roughness: 0.91,
          metalness: 0.03,
          flatShading: false,
        }),
        {
          family: 'stone_ruin',
          mossStrength: 0.16,
          mossUpBias: 0.76,
          worldPatchStrength: 0.18,
          baseContactHeight: 0.55,
          baseContactStrength: 0.32,
          shadowTint,
          los: losUniforms,
          losMinAmbient: 0.13,
          variantTag: 'dd_exterior_cliffs',
        }
      );
  materials.push(boulderMat);

  interface CliffSpot {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    ry: number;
    tint: number;
  }
  const spots: CliffSpot[] = [];

  // Sample a deterministic outer ring around the entire dungeon footprint
  let seed = 88421;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let gx = manifest.bounds.minX - 28; gx <= manifest.bounds.maxX + 28; gx += 4.4) {
    for (let gz = manifest.bounds.minZ - 26; gz <= manifest.bounds.maxZ + 26; gz += 4.4) {
      const jx = gx + (rng() - 0.5) * 2.6;
      const jz = gz + (rng() - 0.5) * 2.6;
      const dOut = signedDistanceOutsideRooms(jx, jz, manifest.rooms);
      if (dOut < 2.2 || dOut > 26.0) continue;

      // Higher density closer to perimeter walls so cliffs frame the ruins organically
      const prob = dOut < 8.5 ? 0.66 : dOut < 16.0 ? 0.50 : 0.38;
      if (rng() > prob) continue;

      // Clamp horizontal footprint strictly by clearance to nearest room wall so boulders NEVER clip indoors!
      const maxAllowedRad = Math.max(0.8, (dOut - 1.15) / 1.32);
      const rawScale = dOut < 6.0 ? 1.35 + rng() * 1.15 : 1.9 + rng() * 2.3;
      const scaleBase = Math.min(rawScale, maxAllowedRad);
      if (scaleBase < 0.95) continue;

      const sx = Math.min(maxAllowedRad, scaleBase * (0.85 + rng() * 0.42));
      const sz = Math.min(maxAllowedRad, scaleBase * (0.85 + rng() * 0.42));
      const sy = scaleBase * (0.44 + rng() * 0.48) * (dOut > 8 ? 1.12 : 0.78);

      // Seat solidly into the terrain surface
      const nMacro = fbm2D(jx * 0.055 + 11.3, jz * 0.055 - 4.7);
      const baseY = -0.25 + nMacro * 0.85 * Math.min(1, dOut / 12.0);
      spots.push({
        x: jx,
        y: baseY,
        z: jz,
        sx,
        sy,
        sz,
        ry: rng() * Math.PI * 2,
        tint: 0.74 + rng() * 0.32,
      });
    }
  }

  if (spots.length > 0) {
    const cliffIm = new THREE.InstancedMesh(boulderGeo, boulderMat, spots.length);
    cliffIm.name = 'exterior_cliff_formations';
    cliffIm.castShadow = false;
    cliffIm.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set((rng() - 0.5) * 0.14, s.ry, (rng() - 0.5) * 0.14);
      dummy.scale.set(s.sx, s.sy, s.sz);
      dummy.updateMatrix();
      cliffIm.setMatrixAt(i, dummy.matrix);
      col.setRGB(0.84 * s.tint, 0.88 * s.tint, 0.82 * s.tint);
      cliffIm.setColorAt(i, col);
    }
    cliffIm.instanceMatrix.needsUpdate = true;
    if (cliffIm.instanceColor) cliffIm.instanceColor.needsUpdate = true;
    group.add(cliffIm);
  }

  // ---------------------------------------------------------------------------
  // 3. Floor-to-Wall Grounding: subtle stone base plinth curb + soft contact AO
  // ---------------------------------------------------------------------------
  const wallCount = manifest.wallSegments.length;
  if (wallCount > 0) {
    const curbGeo = new THREE.BoxGeometry(1, 1, 1);
    geometries.push(curbGeo);

    const curbMat = useChiaroscuro
      ? applyChiaroscuroShader(
          new THREE.MeshStandardMaterial({
            color: isHades ? '#2a3248' : '#6b6054',
            roughness: 0.88,
            metalness: 0.08,
          }),
          {
            celStrength: isHades ? 0.62 : 0.28,
            baseAoHeight: 0.16,
            baseAoStrength: 0.38,
            shadowTint,
            los: losUniforms,
            variantTag: isHades ? 'hades_wall_curb' : 'vb_wall_curb',
          }
        )
      : applyDeathsDoorShader(
          new THREE.MeshStandardMaterial({
            color: '#5f6356',
            roughness: 0.90,
            metalness: 0.02,
          }),
          {
            family: 'stone_ruin',
            mossStrength: 0.22,
            worldPatchStrength: 0.10,
            baseContactHeight: 0.16,
            baseContactStrength: 0.32,
            shadowTint,
            los: losUniforms,
            variantTag: 'dd_wall_curb',
          }
        );
    materials.push(curbMat);

    const curbIm = new THREE.InstancedMesh(curbGeo, curbMat, wallCount);
    curbIm.name = 'wall_base_plinth_curbs';
    curbIm.receiveShadow = true;

    const aoTex = createWallAoTexture();
    let aoIm: THREE.InstancedMesh | null = null;
    if (aoTex) {
      textures.push(aoTex);
      const aoGeo = new THREE.PlaneGeometry(1, 1);
      aoGeo.rotateX(-Math.PI * 0.5);
      geometries.push(aoGeo);

      const aoMat = new THREE.MeshBasicMaterial({
        map: aoTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      materials.push(aoMat);
      aoIm = new THREE.InstancedMesh(aoGeo, aoMat, wallCount);
      aoIm.name = 'wall_contact_ao_aprons';
    }

    const dummy = new THREE.Object3D();
    for (let i = 0; i < wallCount; i++) {
      const seg = manifest.wallSegments[i];
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      const fullLen = len + seg.radius * 2.15;
      const cxSeg = (seg.ax + seg.bx) * 0.5;
      const czSeg = (seg.az + seg.bz) * 0.5;
      const yaw = -Math.atan2(dz, dx);

      // Low beveled-feeling stone footer curb anchoring stacked rocks onto floor
      dummy.position.set(cxSeg, 0.055, czSeg);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(fullLen, 0.11, seg.radius * 2.38);
      dummy.updateMatrix();
      curbIm.setMatrixAt(i, dummy.matrix);

      if (aoIm) {
        dummy.position.set(cxSeg, 0.012, czSeg);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(fullLen + 0.85, 1, seg.radius * 2.0 + 1.95);
        dummy.updateMatrix();
        aoIm.setMatrixAt(i, dummy.matrix);
      }
    }
    curbIm.instanceMatrix.needsUpdate = true;
    group.add(curbIm);
    if (aoIm) {
      aoIm.instanceMatrix.needsUpdate = true;
      group.add(aoIm);
    }
  }

  return {
    group,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      group.clear();
    },
  };
}
