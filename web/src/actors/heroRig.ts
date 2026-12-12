import { Box3, Mesh, Object3D, Quaternion, Vector3 } from 'three';
import { smoothstep01 } from './animBlendMath';
import type { HeroMotion } from './heroMotion';
import type { ActorRig } from './rig';
import type { GltfActorInstance } from './gltfActors';

// The canonical GLBs have +Y bone lengths. Solve entirely in the model frame:
// world transforms, network corrections and squash never enter the IK.
const up = new Vector3(0, 1, 0);
const down = new Vector3(0, -1, 0);
const bowOffset = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const direction = new Vector3(), bend = new Vector3(), elbow = new Vector3();
const target = new Vector3(), offset = new Vector3(), foot = new Vector3();
const parent = new Quaternion(), inverse = new Quaternion(), joint = new Quaternion(), slot = new Quaternion();

class Limb {
  private readonly first: number;
  private readonly second: number;
  private readonly neutral: Quaternion;
  private readonly axis: Vector3;

  constructor(readonly top: Object3D, readonly mid: Object3D, tip: Object3D) {
    this.first = mid.position.length();
    this.second = 0;
    for (let node = tip; node !== mid && node.parent; node = node.parent) this.second += node.position.length();
    this.neutral = top.quaternion.clone();
    this.axis = up.clone().applyQuaternion(this.neutral);
  }

  /** Two-link IK: clamp unreachable targets, keep elbow/knee on the pole side. */
  solve(base: Quaternion, goal: Vector3, pole: Vector3): void {
    const a = this.first, b = this.second;
    const d = Math.max(Math.abs(a - b) + 0.001, Math.min(a + b - 0.001, goal.length()));
    const along = (a * a - b * b + d * d) / (2 * d);
    direction.copy(goal).normalize();
    bend.copy(pole).addScaledVector(direction, -direction.dot(pole)).normalize();
    elbow.copy(direction).multiplyScalar(along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
    inverse.copy(base).invert();
    joint.setFromUnitVectors(this.axis, offset.copy(elbow).normalize().applyQuaternion(inverse)).multiply(this.neutral);
    this.top.quaternion.copy(joint);
    inverse.premultiply(joint.invert());
    offset.copy(direction).multiplyScalar(d).sub(elbow).normalize().applyQuaternion(inverse);
    this.mid.quaternion.setFromUnitVectors(up, offset);
    // Return the inverse model orientation at the end of this chain.
    inverse.premultiply(joint.copy(this.mid.quaternion).invert());
  }
}

class Side {
  readonly arm: Limb;
  readonly leg: Limb;
  readonly clavicle: Object3D;
  readonly wrist: Object3D;
  readonly hand: Object3D;
  readonly socket: Object3D;
  readonly ankle: Object3D;
  readonly footRest: Quaternion;
  readonly pole: Vector3;
  readonly knee: Vector3;

  constructor(bone: (name: string) => Object3D, readonly sign: number) {
    const get = (part: string) => bone(part + (sign === 1 ? 'l' : 'r'));
    this.clavicle = get('clavicle');
    this.wrist = get('wrist');
    this.hand = get('hand');
    this.socket = get('handslot');
    this.ankle = get('foot');
    this.arm = new Limb(get('upperarm'), get('lowerarm'), this.socket);
    this.leg = new Limb(get('upperleg'), get('lowerleg'), this.ankle);
    this.footRest = this.leg.top.quaternion.clone().multiply(this.leg.mid.quaternion).multiply(this.ankle.quaternion);
    this.pole = new Vector3(sign * 0.8, -1, -0.38);
    this.knee = new Vector3(sign * 0.19, 0, 1);
  }

  solve(p: HeroMotion, chest: Quaternion, pelvis: Quaternion, hipHeight: number): void {
    const left = this.sign === 1;
    const bow = p.kind === 'z_archer';
    // The shoulder centre is the clavicle origin projected onto the spine.
    parent.copy(chest).multiply(this.clavicle.quaternion);
    target.copy(left ? p.left : p.right)
      .sub(offset.set(this.clavicle.position.x, 0, this.clavicle.position.z).applyQuaternion(chest))
      .sub(offset.copy(this.arm.top.position).applyQuaternion(parent));
    if (bow && !left) {
      // Drawing brings the hand almost back to the shoulder. Keep the
      // pole behind and below it instead of flipping through the arm axis.
      this.pole.set(-0.8, -1 + 0.16 * p.draw, -0.38 - 0.65 * p.draw);
    }
    this.arm.solve(parent, target, this.pole);
    this.wrist.quaternion.identity();
    this.hand.quaternion.identity();
    if (!left || bow) {
      // Sword/staff/arrow shafts use +Y. The bow spans local Z; its +Y is the shot axis.
      this.socket.quaternion.copy(inverse).multiply(p.weapon);
    }

    p.foot(this.sign, foot);
    target.copy(foot);
    target.x -= p.shiftX;
    target.z += this.sign * p.lift * 0.44 - p.shiftZ;
    target.y += 0.14 - hipHeight + p.lift * (left ? 0.44 : 0.19);
    target.sub(offset.copy(this.leg.top.position).applyQuaternion(pelvis));
    const toe = p.footYaw(this.sign);
    this.knee.x = this.sign * 0.19 + toe;
    this.leg.solve(pelvis, target, this.knee);
    this.ankle.quaternion.copy(inverse).multiply(joint.setFromAxisAngle(up, toe)).multiply(this.footRest);
    this.ankle.rotateX(foot.y * 1.35 + p.lift * 0.7);
  }
}

/** Post-mixer control layer, bound only to the three default 29-joint rigs. */
export class HeroRig {
  private readonly hips: Object3D;
  private readonly spine: Object3D;
  private readonly chest: Object3D;
  private readonly neck: Object3D;
  private readonly head: Object3D;
  private readonly height: number;
  private readonly sides: Side[];
  private readonly joints: { bone: Object3D; mixed: Quaternion; last: Quaternion }[] = [];
  private readonly mixedHips = new Vector3();
  private readonly lastHips = new Vector3();
  private readonly torso = new Quaternion();
  private readonly pelvis = new Quaternion();
  private applied = false;
  private fade = 0;

  constructor(model: Object3D) {
    const get = (name: string) => {
      const bone = model.getObjectByName(name)!;
      this.joints.push({ bone, mixed: new Quaternion(), last: new Quaternion() });
      return bone;
    };
    this.hips = get('hips');
    this.height = this.hips.position.y;
    this.spine = get('spine');
    this.chest = get('chest');
    this.neck = get('neck');
    this.head = get('head');
    this.sides = [new Side(get, 1), new Side(get, -1)];
  }

  // Three skips properties that haven't changed since the previous mixer
  // evaluation. Restore the underlying sample even for an update(0) hitstop.
  restore(): void {
    if (!this.applied) return;
    for (const j of this.joints) j.bone.quaternion.copy(j.mixed);
    this.hips.position.copy(this.mixedHips);
    this.applied = false;
  }

  apply(p: HeroMotion | null, dt: number): void {
    if (!p && this.fade <= 0) return;
    this.applied = true;
    for (const j of this.joints) j.mixed.copy(j.bone.quaternion);
    this.mixedHips.copy(this.hips.position);
    if (!p) {
      this.fade = Math.max(0, this.fade - dt / 0.065);
      const k = smoothstep01(this.fade);
      for (const j of this.joints) j.bone.quaternion.slerp(j.last, k);
      this.hips.position.lerp(this.lastHips, k);
      return;
    }
    this.fade = 1;
    const y = this.height - p.drop;
    this.hips.position.set(p.shiftX, y + p.lift, p.shiftZ);
    this.pelvis.setFromAxisAngle(up, p.yaw * 0.32);
    this.hips.quaternion.setFromAxisAngle(up, p.turn).multiply(this.pelvis);
    this.spine.rotation.set(p.pitch * 0.56, p.yaw * 0.38, p.roll * 0.5, 'YXZ');
    this.chest.rotation.set(p.pitch * 0.44, p.yaw * 0.3, p.roll * 0.5, 'YXZ');
    this.neck.rotation.set(-p.pitch * 0.45, -p.yaw * 0.41, -p.roll * 0.3);
    this.head.rotation.set(-p.pitch * 0.36, -p.yaw * 0.39, 0);
    this.torso.copy(this.pelvis).multiply(this.spine.quaternion).multiply(this.chest.quaternion);
    for (const side of this.sides) side.solve(p, this.torso, this.pelvis, y);
    for (const j of this.joints) j.last.copy(j.bone.quaternion);
    this.lastHips.copy(this.hips.position);
  }
}

/** Same targets for the instanced fallback, whose arms are single rigid links. */
export function applyHeroFallback(rig: ActorRig, p: HeroMotion, recoil: number): void {
  rig.hips.position.set(p.shiftX, p.lift - p.drop, p.shiftZ);
  rig.hips.rotation.set(0, p.turn, 0);
  rig.torso.rotation.set(p.pitch + recoil, p.yaw, p.roll, 'YXZ');
  rig.cape.rotation.set(0.25 + 0.5 * p.gait + p.lift + 0.45 * p.pitch, 0, -p.roll);
  rig.headSocket.rotation.set(-p.pitch * 0.75, -p.yaw * 0.8, 0);
  for (const side of [1, -1]) {
    const left = side === 1;
    const arm = left ? rig.leftArm : rig.rightArm;
    const leg = left ? rig.leftLeg : rig.rightLeg;
    const socket = left ? rig.offhandSocket : rig.weaponSocket;
    inverse.copy(rig.torso.quaternion).invert();
    target.copy(left ? p.left : p.right).applyQuaternion(inverse);
    target.x -= arm.position.x;
    arm.quaternion.setFromUnitVectors(down, direction.copy(target).normalize());
    // Scale only the instanced limb, not the parent of a rotating weapon.
    socket.position.set(0, -target.length(), 0);
    socket.scale.setScalar(p.kind === 'player' ? 0.9 : p.kind === 'wizard' ? 0.74 : 1);
    slot.copy(p.weapon);
    if (left && p.kind === 'z_archer') slot.multiply(bowOffset);
    socket.quaternion.copy(arm.quaternion).invert().multiply(inverse).multiply(slot);
    p.foot(side, foot);
    foot.x -= leg.position.x + p.shiftX;
    foot.z += side * p.lift * 0.44 - p.shiftZ;
    foot.y += -0.73 + p.drop + p.lift * (left ? 0.44 : 0.19);
    leg.quaternion.setFromUnitVectors(down, direction.copy(foot).normalize());
    leg.scale.y = foot.length() / 0.71;
  }
}

export function resetHeroFallback(rig: ActorRig): void {
  rig.hips.position.set(0, 0, 0);
  rig.leftLeg.scale.y = rig.rightLeg.scale.y = 1;
  rig.weaponSocket.position.set(0, -0.5, 0.14);
  rig.offhandSocket.position.set(0.1, -0.38, 0.22);
  rig.weaponSocket.scale.setScalar(1.26);
  rig.offhandSocket.scale.setScalar(1.28);
}

const lengths = new WeakMap<Object3D, number>();

/** Resolve the visible mesh in socket space, including the GLB's import rotation. */
export function getHeroWeaponTip(inst: GltfActorInstance, out: Vector3): Vector3 {
  const socket = inst.weaponAttachBone!;
  const weapon = inst.mountedRight?.root ?? inst.swappedWeaponMesh ?? inst.defaultWeaponNode;
  if (inst.archetype === 'ranger' || !weapon) return socket.getWorldPosition(out);
  let length = lengths.get(weapon);
  if (length === undefined) {
    const box = new Box3();
    weapon.traverse(node => {
      if (!(node instanceof Mesh)) return;
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      const bounds = node.geometry.boundingBox.clone();
      for (let part: Object3D | null = node; part && part !== socket; part = part.parent) {
        part.updateMatrix();
        bounds.applyMatrix4(part.matrix);
      }
      box.union(bounds);
    });
    length = box.isEmpty() ? 0 : box.max.y;
    lengths.set(weapon, length);
  }
  return socket.localToWorld(out.set(0, length, 0));
}
