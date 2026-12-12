import * as THREE from 'three';
import { applyChiaroscuroShader, createInkOutlineMaterial } from '../world/stylizedShader';
import { getArtTheme, type ArtStyleId, type ArtThemeConfig } from '../world/artTheme';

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
  /** A socketed costume supplies both the face and the eyes. */
  customHead?: boolean;
  fitArms?: boolean;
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
  // Tier 3 & 4: High-contrast Heroic Player Classes (vivid capes, gleaming steel/gold trim)
  player: {
    armor: '#556782',
    cloth: '#252d3c',
    belt: '#ebb84d',
    cape: '#2575e8',
    head: '#e8dcc8',
    pauldron: '#b0c1d9',
    eye: '#ffe47a',
    hasCape: true,
    hasPauldrons: true,
  },
  z_archer: {
    armor: '#2e6e58',
    cloth: '#1d302a',
    belt: '#d6a44e',
    cape: '#1ec489',
    head: '#eadcc8',
    pauldron: '#579c80',
    eye: '#87ffd4',
    hasCape: true,
    hasPauldrons: true,
  },
  wizard: {
    armor: '#4c3f94',
    cloth: '#231e4a',
    belt: '#edb953',
    cape: '#824ef0',
    head: '#e8dfd6',
    pauldron: '#8e7ce0',
    eye: '#ffa74f',
    hasCape: true,
    hasPauldrons: false,
  },
  dummy: {
    armor: '#8c744c',
    cloth: '#57432a',
    belt: '#423424',
    cape: '#57432a',
    head: '#a89060',
    pauldron: '#665034',
    eye: '#261b10',
    hasCape: false,
    hasPauldrons: false,
  },
  // Tier 2: Desaturated PvE Dungeon Monsters (sickly moss, ash, bone & tarnished iron)
  grunt: {
    armor: '#50564b',
    cloth: '#2a2e28',
    belt: '#665d48',
    cape: '#434a3c',
    head: '#999c8e',
    pauldron: '#676e60',
    eye: '#a8d968',
    hasCape: false,
    hasPauldrons: true,
  },
  remnant_bulwark: {
    armor: '#444a46',
    cloth: '#242926',
    belt: '#8a7a4f',
    cape: '#4b5244',
    head: '#8c9186',
    pauldron: '#6e756c',
    eye: '#c8d66b',
    hasCape: true,
    hasPauldrons: true,
  },
  lamplighter: {
    armor: '#44424a',
    cloth: '#25242b',
    belt: '#9c7d48',
    cape: '#494d42',
    head: '#a3a194',
    pauldron: '#66695e',
    eye: '#d6b65c',
    hasCape: true,
    hasPauldrons: false,
  },
  wretch: {
    armor: '#4a5244',
    cloth: '#272c24',
    belt: '#524e42',
    cape: '#394035',
    head: '#8e9684',
    pauldron: '#576150',
    eye: '#a6e058',
    hasCape: false,
    hasPauldrons: false,
  },
  bellwarden: {
    armor: '#3f4247',
    cloth: '#1e2024',
    belt: '#b89448',
    cape: '#5c4b3a',
    head: '#99968c',
    pauldron: '#948255',
    eye: '#e08b3c',
    hasCape: true,
    hasPauldrons: true,
  },
};

const VAULTBREAKERS_PALETTES: Record<string, ActorPalette> = {
  // Vaultbreakers-style vibrant Champions (saturated cloaks, bright heroic steel & arcane glow)
  player: {
    armor: '#4a6b96',
    cloth: '#26364d',
    belt: '#f5be41',
    cape: '#1696f2',
    head: '#f0dfca',
    pauldron: '#c9daf0',
    eye: '#4ff4ff',
    hasCape: true,
    hasPauldrons: true,
  },
  z_archer: {
    armor: '#2e7d63',
    cloth: '#1c3830',
    belt: '#e8b34a',
    cape: '#22d48f',
    head: '#f2e2cf',
    pauldron: '#69c29e',
    eye: '#6efff0',
    hasCape: true,
    hasPauldrons: true,
  },
  wizard: {
    armor: '#4d41a8',
    cloth: '#251f57',
    belt: '#ff9d3b',
    cape: '#9e54ff',
    head: '#f0e6dc',
    pauldron: '#a58cff',
    eye: '#4cf2ff',
    hasCape: true,
    hasPauldrons: false,
  },
  dummy: {
    armor: '#9c8056',
    cloth: '#634d30',
    belt: '#4a3b28',
    cape: '#634d30',
    head: '#baa06e',
    pauldron: '#755c3c',
    eye: '#261b10',
    hasCape: false,
    hasPauldrons: false,
  },
  // Corrupted Void/Scrapland monsters (dark charcoal + toxic green / corrupted crimson eyes)
  grunt: {
    armor: '#3f454d',
    cloth: '#24292e',
    belt: '#665544',
    cape: '#353e37',
    head: '#879184',
    pauldron: '#576166',
    eye: '#74ff38',
    hasCape: false,
    hasPauldrons: true,
  },
  remnant_bulwark: {
    armor: '#373e47',
    cloth: '#20262b',
    belt: '#9e7d47',
    cape: '#4f3045',
    head: '#80888c',
    pauldron: '#64707a',
    eye: '#ff5268',
    hasCape: true,
    hasPauldrons: true,
  },
  lamplighter: {
    armor: '#3d394f',
    cloth: '#232030',
    belt: '#a68246',
    cape: '#44594a',
    head: '#999e92',
    pauldron: '#666380',
    eye: '#96ff47',
    hasCape: true,
    hasPauldrons: false,
  },
  wretch: {
    armor: '#3d4a3f',
    cloth: '#232b24',
    belt: '#4d4a3e',
    cape: '#323d33',
    head: '#869482',
    pauldron: '#4c5e4e',
    eye: '#8cff40',
    hasCape: false,
    hasPauldrons: false,
  },
  bellwarden: {
    armor: '#323642',
    cloth: '#1b1d26',
    belt: '#d99e3b',
    cape: '#6b2848',
    head: '#8f949e',
    pauldron: '#a68849',
    eye: '#ff425e',
    hasCape: true,
    hasPauldrons: true,
  },
};

export function getActorPalette(kind: string, style: ArtStyleId = 'chiaroscuro'): ActorPalette {
  const table = style === 'vaultbreakers' ? VAULTBREAKERS_PALETTES : PALETTES;
  const key = kind.toLowerCase();
  if (table[key]) return table[key];
  if (key.includes('bell') || key.includes('boss')) return table.bellwarden;
  if (key.includes('bulwark') || key.includes('brute')) return table.remnant_bulwark;
  if (key.includes('lamp')) return table.lamplighter;
  if (key.includes('wretch')) return table.wretch;
  if (key.includes('grunt')) return table.grunt;
  if (key.includes('dummy')) return table.dummy;
  if (key.includes('archer') || key.includes('ranger')) return table.z_archer;
  if (key.includes('wiz') || key.includes('mage')) return table.wizard;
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
 * Builds a canonical 14-part Stylized Heroic (~5.0-head, ~2.05m visual height) rig.
 * Local +Z is actor forward; local -X is actor right.
 * Visual silhouettes (shoulders, head, cape, weapons, shields) are weighted upward
 * for top-down 30° telephoto readability on Desktop (93px) and Mobile (40px),
 * while keeping collision capsules smaller & snag-free.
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
  leftLeg.position.set(0.20, 0.74, 0);
  hips.add(leftLeg);

  const rightLeg = new THREE.Object3D();
  rightLeg.name = 'rightLeg';
  rightLeg.position.set(-0.20, 0.74, 0);
  hips.add(rightLeg);

  const torso = new THREE.Object3D();
  torso.name = 'torso';
  torso.position.set(0, 0.76, 0);
  hips.add(torso);

  const cape = new THREE.Object3D();
  cape.name = 'cape';
  cape.position.set(0, 0.66, -0.25);
  cape.rotation.x = 0.20;
  torso.add(cape);

  const headSocket = new THREE.Object3D();
  headSocket.name = 'headSocket';
  headSocket.position.set(0, 0.86, 0);
  headSocket.scale.setScalar(1.22);
  torso.add(headSocket);

  const eyePivot = new THREE.Object3D();
  eyePivot.name = 'eyePivot';
  eyePivot.position.set(0, 0.03, 0.205);
  headSocket.add(eyePivot);

  const leftArm = new THREE.Object3D();
  leftArm.name = 'leftArm';
  leftArm.position.set(0.45, 0.66, 0);
  torso.add(leftArm);

  const leftPauldron = new THREE.Object3D();
  leftPauldron.name = 'leftPauldron';
  leftPauldron.position.set(0.05, 0.06, 0);
  leftArm.add(leftPauldron);

  const offhandSocket = new THREE.Object3D();
  offhandSocket.name = 'offhandSocket';
  offhandSocket.position.set(0.10, -0.38, 0.22);
  offhandSocket.scale.setScalar(1.28);
  leftArm.add(offhandSocket);

  const rightArm = new THREE.Object3D();
  rightArm.name = 'rightArm';
  rightArm.position.set(-0.45, 0.66, 0);
  torso.add(rightArm);

  const rightPauldron = new THREE.Object3D();
  rightPauldron.name = 'rightPauldron';
  rightPauldron.position.set(-0.05, 0.06, 0);
  rightArm.add(rightPauldron);

  const weaponSocket = new THREE.Object3D();
  weaponSocket.name = 'weaponSocket';
  weaponSocket.position.set(0, -0.50, 0.14);
  weaponSocket.scale.setScalar(1.26);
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
 * Creates a Chiaroscuro Torch-Ink cel-shaded MeshStandardMaterial enhanced with
 * Fresnel rim lighting and per-instance `aInstEmissive` (hit-flash + poise glow).
 */
export function createEmissiveInstancedMaterial(opts: {
  vertexColors?: boolean;
  roughness?: number;
  metalness?: number;
  rimStrength?: number;
  rimColor?: string;
  celStrength?: number;
  shadowTint?: string;
  flatShading?: boolean;
  variantTag?: string;
}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    flatShading: opts.flatShading ?? true,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.18,
    vertexColors: opts.vertexColors ?? false,
  });

  return applyChiaroscuroShader(mat, {
    instancedEmissive: true,
    celStrength: opts.celStrength ?? 0.78,
    rimStrength: opts.rimStrength ?? 0.42,
    rimColor: opts.rimColor ?? '#ffd9a0',
    shadowTint: opts.shadowTint ?? '#171936',
    variantTag: opts.variantTag ?? 'actor',
  });
}

interface InstancedBatch {
  mesh: THREE.InstancedMesh;
  outlineMesh: THREE.InstancedMesh | null;
  emissiveAttr: THREE.InstancedBufferAttribute | null;
  emissiveData: Float32Array | null;
  count: number;
  capacity: number;
}

function createFlaredCapeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.64, 0.90, 0.075);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0) {
      // Flare the hem outward for a dramatic sweeping silhouette
      pos.setX(i, pos.getX(i) * 1.36);
      pos.setZ(i, pos.getZ(i) - 0.06);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function makeBatch(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  capacity: number,
  withEmissive: boolean,
  outlineMat: THREE.Material | null = null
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

  let outlineMesh: THREE.InstancedMesh | null = null;
  if (outlineMat) {
    outlineMesh = new THREE.InstancedMesh(geo, outlineMat, capacity);
    outlineMesh.castShadow = false;
    outlineMesh.receiveShadow = false;
    outlineMesh.frustumCulled = false;
    outlineMesh.count = 0;
  }

  let emissiveAttr: THREE.InstancedBufferAttribute | null = null;
  let emissiveData: Float32Array | null = null;
  if (withEmissive) {
    emissiveData = new Float32Array(capacity * 4);
    emissiveAttr = new THREE.InstancedBufferAttribute(emissiveData, 4);
    emissiveAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstEmissive', emissiveAttr);
  }

  return { mesh, outlineMesh, emissiveAttr, emissiveData, count: 0, capacity };
}

/**
 * Renders ALL active actors' 14-part Stylized Heroic articulated bodies + inverted-hull ink outlines:
 * 7 lit batches + 4 primary silhouette ink-outline batches (torso, cape, head, pauldrons).
 */
export class RigInstancedPool {
  public readonly group = new THREE.Group();
  public readonly maxActors: number;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly outlineMat: THREE.MeshBasicMaterial;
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

  // Precomputed local bone-to-part offset matrices (Stylized Heroic ~2.05m proportions)
  private readonly offTorso = new THREE.Matrix4().makeTranslation(0, 0.38, 0);
  private readonly offBelt = new THREE.Matrix4().makeTranslation(0, 0.09, 0);
  private readonly offLeg = new THREE.Matrix4()
    .makeTranslation(0, -0.36, 0)
    .multiply(new THREE.Matrix4().makeScale(1.0, 1.0, 1.0));
  private readonly offArm = new THREE.Matrix4()
    .makeTranslation(0, -0.26, 0)
    .multiply(new THREE.Matrix4().makeScale(0.95, 0.86, 0.95));
  private readonly fittedArm = new THREE.Matrix4();
  private readonly offCape = new THREE.Matrix4().makeTranslation(0, -0.43, -0.02);
  private readonly offHead = new THREE.Matrix4().makeTranslation(0, 0.04, 0);
  private readonly offPauldron = new THREE.Matrix4().makeTranslation(0, 0.02, 0);
  private readonly offEyeL = new THREE.Matrix4().makeTranslation(0.088, 0, 0);
  private readonly offEyeR = new THREE.Matrix4().makeTranslation(-0.088, 0, 0);

  constructor(maxActors = 48, theme: ArtThemeConfig = getArtTheme('chiaroscuro')) {
    this.maxActors = maxActors;
    this.group.name = 'RigInstancedPool';

    this.bodyMat = createEmissiveInstancedMaterial({
      vertexColors: false,
      roughness: theme.id === 'vaultbreakers' ? 0.56 : 0.72,
      metalness: theme.id === 'vaultbreakers' ? 0.24 : 0.18,
      celStrength: theme.actorCelStrength,
      rimStrength: theme.actorRimStrength,
      rimColor: theme.actorRimColor,
      shadowTint: theme.shadowTint,
      flatShading: theme.actorFlatShading,
      variantTag: `actor_${theme.id}`,
    });
    this.outlineMat = createInkOutlineMaterial(theme.actorOutlineThickness, theme.actorOutlineColor);
    const activeOutline = theme.actorInkOutlines ? this.outlineMat : null;
    this.eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Stylized Heroic (~5.0-head) faceted geometries (~280 tris per actor)
    const torsoGeo = new THREE.CylinderGeometry(0.40, 0.25, 0.74, theme.id === 'vaultbreakers' ? 8 : 6);
    const beltGeo = new THREE.CylinderGeometry(0.29, 0.30, 0.14, theme.id === 'vaultbreakers' ? 8 : 6);
    const limbGeo = new THREE.BoxGeometry(0.22, 0.70, 0.22);
    const capeGeo = createFlaredCapeGeometry();
    const headGeo = new THREE.DodecahedronGeometry(0.22, theme.id === 'vaultbreakers' ? 1 : 0);
    const pauldronGeo = new THREE.DodecahedronGeometry(0.205, 0);
    const eyeGeo = new THREE.BoxGeometry(0.082, 0.052, 0.05);

    this.torsoBatch = makeBatch(torsoGeo, this.bodyMat, maxActors, true, activeOutline);
    this.beltBatch = makeBatch(beltGeo, this.bodyMat, maxActors, true, null);
    this.limbBatch = makeBatch(limbGeo, this.bodyMat, maxActors * 4, true, activeOutline);
    this.capeBatch = makeBatch(capeGeo, this.bodyMat, maxActors, true, activeOutline);
    this.headBatch = makeBatch(headGeo, this.bodyMat, maxActors, true, activeOutline);
    this.pauldronBatch = makeBatch(pauldronGeo, this.bodyMat, maxActors * 2, true, activeOutline);
    this.eyeBatch = makeBatch(eyeGeo, this.eyeMat, maxActors * 2, false, null);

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
      if (b.outlineMesh) {
        this.group.add(b.outlineMesh);
      }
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
    if (batch.outlineMesh) {
      batch.outlineMesh.setMatrixAt(idx, this.tmpMat);
    }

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

  private armOffset(socket: THREE.Object3D, fit = false): THREE.Matrix4 {
    if (!fit) return this.offArm;
    const length = -socket.position.y;
    return this.fittedArm.makeScale(0.95, (length + 0.06) / 0.7, 0.95).setPosition(0, -length / 2, 0);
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
    this.pushOne(this.limbBatch, rig.leftArm.matrixWorld, this.armOffset(rig.offhandSocket, opts?.fitArms), palette.armor, er, eg, eb, ea, hitFlash);
    this.pushOne(this.limbBatch, rig.rightArm.matrixWorld, this.armOffset(rig.weaponSocket, opts?.fitArms), palette.armor, er, eg, eb, ea, hitFlash);

    // 4. Cape (if enabled)
    if (palette.hasCape && !opts?.isDummy) {
      this.pushOne(this.capeBatch, rig.cape.matrixWorld, this.offCape, palette.cape, er, eg, eb, ea, hitFlash);
    }

    // 5. Head
    if (!opts?.customHead) {
      this.pushOne(this.headBatch, rig.headSocket.matrixWorld, this.offHead, palette.head, er, eg, eb, ea, hitFlash);
    }

    // 6. Pauldrons (if enabled)
    if (palette.hasPauldrons && !opts?.isDummy) {
      this.pushOne(this.pauldronBatch, rig.leftPauldron.matrixWorld, this.offPauldron, palette.pauldron, er, eg, eb, ea, hitFlash);
      this.pushOne(this.pauldronBatch, rig.rightPauldron.matrixWorld, this.offPauldron, palette.pauldron, er, eg, eb, ea, hitFlash);
    }

    // 7. Eyes (skip for training dummy)
    if (!opts?.isDummy && !opts?.customHead) {
      const eyeCol = hitFlash > 0.5 ? '#ffffff' : palette.eye;
      this.pushOne(this.eyeBatch, rig.eyePivot.matrixWorld, this.offEyeL, eyeCol, 0, 0, 0, 0, 0);
      this.pushOne(this.eyeBatch, rig.eyePivot.matrixWorld, this.offEyeR, eyeCol, 0, 0, 0, 0, 0);
    }
  }

  public endFrame(): void {
    for (const b of this.allBatches) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.outlineMesh) {
        b.outlineMesh.count = b.count;
        b.outlineMesh.visible = b.count > 0;
      }
      if (b.count > 0) {
        b.mesh.instanceMatrix.needsUpdate = true;
        if (b.outlineMesh) b.outlineMesh.instanceMatrix.needsUpdate = true;
        if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
        if (b.emissiveAttr) b.emissiveAttr.needsUpdate = true;
      }
    }
  }

  public getDrawCallCount(): number {
    let dc = 0;
    for (const b of this.allBatches) {
      if (b.mesh.visible && b.count > 0) {
        dc++;
        if (b.outlineMesh) dc++;
      }
    }
    return dc;
  }

  public dispose(): void {
    for (const b of this.allBatches) {
      b.mesh.geometry.dispose();
    }
    this.bodyMat.dispose();
    this.outlineMat.dispose();
    this.eyeMat.dispose();
  }
}
