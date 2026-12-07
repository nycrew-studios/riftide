import * as THREE from 'three';

export interface ActorPalette {
  armor: string;
  cloth: string;
  belt: string;
  cape: string;
  head: string;
  pauldron: string;
  eye: string;
  hasCape: boolean;
  hasPauldrons: boolean;
}

export interface ActorRig {
  root: THREE.Object3D;
  hips: THREE.Object3D;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  torso: THREE.Object3D;
  cape: THREE.Object3D;
  headSocket: THREE.Object3D;
  eyePivot: THREE.Object3D;
  leftArm: THREE.Object3D;
  offhandSocket: THREE.Object3D;
  rightArm: THREE.Object3D;
  weaponSocket: THREE.Object3D;
  leftPauldron: THREE.Object3D;
  rightPauldron: THREE.Object3D;
  kind: string;
  scale: number;
  weaponTipLocalY: number;
}

export interface RigPushOptions {
  /** 0..1 pure-white emissive hit-flash override (2-frame flash) */
  hitFlash?: number;
  /** 0..1 cold-white (#d8ecff) uninterruptible poise glow */
  poiseGlow?: number;
  /** 0..1 visibility alpha (actors with alpha < 0.05 are culled from the batch) */
  alpha?: number;
  /** Optional scale override for squash/stretch or KO settle */
  isDummy?: boolean;
}

const DEFAULT_PALETTE: ActorPalette = {
  armor: '#4a5568',
  cloth: '#262d38',
  belt: '#b58a42',
  cape: '#8c2b35',
  head: '#d9ccb8',
  pauldron: '#8b99ab',
  eye: '#ffd46b',
  hasCape: true,
  hasPauldrons: true,
};

const PALETTES: Record<string, ActorPalette> = {
  player: {
    armor: '#48566b',
    cloth: '#242b36',
    belt: '#cfa04e',
    cape: '#2d4b7a',
    head: '#dfd3c1',
    pauldron: '#98a6b8',
    eye: '#ffd873',
    hasCape: true,
    hasPauldrons: true,
  },
  z_archer: {
    armor: '#2c5442',
    cloth: '#1d2d26',
    belt: '#8c673b',
    cape: '#246b4c',
    head: '#e3d5c3',
    pauldron: '#4b7a62',
    eye: '#7de0ae',
    hasCape: true,
    hasPauldrons: true,
  },
  wizard: {
    armor: '#36326b',
    cloth: '#201d42',
    belt: '#d4a656',
    cape: '#4f3a8f',
    head: '#dfd5cb',
    pauldron: '#7566b8',
    eye: '#ff944d',
    hasCape: true,
    hasPauldrons: false,
  },
  dummy: {
    armor: '#9c7c48',
    cloth: '#634828',
    belt: '#4a3a26',
    cape: '#634828',
    head: '#bfa065',
    pauldron: '#705432',
    eye: '#261b10',
    hasCape: false,
    hasPauldrons: false,
  },
  grunt: {
    armor: '#584e4a',
    cloth: '#2d2624',
    belt: '#69533c',
    cape: '#5e2420',
    head: '#a89f94',
    pauldron: '#706560',
    eye: '#ff5238',
    hasCape: false,
    hasPauldrons: true,
  },
  remnant_bulwark: {
    armor: '#3e424c',
    cloth: '#23242a',
    belt: '#9e763a',
    cape: '#6b2220',
    head: '#8e8d88',
    pauldron: '#787c87',
    eye: '#ff7030',
    hasCape: true,
    hasPauldrons: true,
  },
  lamplighter: {
    armor: '#3c3448',
    cloth: '#231e2c',
    belt: '#c78c36',
    cape: '#4d2b40',
    head: '#b8aa99',
    pauldron: '#6e5c78',
    eye: '#ffaa38',
    hasCape: true,
    hasPauldrons: false,
  },
  wretch: {
    armor: '#4a3d42',
    cloth: '#2a2225',
    belt: '#54463e',
    cape: '#3b2c30',
    head: '#99908a',
    pauldron: '#574a4d',
    eye: '#c4ff4d',
    hasCape: false,
    hasPauldrons: false,
  },
  bellwarden: {
    armor: '#3b3742',
    cloth: '#1d1a24',
    belt: '#d9a441',
    cape: '#7a1c24',
    head: '#9e978e',
    pauldron: '#b38940',
    eye: '#ff4422',
    hasCape: true,
    hasPauldrons: true,
  },
};

export function getActorPalette(kind: string): ActorPalette {
  const key = kind.toLowerCase();
  if (PALETTES[key]) return PALETTES[key];
  if (key.includes('bell') || key.includes('boss')) return PALETTES.bellwarden;
  if (key.includes('bulwark') || key.includes('brute')) return PALETTES.remnant_bulwark;
  if (key.includes('lamp')) return PALETTES.lamplighter;
  if (key.includes('wretch')) return PALETTES.wretch;
  if (key.includes('grunt')) return PALETTES.grunt;
  if (key.includes('dummy')) return PALETTES.dummy;
  if (key.includes('archer') || key.includes('ranger')) return PALETTES.z_archer;
  if (key.includes('wiz') || key.includes('mage')) return PALETTES.wizard;
  return DEFAULT_PALETTE;
}

export function getActorScale(kind: string): number {
  const key = kind.toLowerCase();
  if (key.includes('bellwarden') || key.includes('boss')) return 1.7;
  if (key.includes('bulwark') || key.includes('brute')) return 1.45;
  if (key.includes('lamplighter')) return 1.1;
  if (key.includes('wretch')) return 0.92;
  return 1.0;
}

/**
 * Builds a canonical 14-part articulated hierarchical rig.
 * Local +Z is actor forward; local -X is actor right (matches combat_core right = (-fz, fx)).
 * Unscaled actor stands ~1.72m tall, matching combat_core hitbox height bands (0.4m..1.85m).
 */
export function createActorRig(kind = 'player', scale = getActorScale(kind)): ActorRig {
  const root = new THREE.Object3D();
  root.name = `rig_${kind}`;
  root.scale.setScalar(scale);

  const hips = new THREE.Object3D();
  hips.name = 'hips';
  root.add(hips);

  const leftLeg = new THREE.Object3D();
  leftLeg.name = 'leftLeg';
  leftLeg.position.set(0.17, 0.70, 0);
  hips.add(leftLeg);

  const rightLeg = new THREE.Object3D();
  rightLeg.name = 'rightLeg';
  rightLeg.position.set(-0.17, 0.70, 0);
  hips.add(rightLeg);

  const torso = new THREE.Object3D();
  torso.name = 'torso';
  torso.position.set(0, 0.72, 0);
  hips.add(torso);

  const cape = new THREE.Object3D();
  cape.name = 'cape';
  cape.position.set(0, 0.56, -0.22);
  cape.rotation.x = 0.16;
  torso.add(cape);

  const headSocket = new THREE.Object3D();
  headSocket.name = 'headSocket';
  headSocket.position.set(0, 0.78, 0);
  torso.add(headSocket);

  const eyePivot = new THREE.Object3D();
  eyePivot.name = 'eyePivot';
  eyePivot.position.set(0, 0.03, 0.19);
  headSocket.add(eyePivot);

  const leftArm = new THREE.Object3D();
  leftArm.name = 'leftArm';
  leftArm.position.set(0.36, 0.58, 0);
  torso.add(leftArm);

  const leftPauldron = new THREE.Object3D();
  leftPauldron.name = 'leftPauldron';
  leftPauldron.position.set(0.03, 0.04, 0);
  leftArm.add(leftPauldron);

  const offhandSocket = new THREE.Object3D();
  offhandSocket.name = 'offhandSocket';
  offhandSocket.position.set(0.08, -0.34, 0.18);
  leftArm.add(offhandSocket);

  const rightArm = new THREE.Object3D();
  rightArm.name = 'rightArm';
  rightArm.position.set(-0.36, 0.58, 0);
  torso.add(rightArm);

  const rightPauldron = new THREE.Object3D();
  rightPauldron.name = 'rightPauldron';
  rightPauldron.position.set(-0.03, 0.04, 0);
  rightArm.add(rightPauldron);

  const weaponSocket = new THREE.Object3D();
  weaponSocket.name = 'weaponSocket';
  weaponSocket.position.set(0, -0.46, 0.12);
  rightArm.add(weaponSocket);

  return {
    root,
    hips,
    leftLeg,
    rightLeg,
    torso,
    cape,
    headSocket,
    eyePivot,
    leftArm,
    offhandSocket,
    rightArm,
    weaponSocket,
    leftPauldron,
    rightPauldron,
    kind,
    scale,
    weaponTipLocalY: 1.35,
  };
}

/**
 * Returns the world-space position of the equipped weapon tip.
 * Used by tests/Gate 4 to verify the weapon enters the combat_core hitbox arc on active frames.
 */
export function getWeaponTipWorldPos(rig: ActorRig, out = new THREE.Vector3()): THREE.Vector3 {
  rig.root.updateMatrixWorld(true);
  out.set(0, rig.weaponTipLocalY, 0);
  return rig.weaponSocket.localToWorld(out);
}

/**
 * Creates a flat-shaded MeshStandardMaterial enhanced with a per-instance
 * `aInstEmissive` (vec4: rgb = override emissive color, a = strength) attribute
 * for zero-extra-draw-call hit-flash (#ffffff) and poise glow (#d8ecff).
 */
export function createEmissiveInstancedMaterial(opts: {
  vertexColors?: boolean;
  roughness?: number;
  metalness?: number;
}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    flatShading: true,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.22,
    vertexColors: opts.vertexColors ?? false,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aInstEmissive;
varying vec4 vInstEmissive;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vInstEmissive = aInstEmissive;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vInstEmissive;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += vInstEmissive.rgb * vInstEmissive.a;
diffuseColor.rgb = mix(diffuseColor.rgb, vInstEmissive.rgb, clamp(vInstEmissive.a * 0.85, 0.0, 1.0));`
      );
  };

  mat.customProgramCacheKey = () =>
    `riftide_inst_emissive_vc${opts.vertexColors ? 1 : 0}`;
  return mat;
}

interface InstancedBatch {
  mesh: THREE.InstancedMesh;
  emissiveAttr: THREE.InstancedBufferAttribute | null;
  emissiveData: Float32Array | null;
  count: number;
  capacity: number;
}

function makeBatch(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  capacity: number,
  withEmissive: boolean
): InstancedBatch {
  const mesh = new THREE.InstancedMesh(geo, mat, capacity);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.count = 0;

  // Initialize instanceColor buffer so Three.js always binds it cleanly
  const initCol = new THREE.Color(0xffffff);
  for (let i = 0; i < capacity; i++) {
    mesh.setColorAt(i, initCol);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  let emissiveAttr: THREE.InstancedBufferAttribute | null = null;
  let emissiveData: Float32Array | null = null;
  if (withEmissive) {
    emissiveData = new Float32Array(capacity * 4);
    emissiveAttr = new THREE.InstancedBufferAttribute(emissiveData, 4);
    emissiveAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstEmissive', emissiveAttr);
  }

  return { mesh, emissiveAttr, emissiveData, count: 0, capacity };
}

/**
 * Renders ALL active actors' 14-part articulated bodies in ONLY 7 draw calls total:
 * 1) torso, 2) belt, 3) limbs (legs + arms), 4) cape, 5) head, 6) pauldrons, 7) glowing eyes.
 */
export class RigInstancedPool {
  public readonly group = new THREE.Group();
  public readonly maxActors: number;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly eyeMat: THREE.MeshBasicMaterial;

  private readonly torsoBatch: InstancedBatch;
  private readonly beltBatch: InstancedBatch;
  private readonly limbBatch: InstancedBatch;
  private readonly capeBatch: InstancedBatch;
  private readonly headBatch: InstancedBatch;
  private readonly pauldronBatch: InstancedBatch;
  private readonly eyeBatch: InstancedBatch;
  private readonly allBatches: InstancedBatch[];

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();

  // Precomputed local bone-to-part offset matrices
  private readonly offTorso = new THREE.Matrix4().makeTranslation(0, 0.34, 0);
  private readonly offBelt = new THREE.Matrix4().makeTranslation(0, 0.08, 0);
  private readonly offLeg = new THREE.Matrix4()
    .makeTranslation(0, -0.34, 0)
    .multiply(new THREE.Matrix4().makeScale(1.0, 1.0, 1.0));
  private readonly offArm = new THREE.Matrix4()
    .makeTranslation(0, -0.24, 0)
    .multiply(new THREE.Matrix4().makeScale(0.9, 0.84, 0.9));
  private readonly offCape = new THREE.Matrix4().makeTranslation(0, -0.36, -0.02);
  private readonly offHead = new THREE.Matrix4().makeTranslation(0, 0.04, 0);
  private readonly offPauldron = new THREE.Matrix4().makeTranslation(0, 0.02, 0);
  private readonly offEyeL = new THREE.Matrix4().makeTranslation(0.085, 0, 0);
  private readonly offEyeR = new THREE.Matrix4().makeTranslation(-0.085, 0, 0);

  constructor(maxActors = 48) {
    this.maxActors = maxActors;
    this.group.name = 'RigInstancedPool';

    this.bodyMat = createEmissiveInstancedMaterial({
      vertexColors: false,
      roughness: 0.72,
      metalness: 0.2,
    });
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Low-poly faceted geometries (total ~240 tris per actor)
    const torsoGeo = new THREE.CylinderGeometry(0.30, 0.23, 0.66, 6);
    const beltGeo = new THREE.CylinderGeometry(0.26, 0.27, 0.12, 6);
    const limbGeo = new THREE.BoxGeometry(0.19, 0.64, 0.19);
    const capeGeo = new THREE.BoxGeometry(0.54, 0.76, 0.06);
    const headGeo = new THREE.DodecahedronGeometry(0.21, 0);
    const pauldronGeo = new THREE.DodecahedronGeometry(0.155, 0);
    const eyeGeo = new THREE.BoxGeometry(0.075, 0.05, 0.05);

    this.torsoBatch = makeBatch(torsoGeo, this.bodyMat, maxActors, true);
    this.beltBatch = makeBatch(beltGeo, this.bodyMat, maxActors, true);
    this.limbBatch = makeBatch(limbGeo, this.bodyMat, maxActors * 4, true);
    this.capeBatch = makeBatch(capeGeo, this.bodyMat, maxActors, true);
    this.headBatch = makeBatch(headGeo, this.bodyMat, maxActors, true);
    this.pauldronBatch = makeBatch(pauldronGeo, this.bodyMat, maxActors * 2, true);
    this.eyeBatch = makeBatch(eyeGeo, this.eyeMat, maxActors * 2, false);

    this.allBatches = [
      this.torsoBatch,
      this.beltBatch,
      this.limbBatch,
      this.capeBatch,
      this.headBatch,
      this.pauldronBatch,
      this.eyeBatch,
    ];

    for (const b of this.allBatches) {
      this.group.add(b.mesh);
    }
  }

  public beginFrame(): void {
    for (const b of this.allBatches) {
      b.count = 0;
    }
  }

  private pushOne(
    batch: InstancedBatch,
    boneWorld: THREE.Matrix4,
    localOffset: THREE.Matrix4,
    colorHex: string,
    er: number,
    eg: number,
    eb: number,
    ea: number,
    hitFlash: number
  ): void {
    const idx = batch.count;
    if (idx >= batch.capacity) return;

    this.tmpMat.multiplyMatrices(boneWorld, localOffset);
    batch.mesh.setMatrixAt(idx, this.tmpMat);

    if (hitFlash > 0.5) {
      this.tmpColor.setHex(0xffffff);
    } else {
      this.tmpColor.set(colorHex);
    }
    batch.mesh.setColorAt(idx, this.tmpColor);

    if (batch.emissiveData) {
      const o = idx * 4;
      batch.emissiveData[o] = er;
      batch.emissiveData[o + 1] = eg;
      batch.emissiveData[o + 2] = eb;
      batch.emissiveData[o + 3] = ea;
    }

    batch.count = idx + 1;
  }

  public pushActor(rig: ActorRig, palette: ActorPalette, opts?: RigPushOptions): void {
    const alpha = opts?.alpha ?? 1.0;
    if (alpha < 0.05) return;

    rig.root.updateMatrixWorld(true);

    const hitFlash = Math.max(0, Math.min(1, opts?.hitFlash ?? 0));
    const poiseGlow = Math.max(0, Math.min(1, opts?.poiseGlow ?? 0));

    let er = 0;
    let eg = 0;
    let eb = 0;
    let ea = 0;
    if (hitFlash > 0.01) {
      // Pure white hit-flash override (#ffffff)
      er = 1.0;
      eg = 1.0;
      eb = 1.0;
      ea = hitFlash;
    } else if (poiseGlow > 0.01) {
      // Cold-white uninterruptible poise highlight (#d8ecff)
      er = 0.847;
      eg = 0.925;
      eb = 1.0;
      ea = poiseGlow * 0.72;
    }

    // 1. Torso
    this.pushOne(this.torsoBatch, rig.torso.matrixWorld, this.offTorso, palette.armor, er, eg, eb, ea, hitFlash);

    // 2. Belt
    this.pushOne(this.beltBatch, rig.torso.matrixWorld, this.offBelt, palette.belt, er, eg, eb, ea, hitFlash);

    // 3. Limbs (leftLeg, rightLeg, leftArm, rightArm)
    this.pushOne(this.limbBatch, rig.leftLeg.matrixWorld, this.offLeg, palette.cloth, er, eg, eb, ea, hitFlash);
    this.pushOne(this.limbBatch, rig.rightLeg.matrixWorld, this.offLeg, palette.cloth, er, eg, eb, ea, hitFlash);
    this.pushOne(this.limbBatch, rig.leftArm.matrixWorld, this.offArm, palette.armor, er, eg, eb, ea, hitFlash);
    this.pushOne(this.limbBatch, rig.rightArm.matrixWorld, this.offArm, palette.armor, er, eg, eb, ea, hitFlash);

    // 4. Cape (if enabled)
    if (palette.hasCape && !opts?.isDummy) {
      this.pushOne(this.capeBatch, rig.cape.matrixWorld, this.offCape, palette.cape, er, eg, eb, ea, hitFlash);
    }

    // 5. Head
    this.pushOne(this.headBatch, rig.headSocket.matrixWorld, this.offHead, palette.head, er, eg, eb, ea, hitFlash);

    // 6. Pauldrons (if enabled)
    if (palette.hasPauldrons && !opts?.isDummy) {
      this.pushOne(this.pauldronBatch, rig.leftPauldron.matrixWorld, this.offPauldron, palette.pauldron, er, eg, eb, ea, hitFlash);
      this.pushOne(this.pauldronBatch, rig.rightPauldron.matrixWorld, this.offPauldron, palette.pauldron, er, eg, eb, ea, hitFlash);
    }

    // 7. Eyes (skip for training dummy)
    if (!opts?.isDummy) {
      const eyeCol = hitFlash > 0.5 ? '#ffffff' : palette.eye;
      this.pushOne(this.eyeBatch, rig.eyePivot.matrixWorld, this.offEyeL, eyeCol, 0, 0, 0, 0, 0);
      this.pushOne(this.eyeBatch, rig.eyePivot.matrixWorld, this.offEyeR, eyeCol, 0, 0, 0, 0, 0);
    }
  }

  public endFrame(): void {
    for (const b of this.allBatches) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count > 0) {
        b.mesh.instanceMatrix.needsUpdate = true;
        if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
        if (b.emissiveAttr) b.emissiveAttr.needsUpdate = true;
      }
    }
  }

  public getDrawCallCount(): number {
    let dc = 0;
    for (const b of this.allBatches) {
      if (b.mesh.visible && b.count > 0) dc++;
    }
    return dc;
  }

  public dispose(): void {
    for (const b of this.allBatches) {
      b.mesh.geometry.dispose();
    }
    this.bodyMat.dispose();
    this.eyeMat.dispose();
  }
}
