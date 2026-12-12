import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { elfHeadGear } from './frostveilElves';

export type GearSlot = 'weapon' | 'offhand' | 'head';

interface PartSpec {
  geo: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function buildMergedGear(parts: PartSpec[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const tmpColor = new THREE.Color();
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    p.geo.dispose();
    g.deleteAttribute('uv');

    pos.set(p.pos?.[0] ?? 0, p.pos?.[1] ?? 0, p.pos?.[2] ?? 0);
    euler.set(p.rot?.[0] ?? 0, p.rot?.[1] ?? 0, p.rot?.[2] ?? 0);
    quat.setFromEuler(euler);
    scl.set(p.scale?.[0] ?? 1, p.scale?.[1] ?? 1, p.scale?.[2] ?? 1);
    mat.compose(pos, quat, scl);
    g.applyMatrix4(mat);
    g.computeVertexNormals();

    tmpColor.set(p.color);
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) {
    throw new Error('gearCatalog: mergeGeometries failed');
  }
  merged.computeBoundingSphere();
  return merged;
}

// ============================================================================
// WEAPONS (grip at origin, blade/shaft extends along local +Y)
// ============================================================================

function makeHeavyLongsword(tier: 1 | 2 | 3): THREE.BufferGeometry {
  // Two-handed heavy longsword / greatsword proportions (extended grip, bold crossguard, long diamond blade)
  const bladeCol = tier === 1 ? '#cfd8e4' : tier === 2 ? '#e5eef8' : '#f7e5a8';
  const bolsterCol = tier === 1 ? '#5e6b7d' : tier === 2 ? '#8ca0ba' : '#a869f0';
  const guardCol = tier === 1 ? '#8c7a5b' : tier === 2 ? '#cfa24e' : '#f2c14e';
  const gripCol = tier === 1 ? '#4d311d' : tier === 2 ? '#2c2938' : '#3a224d';
  const bladeLen = tier === 1 ? 1.42 : tier === 2 ? 1.54 : 1.72;
  const bladeW = tier === 1 ? 0.21 : tier === 2 ? 0.23 : 0.27;

  const mainBlade = new THREE.CylinderGeometry(bladeW * 0.48, bladeW * 0.72, bladeLen, 4);
  mainBlade.rotateY(Math.PI * 0.25);
  mainBlade.scale(1.0, 1.0, 0.40);

  const bladeTip = new THREE.ConeGeometry(bladeW * 0.48, 0.36, 4);
  bladeTip.rotateY(Math.PI * 0.25);
  bladeTip.scale(1.0, 1.0, 0.40);

  const parts: PartSpec[] = [
    // Heavy counterbalance pommel
    { geo: new THREE.OctahedronGeometry(0.10, 0), color: guardCol, pos: [0, -0.34, 0] },
    // Extended two-handed leather-wrapped hilt
    { geo: new THREE.CylinderGeometry(0.048, 0.054, 0.48, 6), color: gripCol, pos: [0, -0.08, 0] },
    // Wide two-handed crossguard
    { geo: new THREE.BoxGeometry(tier === 3 ? 0.62 : 0.52, 0.10, 0.13), color: guardCol, pos: [0, 0.18, 0] },
    // Ricasso / fuller bolster
    { geo: new THREE.BoxGeometry(bladeW * 0.90, 0.18, 0.10), color: bolsterCol, pos: [0, 0.29, 0] },
    // Faceted heavy longsword blade
    { geo: mainBlade, color: bladeCol, pos: [0, 0.38 + bladeLen * 0.5, 0] },
    // Faceted tip
    { geo: bladeTip, color: bladeCol, pos: [0, 0.38 + bladeLen + 0.18, 0] },
  ];

  if (tier === 3) {
    // Winged gilded quillons & runic fuller accents for T3-T5 greatswords
    parts.push(
      { geo: new THREE.ConeGeometry(0.08, 0.24, 4), color: '#ffd966', pos: [0.33, 0.25, 0], rot: [0, 0, -0.45] },
      { geo: new THREE.ConeGeometry(0.08, 0.24, 4), color: '#ffd966', pos: [-0.33, 0.25, 0], rot: [0, 0, 0.45] }
    );
  }
  return buildMergedGear(parts);
}

function makeBow(upgraded: boolean, bare = false): THREE.BufferGeometry {
  const wood = upgraded ? '#2a6b4f' : '#784c2a';
  const tip = upgraded ? '#5cf2a9' : '#c9b489';
  const stringCol = upgraded ? '#94ffd0' : '#d6cfc2';
  const scale = upgraded ? 1.18 : 0.96;

  const parts: PartSpec[] = [
    // Grip
    { geo: new THREE.CylinderGeometry(0.036, 0.036, 0.26, 6), color: '#452c1a', pos: [0, 0.0, 0] },
    // Upper limb
    { geo: new THREE.BoxGeometry(0.06, 0.55 * scale, 0.07), color: wood, pos: [0, 0.34 * scale, 0.12], rot: [-0.38, 0, 0] },
    // Lower limb
    { geo: new THREE.BoxGeometry(0.06, 0.55 * scale, 0.07), color: wood, pos: [0, -0.34 * scale, 0.12], rot: [0.38, 0, 0] },
    // Recurve upper tip
    { geo: new THREE.BoxGeometry(0.055, 0.26 * scale, 0.06), color: tip, pos: [0, 0.64 * scale, 0.18], rot: [0.25, 0, 0] },
    // Recurve lower tip
    { geo: new THREE.BoxGeometry(0.055, 0.26 * scale, 0.06), color: tip, pos: [0, -0.64 * scale, 0.18], rot: [-0.25, 0, 0] },
    // Bowstring
    { geo: new THREE.CylinderGeometry(0.012, 0.012, 1.32 * scale, 4), color: stringCol, pos: [0, 0, 0.11] },
  ];
  if (!bare) parts.push(
    { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.78, 5), color: '#b58d59', pos: [0, 0.04, 0.42], rot: [Math.PI * 0.5, 0, 0] },
    { geo: new THREE.ConeGeometry(0.045, 0.14, 4), color: tip, pos: [0, 0.04, 0.84], rot: [Math.PI * 0.5, 0, 0] },
  );
  return buildMergedGear(parts);
}

function makeStaff(upgraded: boolean): THREE.BufferGeometry {
  const shaft = upgraded ? '#2d234a' : '#6b4728';
  const metal = upgraded ? '#f0be52' : '#9c8353';
  const crystal = upgraded ? '#a970ff' : '#ff8c38';
  const core = upgraded ? '#f2d9ff' : '#ffe399';
  const parts: PartSpec[] = [
    // Main shaft
    { geo: new THREE.CylinderGeometry(0.042, 0.052, 1.72, 6), color: shaft, pos: [0, 0.55, 0] },
    // Collar
    { geo: new THREE.CylinderGeometry(0.085, 0.062, 0.14, 6), color: metal, pos: [0, 1.36, 0] },
    // Arcane orb / crystal
    { geo: new THREE.OctahedronGeometry(upgraded ? 0.19 : 0.15, 0), color: crystal, pos: [0, 1.56, 0] },
    // Inner hot core diamond
    { geo: new THREE.OctahedronGeometry(0.09, 0), color: core, pos: [0, 1.56, 0], rot: [0.4, 0.6, 0.3] },
  ];

  if (upgraded) {
    // Floating golden cage ring & crown prongs
    parts.push(
      { geo: new THREE.TorusGeometry(0.24, 0.032, 5, 6), color: '#f5c758', pos: [0, 1.56, 0], rot: [0.25, 0, 0] },
      { geo: new THREE.ConeGeometry(0.045, 0.24, 4), color: metal, pos: [0.16, 1.48, 0], rot: [0, 0, -0.35] },
      { geo: new THREE.ConeGeometry(0.045, 0.24, 4), color: metal, pos: [-0.16, 1.48, 0], rot: [0, 0, 0.35] }
    );
  } else {
    parts.push(
      { geo: new THREE.BoxGeometry(0.04, 0.24, 0.04), color: metal, pos: [0.11, 1.48, 0], rot: [0, 0, -0.25] },
      { geo: new THREE.BoxGeometry(0.04, 0.24, 0.04), color: metal, pos: [-0.11, 1.48, 0], rot: [0, 0, 0.25] }
    );
  }
  return buildMergedGear(parts);
}

// Enemy weapons
function makeGruntCleaver(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.04, 0.045, 0.32, 6), color: '#4d3221', pos: [0, 0.02, 0] },
    { geo: new THREE.BoxGeometry(0.22, 0.07, 0.09), color: '#4f4844', pos: [0, 0.2, 0] },
    { geo: new THREE.BoxGeometry(0.20, 0.78, 0.06), color: '#8a7a72', pos: [0.02, 0.62, 0] },
    { geo: new THREE.BoxGeometry(0.25, 0.26, 0.065), color: '#a86952', pos: [0.04, 0.96, 0], rot: [0, 0, -0.18] },
  ]);
}

function makeBulwarkMaul(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.048, 0.056, 1.25, 6), color: '#4a3525', pos: [0, 0.45, 0] },
    { geo: new THREE.BoxGeometry(0.46, 0.32, 0.30), color: '#585e6b', pos: [0, 1.08, 0] },
    { geo: new THREE.BoxGeometry(0.52, 0.10, 0.34), color: '#b58a42', pos: [0, 1.08, 0] },
    { geo: new THREE.ConeGeometry(0.08, 0.22, 4), color: '#8f98a8', pos: [0, 1.32, 0] },
  ]);
}

function makeLamplighterStaff(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.04, 0.048, 1.65, 6), color: '#42322b', pos: [0, 0.56, 0] },
    { geo: new THREE.BoxGeometry(0.05, 0.24, 0.36), color: '#a87b39', pos: [0, 1.36, 0.14] },
    // Hanging brass lantern cage
    { geo: new THREE.CylinderGeometry(0.14, 0.11, 0.28, 6), color: '#ff9c38', pos: [0, 1.18, 0.28] },
    { geo: new THREE.ConeGeometry(0.17, 0.12, 6), color: '#b58438', pos: [0, 1.36, 0.28] },
  ]);
}

function makeWretchClaw(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.BoxGeometry(0.18, 0.16, 0.16), color: '#594b4d', pos: [0, 0.06, 0] },
    { geo: new THREE.ConeGeometry(0.04, 0.48, 4), color: '#c9bfb2', pos: [-0.06, 0.34, 0.06], rot: [0.35, 0, 0.1] },
    { geo: new THREE.ConeGeometry(0.04, 0.54, 4), color: '#d6ccc0', pos: [0.0, 0.38, 0.08], rot: [0.3, 0, 0] },
    { geo: new THREE.ConeGeometry(0.04, 0.46, 4), color: '#c9bfb2', pos: [0.06, 0.34, 0.06], rot: [0.35, 0, -0.1] },
  ]);
}

function makeBellwardenHammer(): THREE.BufferGeometry {
  return buildMergedGear([
    // Massive iron haft
    { geo: new THREE.CylinderGeometry(0.058, 0.072, 1.68, 6), color: '#382c2b', pos: [0, 0.62, 0] },
    // Greatbell head (flared bell cylinder)
    { geo: new THREE.CylinderGeometry(0.24, 0.38, 0.62, 7), color: '#4d4854', pos: [0, 1.44, 0.06], rot: [Math.PI * 0.5, 0, 0] },
    // Gilded bronze bell bands
    { geo: new THREE.CylinderGeometry(0.26, 0.29, 0.10, 7), color: '#d9a441', pos: [0, 1.44, -0.14], rot: [Math.PI * 0.5, 0, 0] },
    { geo: new THREE.CylinderGeometry(0.36, 0.40, 0.11, 7), color: '#d9a441', pos: [0, 1.44, 0.26], rot: [Math.PI * 0.5, 0, 0] },
    // Glowing molten clapper / fissure core
    { geo: new THREE.OctahedronGeometry(0.16, 0), color: '#ff6a2b', pos: [0, 1.44, 0.34] },
  ]);
}

function makeDummyCrossbar(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.BoxGeometry(0.10, 0.55, 0.10), color: '#785732', pos: [0, 0.18, 0] },
    { geo: new THREE.BoxGeometry(0.34, 0.12, 0.12), color: '#a8844c', pos: [0, 0.36, 0] },
  ]);
}

// ============================================================================
// OFFHANDS (attached to offhandSocket on leftArm)
// ============================================================================

function makeBuckler(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.28, 0.28, 0.07, 8), color: '#7a5230', pos: [0, 0, 0.04], rot: [Math.PI * 0.5, 0, 0] },
    { geo: new THREE.TorusGeometry(0.27, 0.035, 5, 8), color: '#7f8a96', pos: [0, 0, 0.04] },
    { geo: new THREE.OctahedronGeometry(0.10, 0), color: '#c4cdd6', pos: [0, 0, 0.09] },
  ]);
}

function makeHeaterShield(gilded: boolean): THREE.BufferGeometry {
  const body = gilded ? '#374869' : '#6c7a8c';
  const rim = gilded ? '#e8b94f' : '#aeb8c4';
  const crest = gilded ? '#ffd973' : '#4a6ea8';
  const w = gilded ? 0.56 : 0.46;
  const h = gilded ? 0.74 : 0.62;

  return buildMergedGear([
    { geo: new THREE.BoxGeometry(w, h * 0.65, 0.08), color: body, pos: [0, 0.08, 0.04] },
    { geo: new THREE.ConeGeometry(w * 0.56, h * 0.45, 4), color: body, pos: [0, -h * 0.34, 0.04], rot: [0, Math.PI * 0.25, Math.PI] },
    // Rim trim
    { geo: new THREE.BoxGeometry(w + 0.05, 0.07, 0.095), color: rim, pos: [0, 0.08 + h * 0.32, 0.045] },
    // Central crest & ribs
    { geo: new THREE.BoxGeometry(0.10, h * 0.68, 0.11), color: crest, pos: [0, -0.02, 0.06] },
    { geo: new THREE.BoxGeometry(w * 0.65, 0.09, 0.11), color: crest, pos: [0, 0.12, 0.06] },
  ]);
}

function makeQuiver(upgraded: boolean): THREE.BufferGeometry {
  const leather = upgraded ? '#255c42' : '#6b472b';
  const fletch = upgraded ? '#69ffb8' : '#d4c9a8';
  const trim = upgraded ? '#e6be53' : '#96764c';
  return buildMergedGear([
    // Quiver tube slung slightly behind shoulder/arm
    { geo: new THREE.CylinderGeometry(0.10, 0.075, 0.58, 6), color: leather, pos: [-0.04, 0.16, -0.22], rot: [0.3, 0, -0.35] },
    { geo: new THREE.CylinderGeometry(0.11, 0.11, 0.06, 6), color: trim, pos: [0.06, 0.40, -0.14], rot: [0.3, 0, -0.35] },
    // Three emerald-fletched arrows sticking out
    { geo: new THREE.ConeGeometry(0.05, 0.18, 4), color: fletch, pos: [0.06, 0.50, -0.12], rot: [0.3, 0, -0.35] },
    { geo: new THREE.ConeGeometry(0.05, 0.18, 4), color: fletch, pos: [0.12, 0.48, -0.16], rot: [0.25, 0, -0.45] },
    { geo: new THREE.ConeGeometry(0.05, 0.18, 4), color: fletch, pos: [0.01, 0.49, -0.18], rot: [0.35, 0, -0.25] },
  ]);
}

function makeBulwarkTowerShield(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.BoxGeometry(0.62, 0.96, 0.11), color: '#3b3e47', pos: [0.04, -0.02, 0.06] },
    { geo: new THREE.BoxGeometry(0.66, 0.11, 0.13), color: '#a87d39', pos: [0.04, 0.42, 0.07] },
    { geo: new THREE.BoxGeometry(0.66, 0.11, 0.13), color: '#a87d39', pos: [0.04, -0.44, 0.07] },
    { geo: new THREE.OctahedronGeometry(0.15, 0), color: '#c79948', pos: [0.04, 0.02, 0.14] },
  ]);
}

// ============================================================================
// HEADGEAR (attached to headSocket)
// ============================================================================

function makeKnightHelm(tier: 1 | 2 | 3): THREE.BufferGeometry {
  const steel = tier === 1 ? '#7d8691' : tier === 2 ? '#a5b2c2' : '#ced8e3';
  const trim = tier === 1 ? '#545b63' : tier === 2 ? '#d4a64a' : '#ffd257';
  const parts: PartSpec[] = [
    { geo: new THREE.CylinderGeometry(0.24, 0.26, 0.40, 6), color: steel, pos: [0, 0.07, 0] },
    { geo: new THREE.BoxGeometry(0.32, 0.06, 0.11), color: '#1b1f26', pos: [0, 0.06, 0.21] },
    { geo: new THREE.BoxGeometry(0.07, 0.22, 0.11), color: '#1b1f26', pos: [0, -0.02, 0.21] },
    // Brow band
    { geo: new THREE.CylinderGeometry(0.255, 0.255, 0.06, 6), color: trim, pos: [0, 0.16, 0] },
  ];
  if (tier >= 2) {
    // Crested ridge
    parts.push({ geo: new THREE.BoxGeometry(0.08, 0.14, 0.36), color: trim, pos: [0, 0.30, -0.02] });
  }
  if (tier === 3) {
    // Tall golden plume
    parts.push({ geo: new THREE.BoxGeometry(0.09, 0.28, 0.44), color: '#ffcf4d', pos: [0, 0.40, -0.08], rot: [-0.22, 0, 0] });
  }
  return buildMergedGear(parts);
}

function makeRangerHood(upgraded: boolean): THREE.BufferGeometry {
  const cloth = upgraded ? '#247850' : '#4a6b48';
  const trim = upgraded ? '#e6be53' : '#7a5a35';
  return buildMergedGear([
    { geo: new THREE.ConeGeometry(0.34, 0.56, 6), color: cloth, pos: [0, 0.16, -0.08], rot: [-0.42, 0, 0] },
    { geo: new THREE.TorusGeometry(0.23, 0.075, 5, 7), color: cloth, pos: [0, 0.04, 0.06] },
    { geo: new THREE.BoxGeometry(0.34, 0.055, 0.16), color: trim, pos: [0, 0.17, 0.15], rot: [0.18, 0, 0] },
  ]);
}

function makeWizardHat(upgraded: boolean): THREE.BufferGeometry {
  const cloth = upgraded ? '#48348c' : '#3a346e';
  const band = upgraded ? '#f2c14e' : '#b88b3d';
  const gem = upgraded ? '#d88aff' : '#ff944d';
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.44, 0.48, 0.065, 8), color: cloth, pos: [0, 0.17, 0] },
    { geo: new THREE.CylinderGeometry(0.26, 0.28, 0.09, 8), color: band, pos: [0, 0.23, 0] },
    { geo: new THREE.ConeGeometry(0.26, 0.68, 7), color: cloth, pos: [0, 0.54, -0.05], rot: [-0.2, 0, 0] },
    { geo: new THREE.OctahedronGeometry(0.065, 0), color: gem, pos: [0, 0.24, 0.26] },
  ]);
}

function makeBossCrown(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.25, 0.27, 0.34, 6), color: '#383440', pos: [0, 0.08, 0] },
    { geo: new THREE.CylinderGeometry(0.27, 0.27, 0.09, 6), color: '#d9a441', pos: [0, 0.22, 0] },
    // Left and right iron horns
    { geo: new THREE.ConeGeometry(0.08, 0.42, 5), color: '#d9a441', pos: [0.24, 0.36, 0.02], rot: [0.1, 0, -0.55] },
    { geo: new THREE.ConeGeometry(0.08, 0.42, 5), color: '#d9a441', pos: [-0.24, 0.36, 0.02], rot: [0.1, 0, 0.55] },
    // Central bell crest
    { geo: new THREE.ConeGeometry(0.09, 0.24, 5), color: '#ff6a2b', pos: [0, 0.34, 0.16], rot: [0.25, 0, 0] },
  ]);
}

function makeGruntHelm(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.23, 0.26, 0.24, 6), color: '#5c534f', pos: [0, 0.13, 0] },
    { geo: new THREE.ConeGeometry(0.06, 0.16, 4), color: '#8a7e78', pos: [0, 0.30, 0] },
  ]);
}

function makeBulwarkHelm(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.26, 0.28, 0.38, 6), color: '#424652', pos: [0, 0.08, 0] },
    { geo: new THREE.BoxGeometry(0.34, 0.07, 0.12), color: '#1b1d24', pos: [0, 0.07, 0.22] },
    { geo: new THREE.ConeGeometry(0.07, 0.28, 4), color: '#a87d39', pos: [0.20, 0.30, 0], rot: [0, 0, -0.4] },
    { geo: new THREE.ConeGeometry(0.07, 0.28, 4), color: '#a87d39', pos: [-0.20, 0.30, 0], rot: [0, 0, 0.4] },
  ]);
}

function makeLamplighterCowl(): THREE.BufferGeometry {
  return buildMergedGear([
    { geo: new THREE.ConeGeometry(0.32, 0.52, 6), color: '#45283c', pos: [0, 0.18, -0.06], rot: [-0.3, 0, 0] },
    { geo: new THREE.CylinderGeometry(0.25, 0.27, 0.08, 6), color: '#c78c36', pos: [0, 0.14, 0.04] },
  ]);
}

// ============================================================================
// CATALOG RESOLUTION & CACHING
// ============================================================================

const geometryCache = new Map<string, THREE.BufferGeometry>();

const BUILDERS: Record<string, () => THREE.BufferGeometry> = {
  // 2H Heavy Longswords / Greatswords
  sword_t1: () => makeHeavyLongsword(1),
  sword_t2: () => makeHeavyLongsword(2),
  sword_t3: () => makeHeavyLongsword(3),
  // Bows
  bow_t1: () => makeBow(false),
  bow_t3: () => makeBow(true),
  bow_t1_bare: () => makeBow(false, true),
  bow_t3_bare: () => makeBow(true, true),
  hero_arrow: () => buildMergedGear([
    { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.78, 5), color: '#b58d59', pos: [0.06, 0.39, 0] },
    { geo: new THREE.ConeGeometry(0.045, 0.14, 4), color: '#5cf2a9', pos: [0.06, 0.83, 0] },
  ]),
  // Staves
  staff_t1: () => makeStaff(false),
  staff_t3: () => makeStaff(true),
  // Shields & Quivers
  shield_buckler: () => makeBuckler(),
  shield_heater: () => makeHeaterShield(false),
  shield_gilded: () => makeHeaterShield(true),
  quiver_t1: () => makeQuiver(false),
  quiver_t3: () => makeQuiver(true),
  // Helms / Hats / Hoods
  helm_t1: () => makeKnightHelm(1),
  helm_t2: () => makeKnightHelm(2),
  helm_t3: () => makeKnightHelm(3),
  hood_t1: () => makeRangerHood(false),
  hood_t3: () => makeRangerHood(true),
  hat_t1: () => makeWizardHat(false),
  hat_t3: () => makeWizardHat(true),
  // Enemy gear
  dummy_crossbar: () => makeDummyCrossbar(),
  grunt_cleaver: () => makeGruntCleaver(),
  grunt_helm: () => makeGruntHelm(),
  bulwark_maul: () => makeBulwarkMaul(),
  bulwark_shield: () => makeBulwarkTowerShield(),
  bulwark_helm: () => makeBulwarkHelm(),
  lamp_staff: () => makeLamplighterStaff(),
  lamp_cowl: () => makeLamplighterCowl(),
  wretch_claw: () => makeWretchClaw(),
  bell_hammer: () => makeBellwardenHammer(),
  bell_crown: () => makeBossCrown(),
  frostveil_skirmisher: () => elfHeadGear('skirmisher'),
  frostveil_warden: () => elfHeadGear('warden'),
  frostveil_acolyte: () => elfHeadGear('acolyte'),
  frostveil_keeper: () => elfHeadGear('keeper'),
};

const GEAR_COLORS: Record<string, string> = {
  sword_t1: '#b8c2cc',
  sword_t2: '#dce6f0',
  sword_t3: '#f2c14e',
  bow_t1: '#8c603a',
  bow_t3: '#5cf2a9',
  staff_t1: '#ff8c38',
  staff_t3: '#a970ff',
  shield_buckler: '#8a623c',
  shield_heater: '#8ba0bd',
  shield_gilded: '#e8b94f',
  quiver_t1: '#7d5636',
  quiver_t3: '#5cf2a9',
  helm_t1: '#8a94a0',
  helm_t2: '#b6c4d4',
  helm_t3: '#ffd257',
  hood_t1: '#4a6b48',
  hood_t3: '#247850',
  hat_t1: '#3a346e',
  hat_t3: '#8868e8',
  bell_hammer: '#ff6a2b',
  bell_crown: '#d9a441',
};

const WEAPON_TIP_Y: Record<string, number> = {
  sword_t1: 1.72,
  sword_t2: 1.84,
  sword_t3: 2.02,
  bow_t1: 0.95,
  bow_t3: 1.05,
  staff_t1: 1.68,
  staff_t3: 1.78,
  grunt_cleaver: 1.18,
  bulwark_maul: 1.40,
  lamp_staff: 1.55,
  wretch_claw: 0.65,
  bell_hammer: 1.65,
  dummy_crossbar: 0.55,
};

/**
 * Resolves a real poses/items.json itemId + slot + actor class/kind into a canonical gear mesh key.
 * Returns empty string if no gear should be drawn for that slot.
 */
export function resolveGearKey(itemId: string, slot: GearSlot, classOrKind: string): string {
  const id = (itemId || '').toLowerCase();
  const kind = (classOrKind || '').toLowerCase();

  // Enemy defaults (when no player itemId is passed)
  if (!id) {
    if (kind.includes('bellwarden') || kind.includes('boss')) {
      if (slot === 'weapon') return 'bell_hammer';
      if (slot === 'head') return 'bell_crown';
      return '';
    }
    if (kind.includes('bulwark') || kind.includes('brute')) {
      if (slot === 'weapon') return 'bulwark_maul';
      if (slot === 'offhand') return 'bulwark_shield';
      if (slot === 'head') return 'bulwark_helm';
      return '';
    }
    if (kind.includes('lamplighter')) {
      if (slot === 'weapon') return 'lamp_staff';
      if (slot === 'head') return 'lamp_cowl';
      return '';
    }
    if (kind.includes('wretch')) {
      if (slot === 'weapon') return 'wretch_claw';
      return '';
    }
    if (kind.includes('grunt')) {
      if (slot === 'weapon') return 'grunt_cleaver';
      if (slot === 'head') return 'grunt_helm';
      return '';
    }
    if (kind.includes('dummy')) {
      if (slot === 'weapon') return 'dummy_crossbar';
      return '';
    }
  }

  if (slot === 'weapon') {
    // High-tier swords (T3-T5)
    if (
      id === 'foundry_blade' ||
      id === 'foundry_arming_sword' ||
      id === 'foundry_greatsword' ||
      id === 'deepwarden_longsword' ||
      id === 'deepwarden_arming_sword' ||
      id === 'deepwarden_greatsword' ||
      id === 'belfry_longsword' ||
      id === 'belfry_arming_sword' ||
      id === 'belfry_greatsword' ||
      id.includes('greatsword')
    ) {
      return 'sword_t3';
    }
    if (
      id === 'arming_sword' ||
      id === 'charter_forged_sword' ||
      id === 'charter_longsword' ||
      id === 'fieldwork_longsword'
    ) {
      return 'sword_t2';
    }
    if (id === 'charter_sword' || id.includes('sword') || id.includes('blade')) {
      return id.includes('deepwarden') || id.includes('belfry') || id.includes('foundry')
        ? 'sword_t3'
        : 'sword_t1';
    }

    // Bows
    if (
      id === 'charter_longbow' ||
      id === 'verdant_warbow' ||
      id === 'deepwarden_warbow' ||
      id === 'belfry_warbow'
    ) {
      return 'bow_t3';
    }
    if (id === 'archer_bow' || id === 'delvers_shortbow' || id.includes('bow')) {
      return 'bow_t1';
    }

    // Staves
    if (
      id === 'charter_staff' ||
      id === 'amethyst_rod' ||
      id === 'deepwarden_staff' ||
      id === 'belfry_staff'
    ) {
      return 'staff_t3';
    }
    if (id === 'wizard_staff' || id === 'lampwood_staff' || id.includes('staff') || id.includes('rod')) {
      return 'staff_t1';
    }

    // Class fallback
    if (kind.includes('archer') || kind.includes('ranger')) return 'bow_t1';
    if (kind.includes('wiz') || kind.includes('mage')) return 'staff_t1';
    return 'sword_t1';
  }

  // Epic 1 (Arc Raiders rule): Player characters NEVER swap offhand/shield or headgear meshes —
  // character body appearance stays fixed to the class/skin; ONLY equipped weapons visually swap.
  const isPlayerClass =
    kind === 'player' || kind === 'z_archer' || kind === 'wizard' || kind === 'sword';
  if (isPlayerClass) {
    return '';
  }

  if (slot === 'offhand') {
    if (
      id === 'foundry_shield' ||
      id === 'deepwarden_shield' ||
      id === 'belfry_shield'
    ) {
      return 'shield_gilded';
    }
    if (id === 'charter_heater') {
      return 'shield_heater';
    }
    if (id === 'delvers_buckler' || id.includes('buckler')) {
      return 'shield_buckler';
    }
    if (id.includes('shield')) {
      return 'shield_heater';
    }
    if (
      id === 'foundry_quiver' ||
      id === 'deepwarden_quiver' ||
      id === 'belfry_quiver' ||
      id === 'charter_quiver'
    ) {
      return 'quiver_t3';
    }
    if (id === 'issue_quiver' || id === 'fieldwork_quiver' || id.includes('quiver')) {
      return 'quiver_t1';
    }

    // Class fallback (two-handed Swordmaster & Wizard have no offhand)
    if (kind.includes('archer') || kind.includes('ranger')) return 'quiver_t1';
    return '';
  }

  // slot === 'head'
  if (
    id === 'deepwarden_plate_head' ||
    id === 'deepwarden_mail_head' ||
    id === 'belfry_plate_head' ||
    id === 'belfry_mail_head'
  ) {
    return 'helm_t3';
  }
  if (
    id === 'iron_barbute' ||
    id === 'duelist_sallet' ||
    id === 'charter_great_helm' ||
    id === 'charter_helm'
  ) {
    return 'helm_t2';
  }
  if (id === 'pot_helm' || id === 'ringmail_coif' || id.includes('helm') || id.includes('barbute') || id.includes('sallet')) {
    return 'helm_t1';
  }
  if (id === 'deepwarden_ranger_head' || id === 'belfry_ranger_head' || id === 'archer_hood') {
    return 'hood_t3';
  }
  if (id === 'leather_cap' || id === 'scout_hood' || id.includes('hood') || id.includes('cap')) {
    return 'hood_t1';
  }
  if (
    id === 'wizard_headpiece' ||
    id === 'deepwarden_mage_head' ||
    id === 'belfry_mage_head'
  ) {
    return 'hat_t3';
  }
  if (id === 'wayfarer_mage_head' || id === 'charter_mage_head' || id.includes('mage_head') || id.includes('circlet')) {
    return 'hat_t1';
  }

  // Class fallback
  if (kind.includes('archer') || kind.includes('ranger')) return 'hood_t3';
  if (kind.includes('wiz') || kind.includes('mage')) return 'hat_t3';
  if (kind === 'player' || kind === 'sword') return 'helm_t2';
  return '';
}

export function getGearMeshByKey(gearKey: string): THREE.BufferGeometry | null {
  if (!gearKey) return null;
  let geo = geometryCache.get(gearKey);
  if (geo) return geo;
  const builder = BUILDERS[gearKey];
  if (!builder) return null;
  geo = builder();
  geometryCache.set(gearKey, geo);
  return geo;
}

export function resolveGearMesh(
  itemId: string,
  slot: GearSlot,
  classOrKind: string
): THREE.BufferGeometry | null {
  const key = resolveGearKey(itemId, slot, classOrKind);
  return getGearMeshByKey(key);
}

export function getWeaponTipLength(itemId: string, classOrKind: string): number {
  const key = resolveGearKey(itemId, 'weapon', classOrKind);
  return WEAPON_TIP_Y[key] ?? 1.45;
}

export function getGearDisplayColor(
  itemId: string,
  slot: GearSlot,
  classOrKind: string
): string {
  const key = resolveGearKey(itemId, slot, classOrKind);
  return GEAR_COLORS[key] ?? '#e6c278';
}

export function disposeGearCatalog(): void {
  for (const geo of geometryCache.values()) {
    geo.dispose();
  }
  geometryCache.clear();
}
