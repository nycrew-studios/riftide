/**
 * Death's Door v2.0 Environmental Dressing & Atmosphere Layer for playable maps.
 *
 * Loads our validated v2.0 cave GLB kit (15 assets from asset_pipeline/) via GLTFLoader,
 * unifies every mesh under applyDeathsDoorShader(), and layers:
 *  - Ruined stone doorway arches (arch_ruin_01)
 *  - Explorer camp tent, crates, barrels & glowing amber lanterns (tent_camp_01, crate_wood_01, barrel_wood_01, lantern_amber_01)
 *  - Sculpted cave pillars, mossy procedural + AI boulders & stalagmites framing walls & outer chasm
 *  - Recessed stylized teal water pool with soft animated shimmer & crystal/mushroom clusters in crystal cove
 *  - Drifting Death's Door mist planes & floating warm/teal ambient spores
 *  - Strictly non-blocking placement (keeps doorways, combat centers, chests & spawns 100% clear)
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CompiledVisualManifest } from './mapTypes';
import type { CutawayUniforms } from './cutaway';
import type { ArtThemeConfig } from './artTheme';
import { applyDeathsDoorShader } from './deathsDoorShader';
import { applyChiaroscuroShader } from './stylizedShader';
import { applyLosShader, type LosOcclusionController, type LosUniforms } from './losOcclusion';
import { buildExteriorTerrainAndGrounding } from './exteriorTerrain';

export interface DeathsDoorWorldResult {
  group: THREE.Group;
  update(elapsed: number): void;
  dispose(): void;
}

interface Placement {
  pos: [number, number, number];
  rotY: number;
  scale: [number, number, number];
}

function createSoftMistTexture(rgbaInner: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 12, size * 0.5, size * 0.5, size * 0.48);
  grad.addColorStop(0.0, rgbaInner);
  grad.addColorStop(0.6, rgbaInner.replace(/[\d.]+\)$/, '0.08)'));
  grad.addColorStop(1.0, 'rgba(65, 110, 125, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWaterSurfaceTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, 16, size * 0.5, size * 0.5, size * 0.5);
  grad.addColorStop(0.0, '#2a6f75');
  grad.addColorStop(0.68, '#1f4f5c');
  grad.addColorStop(0.92, '#3d9999');
  grad.addColorStop(1.0, 'rgba(65, 212, 209, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle calm Death's Door water caustic rings
  ctx.strokeStyle = 'rgba(130, 238, 232, 0.16)';
  ctx.lineWidth = 3;
  for (const [cx, cy, r] of [
    [110, 115, 36],
    [152, 138, 28],
    [128, 128, 72],
  ]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addInstancedOrCloned(
  parent: THREE.Group,
  template: THREE.Group,
  placements: Placement[],
  cutaway?: CutawayUniforms,
  enableCutaway = false,
  los?: LosUniforms,
  losMinAmbient = 0.05,
  theme?: ArtThemeConfig
): void {
  if (placements.length === 0) return;

  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const meshes: { mesh: THREE.Mesh; localMatrix: THREE.Matrix4 }[] = [];
  template.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const localMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
      meshes.push({ mesh: o, localMatrix });
    }
  });
  if (meshes.length === 0) return;

  const isPainted = theme?.id === 'vaultbreakers';
  // Emit 1 InstancedMesh per child mesh primitive so multi-material GLBs stay batched in 1-2 draw calls!
  const dummy = new THREE.Object3D();
  const instMat = new THREE.Matrix4();
  for (const { mesh: src, localMatrix } of meshes) {
    const rawMat = (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshStandardMaterial;
    if (!rawMat || !rawMat.isMeshStandardMaterial) continue;
    const mat = rawMat.clone();
    const fam = (rawMat.userData?.material_family as string) || 'stone_moss';
    mat.userData = { ...rawMat.userData, material_family: fam };
    if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    if (fam === 'crystal_teal') {
      mat.emissive.set(isPainted ? '#38cfff' : '#41D4D1');
      mat.emissiveIntensity = isPainted ? 1.45 : 1.25;
    } else if (fam === 'lantern_amber') {
      mat.emissive.set(isPainted ? '#ff9d2e' : '#F3AF65');
      mat.emissiveIntensity = isPainted ? 2.1 : 1.85;
    }
    if (isPainted && theme) {
      // Warm painted sandstone/ochre harmony for Hades/Vaultbreakers look
      if (fam === 'stone_stack' || fam === 'stone_moss' || fam === 'stone_ruin') {
        mat.color.multiply(new THREE.Color('#dfd0b8'));
        mat.roughness = Math.min(0.92, mat.roughness * 0.94);
      } else if (fam === 'stone_crevice') {
        mat.color.multiply(new THREE.Color('#6a585e'));
      }
      applyChiaroscuroShader(mat, {
        cutaway: enableCutaway ? cutaway : undefined,
        los,
        losMinAmbient,
        celStrength: fam === 'crystal_teal' ? 0.16 : theme.wallCelStrength,
        painterlyPatch: fam.startsWith('stone') ? 0.16 : 0.0,
        baseAoHeight: fam === 'stone_stack' || fam === 'stone_moss' ? 0.72 : 0.0,
        baseAoStrength: fam === 'stone_stack' || fam === 'stone_moss' ? 0.36 : 0.0,
        rimStrength: fam === 'crystal_teal' ? 0.36 : fam.startsWith('stone') ? 0.14 : 0.18,
        rimColor: fam === 'crystal_teal' ? '#62dcff' : theme.pillarRimColor,
        shadowTint: theme.shadowTint,
        variantTag: `vb_kit_${fam}`,
      });
    } else {
      applyDeathsDoorShader(mat, {
        family: fam,
        cutaway: enableCutaway ? cutaway : undefined,
        los,
        losMinAmbient,
        rimStrength: fam === 'crystal_teal' ? 0.25 : 0.0,
        rimColor: fam === 'crystal_teal' ? '#41D4D1' : '#F7EAD6',
      });
    }

    const im = new THREE.InstancedMesh(src.geometry, mat, placements.length);
    im.castShadow = true;
    im.receiveShadow = true;
    for (let idx = 0; idx < placements.length; idx++) {
      const p = placements[idx];
      dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      dummy.updateMatrix();
      instMat.multiplyMatrices(dummy.matrix, localMatrix);
      im.setMatrixAt(idx, instMat);
    }
    im.instanceMatrix.needsUpdate = true;
    parent.add(im);
  }
}

export function buildDeathsDoorWorld(
  manifest: CompiledVisualManifest,
  cutawayUniforms: CutawayUniforms,
  los?: LosOcclusionController,
  theme?: ArtThemeConfig
): DeathsDoorWorldResult {
  const group = new THREE.Group();
  group.name = 'DeathsDoorWorldProps';
  const losUniforms = los?.uniforms;
  const shadowTint = theme?.shadowTint ?? '#2a3852';

  // 0. Solid sculpted exterior cliffside earth, layered flanking rock formations & wall-to-floor grounding
  const exterior = buildExteriorTerrainAndGrounding(manifest, losUniforms, shadowTint, theme);
  group.add(exterior.group);

  const mistPlanes: { mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number; amp: number }[] = [];
  const waterMeshes: THREE.Mesh[] = [];
  const accentLights: { light: THREE.PointLight; baseIntensity: number; phase: number; x: number; z: number }[] = [];
  let sporePoints: THREE.Points | null = null;
  let sporeBaseY: Float32Array | null = null;

  // Check if a point is outside ALL room bounds (with margin) so outer cavern rocks NEVER clip into tunnels/rooms!
  const isOutsideAllRooms = (x: number, z: number, margin = 1.6): boolean => {
    for (const r of manifest.rooms) {
      if (x >= r.minX - margin && x <= r.maxX + margin && z >= r.minZ - margin && z <= r.maxZ + margin) {
        return false;
      }
    }
    return true;
  };

  // Check if any world point is clear of doorways, chests, spawns, seams, and pillars
  const isClearSpot = (x: number, z: number, minClear = 2.0): boolean => {
    if (Math.hypot(x - manifest.playerStart.x, z - manifest.playerStart.z) < 2.8) return false;
    for (const d of manifest.doorways) {
      if (Math.hypot(x - d.x, z - d.z) < 3.4) return false;
    }
    for (const c of manifest.chests) {
      if (Math.hypot(x - c.x, z - c.z) < 2.2) return false;
    }
    for (const s of manifest.seams) {
      if (Math.hypot(x - s.x, z - s.z) < 2.8) return false;
    }
    for (const sp of manifest.spawns) {
      if (Math.hypot(x - sp.x, z - sp.z) < minClear) return false;
    }
    for (const p of manifest.pillars) {
      if (Math.hypot(x - p.x, z - p.z) < p.radius + 1.5) return false;
    }
    return true;
  };

  // 1. Stylized Recessed Teal Crystal Water Pool in the Crystal Cove (west side room)
  const crystalRoom =
    manifest.rooms.find((r) => r.name.toLowerCase().includes('crystal')) ||
    manifest.rooms.find((r) => r.role === 'side');

  if (crystalRoom) {
    const wx = (crystalRoom.minX + crystalRoom.maxX) * 0.5 - 1.2;
    const wz = (crystalRoom.minZ + crystalRoom.maxZ) * 0.5 + 1.6;
    const waterTex = createWaterSurfaceTexture();
    const waterMat = new THREE.MeshStandardMaterial({
      map: waterTex,
      color: '#48b8b8',
      emissive: '#1e525c',
      emissiveIntensity: 0.55,
      roughness: 0.22,
      metalness: 0.14,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    if (losUniforms) applyLosShader(waterMat, losUniforms, { variantTag: 'water_pool' });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.35, 32), waterMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(wx, 0.028, wz);
    pool.receiveShadow = true;
    group.add(pool);
    waterMeshes.push(pool);

    const crystalLight = new THREE.PointLight('#3de4e0', 6.8, 14.5, 1.45);
    crystalLight.position.set(wx, 1.9, wz);
    group.add(crystalLight);
    accentLights.push({ light: crystalLight, baseIntensity: 6.8, phase: 1.2, x: wx, z: wz });
  }

  // 2. Drifting Death's Door Atmospheric Mist Planes over water & perimeter cavern dropoff
  const mistTex = createSoftMistTexture('rgba(138, 178, 188, 0.18)');
  const mistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.52,
  });
  if (losUniforms) applyLosShader(mistMat, losUniforms, { variantTag: 'mist_plane' });
  for (let i = 0; i < manifest.rooms.length; i++) {
    const r = manifest.rooms[i];
    if (r.role === 'tunnel') continue;
    const mz = (r.minZ + r.maxZ) * 0.5;
    // Place mist just outside the far walls to frame the floating ruin in cool cavern haze
    for (const [ox, oz] of [
      [r.minX - 3.6, mz],
      [r.maxX + 3.6, mz],
    ]) {
      const mp = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), mistMat);
      mp.rotation.x = -Math.PI / 2;
      mp.position.set(ox, 0.42, oz);
      group.add(mp);
      mistPlanes.push({ mesh: mp, baseX: ox, baseZ: oz, phase: i * 1.4 + ox * 0.1, amp: 0.7 });
    }
  }
  if (crystalRoom) {
    const cx = (crystalRoom.minX + crystalRoom.maxX) * 0.5 - 1.2;
    const cz = (crystalRoom.minZ + crystalRoom.maxZ) * 0.5 + 1.6;
    const mp = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 7.2), mistMat);
    mp.rotation.x = -Math.PI / 2;
    mp.position.set(cx, 0.22, cz);
    group.add(mp);
    mistPlanes.push({ mesh: mp, baseX: cx, baseZ: cz, phase: 0.5, amp: 0.4 });
  }

  // 3. Subtle Floating Warm Amber & Teal Rupture Spores (single draw call Points)
  const sporeCount = 72;
  const sporePos = new Float32Array(sporeCount * 3);
  const sporeCol = new Float32Array(sporeCount * 3);
  sporeBaseY = new Float32Array(sporeCount);
  const cTeal = new THREE.Color('#41D4D1');
  const cAmber = new THREE.Color('#F3AF65');
  let seed = 73319;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < sporeCount; i++) {
    const r = manifest.rooms[i % manifest.rooms.length];
    sporePos[i * 3] = r.minX + 1.2 + rng() * Math.max(1, r.maxX - r.minX - 2.4);
    const y = 0.65 + rng() * 2.2;
    sporePos[i * 3 + 1] = y;
    sporeBaseY[i] = y;
    sporePos[i * 3 + 2] = r.minZ + 1.2 + rng() * Math.max(1, r.maxZ - r.minZ - 2.4);
    const col = r.role === 'start' || rng() > 0.55 ? cAmber : cTeal;
    sporeCol[i * 3] = col.r;
    sporeCol[i * 3 + 1] = col.g;
    sporeCol[i * 3 + 2] = col.b;
  }
  const sporeGeo = new THREE.BufferGeometry();
  sporeGeo.setAttribute('position', new THREE.BufferAttribute(sporePos, 3));
  sporeGeo.setAttribute('color', new THREE.BufferAttribute(sporeCol, 3));
  const sporeMat = new THREE.PointsMaterial({
    size: 0.14,
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  sporePoints = new THREE.Points(sporeGeo, sporeMat);
  group.add(sporePoints);

  // 4. Async GLB Kit Loading & Deterministic Architectural / Storytelling Placement
  if (typeof window !== 'undefined' && typeof fetch !== 'undefined') {
    const loader = new GLTFLoader();
    const assetIds = [
      'wall_stone_stack_01',
      'wall_stone_stack_02',
      'rock_outcrop_01',
      'rock_moss_01',
      'rock_moss_ai_01',
      'rock_pillar_01',
      'stalagmite_01',
      'arch_ruin_01',
      'crystal_teal_01',
      'mushroom_glow_01',
      'tent_camp_01',
      'barrel_wood_01',
      'crate_wood_01',
      'lantern_amber_01',
      'brazier_fire_01',
    ] as const;

    Promise.all(
      assetIds.map((id) =>
        loader
          .loadAsync(`./assets_v2/${id}/lod0.glb`)
          .then((g) => [id, g.scene] as const)
          .catch(() => [id, null] as const)
      )
    ).then((entries) => {
      const lib = new Map<string, THREE.Group | null>(entries);

      // 0. Sculpted Stacked-Rock Perimeter & Room Walls replacing flat box slabs!
      const wallA = lib.get('wall_stone_stack_01');
      const wallB = lib.get('wall_stone_stack_02') ?? wallA;
      if (wallA) {
        const spotsA: Placement[] = [];
        const spotsB: Placement[] = [];
        let segIdx = 0;
        for (const seg of manifest.wallSegments) {
          const dx = seg.bx - seg.ax;
          const dz = seg.bz - seg.az;
          const len = Math.hypot(dx, dz);
          if (len < 0.05) continue;
          const yaw = -Math.atan2(dz, dx);
          // Tile cleanly on ~2.0m pitch with gentle scale fit so stacked stones interlock across corners
          const totalSpan = len + seg.radius * 1.4;
          const count = Math.max(1, Math.round(totalSpan / 2.0));
          const stepLen = totalSpan / count;
          const ux = dx / len;
          const uz = dz / len;
          const startX = seg.ax - ux * seg.radius * 0.7;
          const startZ = seg.az - uz * seg.radius * 0.7;
          const scaleX = Math.max(0.75, stepLen / 2.04);
          const scaleZ = Math.max(0.85, (seg.radius * 2.15) / 0.96);

          for (let k = 0; k < count; k++) {
            const px = startX + ux * ((k + 0.5) * stepLen);
            const pz = startZ + uz * ((k + 0.5) * stepLen);
            const hash = Math.abs(Math.imul(segIdx * 31 + k * 17 + 13, 2654435761)) >>> 0;
            const flip = (hash & 1) === 1 ? Math.PI : 0;
            const hJitter = 0.95 + ((hash >>> 4) % 12) * 0.01;
            const placement: Placement = {
              pos: [px, 0, pz],
              rotY: yaw + flip,
              scale: [scaleX, (seg.height / 3.0) * hJitter, scaleZ],
            };
            if (((hash >>> 1) & 1) === 0 || !wallB) {
              spotsA.push(placement);
            } else {
              spotsB.push(placement);
            }
          }
          segIdx++;
        }
        addInstancedOrCloned(group, wallA, spotsA, cutawayUniforms, true, losUniforms, 0.08, theme);
        if (wallB && wallB !== wallA && spotsB.length > 0) {
          addInstancedOrCloned(group, wallB, spotsB, cutawayUniforms, true, losUniforms, 0.08, theme);
        }
      }

      // A. Ruined Stone Arches cleanly framing major room doorways
      const archTpl = lib.get('arch_ruin_01');
      if (archTpl) {
        const archSpots: Placement[] = [];
        const seen = new Set<string>();
        for (const d of manifest.doorways) {
          const key = `${Math.round(d.x / 2)},${Math.round(d.z / 2)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          // axis === 'z' connects rooms along Z (walk N/S, arch spans X -> rotY=0); axis === 'x' spans Z -> rotY=PI/2
          const rotY = d.axis === 'z' ? 0 : Math.PI * 0.5;
          const widthScale = Math.max(0.95, (d.width + 0.4) / 4.2);
          archSpots.push({ pos: [d.x, 0, d.z], rotY, scale: [widthScale, Math.min(1.22, 0.95 + widthScale * 0.12), 1.08] });
        }
        addInstancedOrCloned(group, archTpl, archSpots, cutawayUniforms, true, losUniforms, 0.07, theme);
      }

      // B. Sculpted v2.0 Braziers at all manifest brazier locations
      const brazierTpl = lib.get('brazier_fire_01');
      if (brazierTpl) {
        const bSpots: Placement[] = manifest.braziers.map((b, i) => ({
          pos: [b.x, 0, b.z],
          rotY: (i * 0.7) % (Math.PI * 2),
          scale: [1.05, 1.05, 1.05],
        }));
        addInstancedOrCloned(group, brazierTpl, bSpots, undefined, false, losUniforms, 0.04, theme);
      }

      // C. Natural Sculpted Rock Outcrops (open grounds) & Mossy Pillars (ruin chambers)
      const outcropTpl = lib.get('rock_outcrop_01');
      const pillarTpl = lib.get('rock_pillar_01');
      const outcropSpots: Placement[] = [];
      const pillarSpots: Placement[] = [];
      manifest.pillars.forEach((p, i) => {
        const isChamberPillar = p.roomId !== 0;
        if (!isChamberPillar && outcropTpl) {
          outcropSpots.push({
            pos: [p.x, 0, p.z],
            rotY: i * 1.37,
            scale: [p.radius * 1.06, 0.88 + (i % 3) * 0.10, p.radius * 1.06],
          });
        } else if (pillarTpl) {
          pillarSpots.push({
            pos: [p.x, 0, p.z],
            rotY: i * 1.15,
            scale: [p.radius * 1.12, 0.92, p.radius * 1.12],
          });
        }
      });
      if (outcropTpl && outcropSpots.length > 0) {
        addInstancedOrCloned(group, outcropTpl, outcropSpots, cutawayUniforms, true, losUniforms, 0.05, theme);
      }
      if (pillarTpl && pillarSpots.length > 0) {
        addInstancedOrCloned(group, pillarTpl, pillarSpots, cutawayUniforms, true, losUniforms, 0.05, theme);
      }

      // D. Explorer's Landing Camp anchored cleanly around playerStart (clear of south stacked rock wall!)
      const startRoom = manifest.rooms.find((r) => r.role === 'start');
      if (startRoom) {
        const px = manifest.playerStart.x;
        const pz = manifest.playerStart.z;
        const campZ = Math.min(startRoom.maxZ - 4.2, pz + 2.8);
        const tx = Math.max(startRoom.minX + 3.5, px - 5.2);
        const tz = campZ;
        const tentTpl = lib.get('tent_camp_01');
        if (tentTpl) {
          addInstancedOrCloned(group, tentTpl, [{ pos: [tx, 0, tz], rotY: 0.42, scale: [0.95, 0.95, 0.95] }], undefined, false, losUniforms, 0.05, theme);
        }
        const lanternTpl = lib.get('lantern_amber_01');
        if (lanternTpl) {
          addInstancedOrCloned(group, lanternTpl, [
            { pos: [tx + 2.4, 0, tz - 0.9], rotY: 0.3, scale: [1.25, 1.25, 1.25] },
            { pos: [px + 4.4, 0, campZ - 0.8], rotY: 1.1, scale: [1.25, 1.25, 1.25] },
          ], undefined, false, losUniforms, 0.05, theme);
          const campLight = new THREE.PointLight('#ffaa4f', 8.5, 17.5, 1.45);
          campLight.position.set(tx + 2.2, 1.75, tz - 0.8);
          group.add(campLight);
          accentLights.push({ light: campLight, baseIntensity: 8.5, phase: 0.4, x: tx + 2.2, z: tz - 0.8 });
        }
        const crateTpl = lib.get('crate_wood_01');
        if (crateTpl) {
          addInstancedOrCloned(group, crateTpl, [
            { pos: [px + 5.6, 0, campZ + 0.5], rotY: 0.25, scale: [1.05, 1.05, 1.05] },
            { pos: [px + 4.6, 0, campZ + 0.8], rotY: -0.18, scale: [0.92, 0.92, 0.92] },
            { pos: [tx - 1.9, 0, tz + 0.6], rotY: 0.62, scale: [0.96, 0.96, 0.96] },
          ], undefined, false, losUniforms, 0.05, theme);
        }
        const barrelTpl = lib.get('barrel_wood_01');
        if (barrelTpl) {
          addInstancedOrCloned(group, barrelTpl, [
            { pos: [tx - 1.6, 0, tz - 1.2], rotY: 0.5, scale: [1.1, 1.1, 1.1] },
            { pos: [px + 6.4, 0, campZ - 0.3], rotY: 1.7, scale: [1.0, 1.0, 1.0] },
          ], undefined, false, losUniforms, 0.05, theme);
        }
      }

      // E. Crystal Cove & Sanctum Crystals + Glowing Mushrooms
      const crystalTpl = lib.get('crystal_teal_01');
      const mushTpl = lib.get('mushroom_glow_01');
      const crystalSpots: Placement[] = [];
      const mushSpots: Placement[] = [];

      if (crystalRoom) {
        const cx = (crystalRoom.minX + crystalRoom.maxX) * 0.5 - 1.2;
        const cz = (crystalRoom.minZ + crystalRoom.maxZ) * 0.5 + 1.6;
        crystalSpots.push(
          { pos: [cx - 2.2, 0, cz - 1.4], rotY: 0.4, scale: [1.35, 1.35, 1.35] },
          { pos: [cx + 2.0, 0, cz + 1.8], rotY: 2.1, scale: [1.1, 1.1, 1.1] },
          { pos: [cx - 1.4, 0, cz + 2.3], rotY: 4.0, scale: [0.95, 0.95, 0.95] },
          { pos: [crystalRoom.minX + 1.4, 0, crystalRoom.minZ + 1.6], rotY: 1.2, scale: [1.2, 1.2, 1.2] }
        );
        mushSpots.push(
          { pos: [cx + 2.6, 0, cz - 1.8], rotY: 0.6, scale: [1.2, 1.2, 1.2] },
          { pos: [crystalRoom.maxX - 1.6, 0, crystalRoom.minZ + 1.5], rotY: 2.4, scale: [1.1, 1.1, 1.1] }
        );
      }

      // Sanctum exit room crystals framing the Extraction Seam
      const exitRoom = manifest.rooms.find((r) => r.role === 'exit');
      if (exitRoom) {
        crystalSpots.push(
          { pos: [exitRoom.minX + 1.6, 0, exitRoom.minZ + 1.8], rotY: 0.8, scale: [1.4, 1.4, 1.4] },
          { pos: [exitRoom.maxX - 1.6, 0, exitRoom.minZ + 1.8], rotY: 2.9, scale: [1.4, 1.4, 1.4] }
        );
        mushSpots.push(
          { pos: [exitRoom.minX + 2.2, 0, exitRoom.maxZ - 1.6], rotY: 1.5, scale: [1.15, 1.15, 1.15] },
          { pos: [exitRoom.maxX - 2.2, 0, exitRoom.maxZ - 1.6], rotY: 3.4, scale: [1.15, 1.15, 1.15] }
        );
      }

      if (crystalTpl) addInstancedOrCloned(group, crystalTpl, crystalSpots, undefined, false, losUniforms, 0.02, theme);
      if (mushTpl) addInstancedOrCloned(group, mushTpl, mushSpots, undefined, false, losUniforms, 0.02, theme);

      // F. Mossy Boulders (both procedural rock_moss_01 AND AI rock_moss_ai_01!), Stalagmites & Vault Crates
      const rockTpl = lib.get('rock_moss_01');
      const aiRockTpl = lib.get('rock_moss_ai_01');
      const stalTpl = lib.get('stalagmite_01');
      const crateTpl = lib.get('crate_wood_01');
      const barrelTpl = lib.get('barrel_wood_01');

      const rockSpots: Placement[] = [];
      const aiRockSpots: Placement[] = [];
      const stalSpots: Placement[] = [];
      const extraCrates: Placement[] = [];
      const extraBarrels: Placement[] = [];

      manifest.rooms.forEach((r, idx) => {
        if (r.role === 'tunnel') return;
        const corners: [number, number][] = [
          [r.minX + 1.4, r.minZ + 1.4],
          [r.maxX - 1.4, r.minZ + 1.4],
          [r.minX + 1.4, r.maxZ - 1.4],
          [r.maxX - 1.4, r.maxZ - 1.4],
        ];
        corners.forEach(([cx, cz], cIdx) => {
          if (!isClearSpot(cx, cz, 1.7)) return;
          if (r.role === 'side' && r.name.toLowerCase().includes('vault') && cIdx < 2) {
            extraCrates.push({ pos: [cx, 0, cz], rotY: cIdx * 0.5, scale: [1.05, 1.05, 1.05] });
            extraBarrels.push({ pos: [cx + (cx > 0 ? -0.9 : 0.9), 0, cz], rotY: 1.1, scale: [1.0, 1.0, 1.0] });
          } else if ((idx + cIdx) % 3 === 0) {
            aiRockSpots.push({ pos: [cx, 0, cz], rotY: (idx + cIdx) * 1.3, scale: [0.95, 0.92, 0.95] });
          } else {
            rockSpots.push({ pos: [cx, 0, cz], rotY: (idx + cIdx) * 0.9, scale: [0.95, 0.92, 0.95] });
          }
        });

        // Outer cavern framing stalagmites & boulders STRICTLY outside all room/tunnel bounds
        for (const [ox, oz] of [
          [r.minX - 2.6, (r.minZ + r.maxZ) * 0.5 - 2.2],
          [r.maxX + 2.6, (r.minZ + r.maxZ) * 0.5 + 2.2],
          [(r.minX + r.maxX) * 0.5, r.minZ - 2.8],
          [(r.minX + r.maxX) * 0.5, r.maxZ + 2.8],
        ]) {
          if (isOutsideAllRooms(ox, oz, 1.5)) {
            stalSpots.push({ pos: [ox, -0.2, oz], rotY: (ox + oz) * 0.4, scale: [1.2, 1.15, 1.2] });
          }
          const rx = ox + (ox < 0 ? -1.5 : 1.5);
          const rz = oz + 1.5;
          if (isOutsideAllRooms(rx, rz, 1.5)) {
            rockSpots.push({ pos: [rx, -0.1, rz], rotY: ox * 0.7, scale: [1.3, 1.1, 1.2] });
          }
        }
      });

      if (rockTpl) addInstancedOrCloned(group, rockTpl, rockSpots, undefined, false, losUniforms, 0.11, theme);
      if (aiRockTpl) addInstancedOrCloned(group, aiRockTpl, aiRockSpots, undefined, false, losUniforms, 0.06, theme);
      if (stalTpl) addInstancedOrCloned(group, stalTpl, stalSpots, undefined, false, losUniforms, 0.11, theme);
      if (crateTpl && extraCrates.length > 0) addInstancedOrCloned(group, crateTpl, extraCrates, undefined, false, losUniforms, 0.05, theme);
      if (barrelTpl && extraBarrels.length > 0) addInstancedOrCloned(group, barrelTpl, extraBarrels, undefined, false, losUniforms, 0.05, theme);
    });
  }

  return {
    group,
    update(elapsed: number) {
      for (const m of mistPlanes) {
        m.mesh.position.x = m.baseX + Math.sin(elapsed * 0.35 + m.phase) * m.amp;
        m.mesh.position.z = m.baseZ + Math.cos(elapsed * 0.28 + m.phase) * (m.amp * 0.6);
      }
      for (const w of waterMeshes) {
        w.rotation.z = elapsed * 0.06;
      }
      for (const al of accentLights) {
        const vis = los ? los.sampleVisibility(al.x, al.z) : 1.0;
        al.light.intensity = al.baseIntensity * vis * (0.92 + 0.08 * Math.sin(elapsed * 3.8 + al.phase));
      }
      if (sporePoints && sporeBaseY) {
        const pos = sporePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < sporeBaseY.length; i++) {
          pos.setY(i, sporeBaseY[i] + Math.sin(elapsed * 1.1 + i * 0.9) * 0.24);
        }
        pos.needsUpdate = true;
      }
    },
    dispose() {
      exterior.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    },
  };
}
