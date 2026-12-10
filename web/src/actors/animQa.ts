import * as THREE from 'three';

/**
 * Opt-in animation QA probe (`?animqa=1`): records, per actor id, the world position of the
 * weapon hand of the rigged GLB after animation was applied, plus the visual facing and blend
 * state. Headless tools read it through `window.__riftideAnimQA.get(actorId)`.
 *
 * (The regular telemetry `weaponTipPos` only follows the GLB on the League pack; KayKit / Base
 * rigs fall back to the primitive rig there because GLTFLoader strips the dots from bone names.)
 */
export const ANIM_QA_ENABLED: boolean = (() => {
  if (typeof window === 'undefined' || !window.location) return false;
  return new URLSearchParams(window.location.search).get('animqa') === '1';
})();

export interface AnimQaSample {
  hand: { x: number; y: number; z: number } | null;
  handBone: string;
  visualYaw: number;
  clip: string;
  weightSum: number;
  blendedActions: number;
}

// GLTFLoader sanitizes node names ("handslot.r" -> "handslotr"), so both spellings are listed.
const HAND_BONE_CANDIDATES = [
  'Buffbone_Cstm_Rifle_Barrel_Loc',
  'Buffbone_Glb_Weapon_1',
  'handslotr',
  'handslot.r',
  'handr',
  'hand.r',
  'R_Hand',
];

const samples = new Map<number, AnimQaSample>();
const handBones = new WeakMap<THREE.Object3D, THREE.Object3D | null>();
const tmp = new THREE.Vector3();

function findHandBone(model: THREE.Object3D): THREE.Object3D | null {
  if (handBones.has(model)) return handBones.get(model) ?? null;
  let found: THREE.Object3D | null = null;
  for (const name of HAND_BONE_CANDIDATES) {
    found = model.getObjectByName(name) ?? null;
    if (found) break;
  }
  handBones.set(model, found);
  return found;
}

export function recordAnimQaSample(
  actorId: number,
  root: THREE.Object3D,
  model: THREE.Object3D,
  clip: string,
  blend: { getWeightSum(): number; getBlendedActionCount(): number } | null
): void {
  const weightSum = blend ? blend.getWeightSum() : 1;
  const blendedActions = blend ? blend.getBlendedActionCount() : 1;
  const bone = findHandBone(model);
  let hand: AnimQaSample['hand'] = null;
  if (bone) {
    root.updateMatrixWorld(true);
    bone.getWorldPosition(tmp);
    hand = { x: tmp.x, y: tmp.y, z: tmp.z };
  }
  samples.set(actorId, {
    hand,
    handBone: bone?.name ?? '',
    visualYaw: root.rotation.y,
    clip,
    weightSum,
    blendedActions,
  });
}

if (ANIM_QA_ENABLED && typeof window !== 'undefined') {
  (window as unknown as { __riftideAnimQA: unknown }).__riftideAnimQA = {
    get: (actorId: number): AnimQaSample | null => samples.get(actorId) ?? null,
  };
}
