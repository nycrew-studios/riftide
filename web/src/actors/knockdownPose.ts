import * as THREE from 'three';

// A mixer may skip writing a bone whose sampled value did not change. Restore its
// last sample before the next update so the overlay can never feed back into it.
class Joint {
  readonly rest: THREE.Quaternion;
  readonly sampled = new THREE.Quaternion();
  private readonly target = new THREE.Quaternion();
  private readonly angles = new THREE.Euler();

  constructor(readonly bone: THREE.Object3D) {
    this.rest = bone.quaternion.clone();
  }

  bend(weight: number, pitch: number, roll = 0) {
    this.sampled.copy(this.bone.quaternion);
    this.target.setFromEuler(this.angles.set(pitch, 0, roll)).multiply(this.rest);
    this.bone.quaternion.slerp(this.target, weight);
  }
}

/** SPEC-0021 AC-33. Local pose only. The simulation supplies the arc, landing and recovery frames. */
export class KnockdownPose {
  private readonly height: number;
  private readonly sampledPosition = new THREE.Vector3();
  private readonly hips: Joint;
  private readonly chest: Joint;
  private readonly limbs: { side: number; arm: Joint; thigh: Joint; calf: Joint }[];
  private readonly joints: Joint[];
  active = false;

  constructor(model: THREE.Object3D) {
    // GLTFLoader removes the periods from upperleg.l, upperleg.r, etc.
    const joint = (name: string) => new Joint(model.getObjectByName(name)!);
    this.hips = joint('hips');
    this.height = this.hips.bone.position.y;
    this.chest = joint('chest');
    this.limbs = ['l', 'r'].map((suffix, i) => ({
      side: i === 0 ? 1 : -1,
      arm: joint('upperarm' + suffix),
      thigh: joint('upperleg' + suffix),
      calf: joint('lowerleg' + suffix),
    }));
    this.joints = [this.hips, this.chest, ...this.limbs.flatMap(l => [l.arm, l.thigh, l.calf])];
  }

  restore(): void {
    if (!this.active) return;
    for (const joint of this.joints) joint.bone.quaternion.copy(joint.sampled);
    this.hips.bone.position.copy(this.sampledPosition);
    this.active = false;
  }

  /** Run after the mixer. Keep the feet forward in flight and fold the knees under the rising chest. */
  apply(phase: number, frame: number, altitude: number): void {
    if (phase < 2 || phase > 5) return;
    const air = phase === 2 || phase === 3;
    const rise = phase === 5 ? THREE.MathUtils.smoothstep(frame, 0, 24) : 0;
    const weight = air ? THREE.MathUtils.smoothstep(frame + 1, 0, 6) : 1 - THREE.MathUtils.smoothstep(rise, 0.65, 1);
    if (weight === 0) return;
    this.active = true;
    const fold = Math.sin(rise * Math.PI);
    // Keep the launch upright until lift-off. Match the prone pose at the
    // first ground contact so small rebounds move with the root.
    const flight = air ? Math.max(
      1 - THREE.MathUtils.smoothstep(frame, 0, 5),
      THREE.MathUtils.smoothstep(altitude, 0, 0.48),
    ) : 0;
    const height = 0.22 + 0.54 * flight + 0.78 * rise;
    const p = this.hips.bone.position;
    this.sampledPosition.copy(p);
    p.y += (this.height * height - p.y) * weight;
    this.hips.bend(weight, -1.52 * (1 - rise) + 0.49 * flight);
    this.chest.bend(weight, 0.08 + 0.49 * fold - 0.30 * flight);
    for (const { side, arm, thigh, calf } of this.limbs) {
      arm.bend(weight, -0.22 - fold * 0.54, side * (0.60 * flight - 0.18));
      thigh.bend(weight, -0.18 - 0.78 * fold - (0.31 + 0.19 * side) * flight, side * 0.12);
      calf.bend(weight, -0.11 - 1.31 * fold - (0.56 + 0.22 * side) * flight);
    }
  }
}
