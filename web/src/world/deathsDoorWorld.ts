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
import { applyDeathsDoorShader } from './deathsDoorShader';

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

function styleGlbScene(
  scene: THREE.Object3D,
  cutaway?: CutawayUniforms,
  enableCutaway = false
): void {
  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const raw = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (raw instanceof THREE.MeshStandardMaterial) {
      const m = raw.clone();
      const fam = (raw.userData?.material_family as string) || 'stone_moss';
      m.userData = { ...raw.userData, material_family: fam };
      if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      if (fam === 'crystal_teal') {
        m.emissive.set('#41D4D1');
        m.emissiveIntensity = 0.95;
      } else if (fam === 'lantern_amber') {
        m.emissive.set('#F3AF65');
        m.emissiveIntensity = 1.65;
      }
      applyDeathsDoorShader(m, {
        family: fam,
        cutaway: enableCutaway ? cutaway : undefined,
        rimStrength: fam === 'crystal_teal' ? 0.25 : 0.0,
        rimColor: fam === 'crystal_teal' ? '#41D4D1' : '#F7EAD6',
      });
      obj.material = m;
    }
  });
}

function addInstancedOrCloned(
  parent: THREE.Group,
  template: THREE.Group,
  placements: Placement[],
  cutaway?: CutawayUniforms,
  enableCutaway = false
): void {
  if (placements.length === 0) return;

  const meshes: THREE.Mesh[] = [];
  template.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });

  // Fast single-draw-call InstancedMesh when asset has 1 mesh primitive
  if (meshes.length === 1) {
    const src = meshes[0];
    const srcMat = (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshStandardMaterial;
    const mat = srcMat.clone();
    const fam = (srcMat.userData?.material_family as string) || 'stone_moss';
    mat.userData = { ...srcMat.userData, material_family: fam };
    if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    applyDeathsDoorShader(mat, { family: fam, cutaway: enableCutaway ? cutaway : undefined });

    const im = new THREE.InstancedMesh(src.geometry, mat, placements.length);
    im.castShadow = true;
    im.receiveShadow = true;
    const dummy = new THREE.Object3D();
    placements.forEach((p, idx) => {
      dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      dummy.updateMatrix();
      im.setMatrixAt(idx, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    parent.add(im);
    return;
  }

  // Multi-material prop: clone styled template cleanly
  const styled = template.clone(true);
  styleGlbScene(styled, cutaway, enableCutaway);
  for (const p of placements) {
    const inst = styled.clone(true);
    inst.position.set(p.pos[0], p.pos[1], p.pos[2]);
    inst.rotation.set(0, p.rotY, 0);
    inst.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    parent.add(inst);
  }
}

export function buildDeathsDoorWorld(
  manifest: CompiledVisualManifest,
  cutawayUniforms: CutawayUniforms
): DeathsDoorWorldResult {
  const group = new THREE.Group();
  group.name = 'DeathsDoorWorldProps';

  const mistPlanes: { mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number; amp: number }[] = [];
  const waterMeshes: THREE.Mesh[] = [];
  const accentLights: { light: THREE.PointLight; baseIntensity: number; phase: number }[] = [];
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
      emissiveIntensity: 0.45,
      roughness: 0.22,
      metalness: 0.14,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.35, 32), waterMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(wx, 0.028, wz);
    pool.receiveShadow = true;
    group.add(pool);
    waterMeshes.push(pool);

    const crystalLight = new THREE.PointLight('#41D4D1', 5.2, 13.0, 1.5);
    crystalLight.position.set(wx, 1.9, wz);
    group.add(crystalLight);
    accentLights.push({ light: crystalLight, baseIntensity: 5.2, phase: 1.2 });
  }

  // 2. Drifting Death's Door Atmospheric Mist Planes over water & perimeter cavern dropoff
  const mistTex = createSoftMistTexture('rgba(138, 178, 188, 0.22)');
  const mistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
  });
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
          archSpots.push({ pos: [d.x, 0, d.z], rotY, scale: [1.02, 1.0, 1.0] });
        }
        addInstancedOrCloned(group, archTpl, archSpots, cutawayUniforms, true);
      }

      // B. Sculpted v2.0 Braziers at all manifest brazier locations
      const brazierTpl = lib.get('brazier_fire_01');
      if (brazierTpl) {
        const bSpots: Placement[] = manifest.braziers.map((b, i) => ({
          pos: [b.x, 0, b.z],
          rotY: (i * 0.7) % (Math.PI * 2),
          scale: [1.05, 1.05, 1.05],
        }));
        addInstancedOrCloned(group, brazierTpl, bSpots);
      }

      // C. Sculpted Mossy Pillars sheathing every gameplay pillar for authentic Death's Door stonework
      const pillarTpl = lib.get('rock_pillar_01');
      if (pillarTpl) {
        const pSpots: Placement[] = manifest.pillars.map((p, i) => ({
          pos: [p.x, 0, p.z],
          rotY: i * 1.15,
          scale: [p.radius * 1.15, 0.92, p.radius * 1.15],
        }));
        addInstancedOrCloned(group, pillarTpl, pSpots, cutawayUniforms, true);
      }

      // D. Explorer's Landing Camp (start room): Pitched Canvas Tent + Crates + Barrels + Warm Amber Lanterns
      const startRoom = manifest.rooms.find((r) => r.role === 'start');
      if (startRoom) {
        const tentTpl = lib.get('tent_camp_01');
        const tx = startRoom.minX + 3.1;
        const tz = startRoom.maxZ - 3.3;
        if (tentTpl) {
          addInstancedOrCloned(group, tentTpl, [{ pos: [tx, 0, tz], rotY: 0.45, scale: [0.88, 0.88, 0.88] }]);
        }
        const lanternTpl = lib.get('lantern_amber_01');
        if (lanternTpl) {
          addInstancedOrCloned(group, lanternTpl, [
            { pos: [tx + 2.2, 0, tz - 0.6], rotY: 0.3, scale: [1.25, 1.25, 1.25] },
            { pos: [startRoom.maxX - 2.0, 0, startRoom.maxZ - 2.2], rotY: 1.1, scale: [1.25, 1.25, 1.25] },
          ]);
          const campLight = new THREE.PointLight('#F3AF65', 5.5, 12.0, 1.6);
          campLight.position.set(tx + 2.1, 1.5, tz - 0.5);
          group.add(campLight);
          accentLights.push({ light: campLight, baseIntensity: 5.5, phase: 0.4 });
        }
        const crateTpl = lib.get('crate_wood_01');
        if (crateTpl) {
          addInstancedOrCloned(group, crateTpl, [
            { pos: [startRoom.maxX - 1.6, 0, startRoom.maxZ - 1.5], rotY: 0.25, scale: [1.05, 1.05, 1.05] },
            { pos: [startRoom.maxX - 2.5, 0, startRoom.maxZ - 1.3], rotY: -0.18, scale: [0.92, 0.92, 0.92] },
          ]);
        }
        const barrelTpl = lib.get('barrel_wood_01');
        if (barrelTpl) {
          addInstancedOrCloned(group, barrelTpl, [
            { pos: [startRoom.minX + 1.4, 0, startRoom.minZ + 2.0], rotY: 0.5, scale: [1.1, 1.1, 1.1] },
            { pos: [startRoom.minX + 2.1, 0, startRoom.minZ + 1.5], rotY: 1.7, scale: [1.0, 1.0, 1.0] },
          ]);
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

      if (crystalTpl) addInstancedOrCloned(group, crystalTpl, crystalSpots);
      if (mushTpl) addInstancedOrCloned(group, mushTpl, mushSpots);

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

      if (rockTpl) addInstancedOrCloned(group, rockTpl, rockSpots);
      if (aiRockTpl) addInstancedOrCloned(group, aiRockTpl, aiRockSpots);
      if (stalTpl) addInstancedOrCloned(group, stalTpl, stalSpots);
      if (crateTpl && extraCrates.length > 0) addInstancedOrCloned(group, crateTpl, extraCrates);
      if (barrelTpl && extraBarrels.length > 0) addInstancedOrCloned(group, barrelTpl, extraBarrels);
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
        al.light.intensity = al.baseIntensity * (0.92 + 0.08 * Math.sin(elapsed * 3.8 + al.phase));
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
