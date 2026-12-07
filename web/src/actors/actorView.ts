import * as THREE from 'three';
import type { ActorSnapshot, HeroInventoryInfo } from '../sim/types';
import { CLASS_META, type PlayerClassId } from '../sim/types';
import {
  createActorRig,
  createEmissiveInstancedMaterial,
  getActorPalette,
  getActorScale,
  getWeaponTipWorldPos,
  RigInstancedPool,
  type ActorPalette,
  type ActorRig,
} from './rig';
import {
  getGearDisplayColor,
  getGearMeshByKey,
  getWeaponTipLength,
  resolveGearKey,
  type GearSlot,
} from './gearCatalog';
import { applyPoseToRig, sampleMovePose, type MovePose } from './animTracks';

interface GearBatch {
  mesh: THREE.InstancedMesh;
  emissiveAttr: THREE.InstancedBufferAttribute;
  emissiveData: Float32Array;
  count: number;
  capacity: number;
}

interface ActorViewRecord {
  id: number;
  kind: string;
  rig: ActorRig;
  palette: ActorPalette;
  weaponKey: string;
  offhandKey: string;
  headKey: string;
  lastWornWeapon: string;
  lastWornOffhand: string;
  lastWornHead: string;
  hitFlashFrames: number;
  hitstopLeft: number;
  recoilPitch: number;
  visible: boolean;
  alpha: number;
  frozenPose: MovePose | null;
  koElapsed: number;
  lastSeenFrame: number;
}

export type HitstopTier = 'light' | 'heavy' | 'break';

export type GearSwapCallback = (
  x: number,
  y: number,
  z: number,
  colorHex: string,
  slot: GearSlot,
  itemId: string
) => void;

const HITSTOP_SECONDS: Record<HitstopTier, number> = {
  light: 0.03,
  heavy: 0.065,
  break: 0.09,
};

/**
 * Manages visual presentation of all actors:
 * - 14-part articulated rigs rendered via RigInstancedPool (7 draw calls)
 * - Instanced vertex-colored 3D gear grouped by gearKey (1 draw call per active gear type)
 * - Pooled ground shadows (1 draw call) + hero aim ring (1 draw call)
 * - Pooled enemy/boss health bars (2 draw calls total, 0 when undamaged)
 */
export class ActorViewManager {
  public readonly group = new THREE.Group();
  public readonly rigPool: RigInstancedPool;

  private readonly maxActors: number;
  private readonly records = new Map<number, ActorViewRecord>();
  private readonly gearBatches = new Map<string, GearBatch>();
  private readonly gearMat: THREE.MeshStandardMaterial;

  // Ground shadows (1 draw call)
  private readonly shadowMesh: THREE.InstancedMesh;
  // Hero ground aim ring + forward chevron (1 draw call)
  private readonly aimGroup = new THREE.Group();
  private readonly aimMesh: THREE.Mesh;
  private readonly aimMat: THREE.MeshBasicMaterial;
  // Instanced enemy/boss health bars (2 draw calls max)
  private readonly hpBackMesh: THREE.InstancedMesh;
  private readonly hpFillMesh: THREE.InstancedMesh;

  private heroId = -1;
  private syncFrame = 0;
  private onGearSwap: GearSwapCallback | null = null;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScl = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();
  private readonly flatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0));

  constructor(parent?: THREE.Object3D, maxActors = 48) {
    this.maxActors = maxActors;
    this.group.name = 'ActorViewManager';

    this.rigPool = new RigInstancedPool(maxActors);
    this.group.add(this.rigPool.group);

    this.gearMat = createEmissiveInstancedMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.35,
    });

    // Ground contact shadow batch
    const shadowGeo = new THREE.CircleGeometry(0.55, 12);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x05060a,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, maxActors);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.shadowMesh.visible = false;
    this.group.add(this.shadowMesh);

    // Hero aim ring + forward direction pointer (merged into 1 geometry = 1 DC)
    this.aimMat = new THREE.MeshBasicMaterial({
      color: 0xd4a656,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const aimGeo = this.buildAimIndicatorGeo();
    this.aimMesh = new THREE.Mesh(aimGeo, this.aimMat);
    this.aimMesh.frustumCulled = false;
    this.aimGroup.position.y = 0.035;
    this.aimGroup.add(this.aimMesh);
    this.aimGroup.visible = false;
    this.group.add(this.aimGroup);

    // Enemy/Boss 3D health bars (2 instanced meshes = 2 DCs when any enemy is damaged)
    const barGeo = new THREE.PlaneGeometry(1.0, 0.12);
    const barBackMat = new THREE.MeshBasicMaterial({
      color: 0x12141c,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const barFillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.hpBackMesh = new THREE.InstancedMesh(barGeo, barBackMat, maxActors);
    this.hpFillMesh = new THREE.InstancedMesh(barGeo, barFillMat, maxActors);
    this.hpBackMesh.renderOrder = 10;
    this.hpFillMesh.renderOrder = 11;
    this.hpBackMesh.frustumCulled = false;
    this.hpFillMesh.frustumCulled = false;
    this.hpBackMesh.count = 0;
    this.hpFillMesh.count = 0;
    this.hpBackMesh.visible = false;
    this.hpFillMesh.visible = false;
    const initFill = new THREE.Color(0xd93b3b);
    for (let i = 0; i < maxActors; i++) {
      this.hpFillMesh.setColorAt(i, initFill);
    }
    this.group.add(this.hpBackMesh, this.hpFillMesh);

    if (parent) {
      parent.add(this.group);
    }
  }

  private buildAimIndicatorGeo(): THREE.BufferGeometry {
    // Ring on XZ plane + forward chevron at +Z
    const ring = new THREE.RingGeometry(0.56, 0.66, 24);
    ring.rotateX(-Math.PI * 0.5);
    const pos = ring.attributes.position;
    const arrowVerts = new Float32Array([
      -0.16, 0, 0.72,
      0.16, 0, 0.72,
      0.0, 0, 1.04,
    ]);
    const nonIdx = ring.toNonIndexed();
    ring.dispose();
    const basePos = nonIdx.attributes.position.array as Float32Array;
    const combined = new Float32Array(basePos.length + arrowVerts.length);
    combined.set(basePos, 0);
    combined.set(arrowVerts, basePos.length);
    nonIdx.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(combined, 3));
    geo.computeVertexNormals();
    void pos;
    return geo;
  }

  public setHeroId(heroId: number): void {
    this.heroId = heroId;
  }

  public setOnGearSwap(cb: GearSwapCallback | null): void {
    this.onGearSwap = cb;
  }

  public setActorVisibility(actorId: number, visible: boolean, alpha = 1.0): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.visible = visible;
    rec.alpha = visible ? Math.max(0, Math.min(1, alpha)) : 0;
  }

  public triggerHitFlash(actorId: number, frames = 2, recoilStrength = -0.35): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.hitFlashFrames = Math.max(rec.hitFlashFrames, frames);
    rec.recoilPitch = recoilStrength;
  }

  public triggerHitstop(actorId: number, tier: HitstopTier): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.hitstopLeft = Math.max(rec.hitstopLeft, HITSTOP_SECONDS[tier]);
  }

  public getActorRig(actorId: number): ActorRig | undefined {
    return this.records.get(actorId)?.rig;
  }

  public getWeaponTipPos(actorId: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const rec = this.records.get(actorId);
    if (!rec) return null;
    return getWeaponTipWorldPos(rec.rig, out);
  }

  private getOrCreateGearBatch(gearKey: string): GearBatch | null {
    let batch = this.gearBatches.get(gearKey);
    if (batch) return batch;
    const srcGeo = getGearMeshByKey(gearKey);
    if (!srcGeo) return null;

    // Clone geometry so each instanced mesh owns its own dynamic aInstEmissive buffer
    const geo = srcGeo.clone();
    const cap = Math.min(this.maxActors, 24);
    const emissiveData = new Float32Array(cap * 4);
    const emissiveAttr = new THREE.InstancedBufferAttribute(emissiveData, 4);
    emissiveAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstEmissive', emissiveAttr);

    const mesh = new THREE.InstancedMesh(geo, this.gearMat, cap);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    this.group.add(mesh);

    batch = { mesh, emissiveAttr, emissiveData, count: 0, capacity: cap };
    this.gearBatches.set(gearKey, batch);
    return batch;
  }

  private pushGear(
    gearKey: string,
    socketWorld: THREE.Matrix4,
    er: number,
    eg: number,
    eb: number,
    ea: number
  ): void {
    if (!gearKey) return;
    const batch = this.getOrCreateGearBatch(gearKey);
    if (!batch || batch.count >= batch.capacity) return;

    const idx = batch.count;
    batch.mesh.setMatrixAt(idx, socketWorld);
    const o = idx * 4;
    batch.emissiveData[o] = er;
    batch.emissiveData[o + 1] = eg;
    batch.emissiveData[o + 2] = eb;
    batch.emissiveData[o + 3] = ea;
    batch.count = idx + 1;
  }

  private getOrCreateRecord(actor: ActorSnapshot): ActorViewRecord {
    let rec = this.records.get(actor.id);
    if (rec && rec.kind === actor.kind) {
      return rec;
    }

    const scale = getActorScale(actor.kind);
    const rig = createActorRig(actor.kind, scale);
    const palette = getActorPalette(actor.kind);

    const weaponKey = resolveGearKey('', 'weapon', actor.kind);
    const offhandKey = resolveGearKey('', 'offhand', actor.kind);
    const headKey = resolveGearKey('', 'head', actor.kind);
    rig.weaponTipLocalY = getWeaponTipLength('', actor.kind);

    rec = {
      id: actor.id,
      kind: actor.kind,
      rig,
      palette,
      weaponKey,
      offhandKey,
      headKey,
      lastWornWeapon: '',
      lastWornOffhand: '',
      lastWornHead: '',
      hitFlashFrames: 0,
      hitstopLeft: 0,
      recoilPitch: 0,
      visible: true,
      alpha: 1.0,
      frozenPose: null,
      koElapsed: 0,
      lastSeenFrame: this.syncFrame,
    };
    this.records.set(actor.id, rec);
    return rec;
  }

  private syncHeroGear(
    rec: ActorViewRecord,
    actor: ActorSnapshot,
    inventory: HeroInventoryInfo
  ): void {
    const wornWeapon = inventory.worn.weapon ?? '';
    const wornOffhand = inventory.worn.shield ?? inventory.worn.offhand ?? '';
    const wornHead = inventory.worn.head ?? '';

    const classMeta = CLASS_META[actor.kind as PlayerClassId];
    const effWeapon = wornWeapon || classMeta?.starterWeapon || '';
    const effOffhand = wornOffhand || classMeta?.starterShield || '';
    const effHead = wornHead || classMeta?.starterHead || '';

    const nextWeaponKey = resolveGearKey(effWeapon, 'weapon', actor.kind);
    const nextOffhandKey = resolveGearKey(effOffhand, 'offhand', actor.kind);
    const nextHeadKey = resolveGearKey(effHead, 'head', actor.kind);

    // Emit gear-swap burst when an already-initialized hero changes worn gear!
    if (rec.lastWornWeapon && wornWeapon && wornWeapon !== rec.lastWornWeapon) {
      const col = getGearDisplayColor(wornWeapon, 'weapon', actor.kind);
      this.onGearSwap?.(actor.x, actor.y + 1.15, actor.z, col, 'weapon', wornWeapon);
    }
    if (rec.lastWornOffhand && wornOffhand && wornOffhand !== rec.lastWornOffhand) {
      const col = getGearDisplayColor(wornOffhand, 'offhand', actor.kind);
      this.onGearSwap?.(actor.x, actor.y + 1.1, actor.z, col, 'offhand', wornOffhand);
    }
    if (rec.lastWornHead && wornHead && wornHead !== rec.lastWornHead) {
      const col = getGearDisplayColor(wornHead, 'head', actor.kind);
      this.onGearSwap?.(actor.x, actor.y + 1.55, actor.z, col, 'head', wornHead);
    }

    rec.lastWornWeapon = effWeapon;
    rec.lastWornOffhand = effOffhand;
    rec.lastWornHead = effHead;
    rec.weaponKey = nextWeaponKey;
    rec.offhandKey = nextOffhandKey;
    rec.headKey = nextHeadKey;
    rec.rig.weaponTipLocalY = getWeaponTipLength(effWeapon, actor.kind);
  }

  public sync(
    actors: ActorSnapshot[],
    dt: number,
    elapsedTime: number,
    heroInventory?: HeroInventoryInfo | null,
    camera?: THREE.Camera | null
  ): void {
    this.syncFrame++;
    this.rigPool.beginFrame();
    for (const b of this.gearBatches.values()) {
      b.count = 0;
    }

    let shadowCount = 0;
    let hpCount = 0;
    let heroAimVisible = false;

    const camQuat = camera ? camera.quaternion : this.tmpQuat.identity();

    for (const actor of actors) {
      if (!actor.active) continue;

      const rec = this.getOrCreateRecord(actor);
      rec.lastSeenFrame = this.syncFrame;

      const isHero = actor.id === this.heroId || (this.heroId < 0 && actor.team === 1);
      if (isHero && heroInventory) {
        this.syncHeroGear(rec, actor, heroInventory);
      }

      // Position & facing (local +Z = forward, matches atan2(faceX, faceZ))
      const yaw = Math.atan2(actor.faceX, actor.faceZ);
      rec.rig.root.position.set(actor.x, actor.y, actor.z);
      rec.rig.root.rotation.set(0, yaw, 0);

      // Update KO fall animation
      if (actor.ko) {
        rec.koElapsed += dt;
      } else {
        rec.koElapsed = 0;
      }

      // Update recoil pitch damping
      rec.recoilPitch *= Math.exp(-dt * 14);
      if (Math.abs(rec.recoilPitch) < 0.002) rec.recoilPitch = 0;

      // Local visual hitstop freezes pose progress
      let pose: MovePose;
      if (rec.hitstopLeft > 0) {
        rec.hitstopLeft = Math.max(0, rec.hitstopLeft - dt);
        pose =
          rec.frozenPose ??
          sampleMovePose(
            actor.moveName,
            actor.moveFrame,
            actor.moveDuration,
            actor.moveActiveStart,
            actor.moveActiveEnd,
            actor.heldMask,
            actor.reactPhase,
            actor.reactFrame,
            actor.walkSpeed,
            elapsedTime
          );
      } else {
        pose = sampleMovePose(
          actor.moveName,
          actor.moveFrame,
          actor.moveDuration,
          actor.moveActiveStart,
          actor.moveActiveEnd,
          actor.heldMask,
          actor.reactPhase,
          actor.reactFrame,
          actor.walkSpeed,
          elapsedTime
        );
        rec.frozenPose = pose;
      }

      // Apply KO collapse
      if (actor.ko) {
        const fall = Math.min(1, rec.koElapsed / 0.35);
        pose = {
          ...pose,
          hipPitch: -1.48 * fall,
          hipY: -0.52 * fall,
          isPoiseWindow: false,
          isWindup: false,
        };
      }

      applyPoseToRig(rec.rig, pose, rec.recoilPitch);

      // Visibility / LOS occlusion check (hero is always visible)
      const alpha = isHero ? 1.0 : rec.visible ? rec.alpha : 0;
      if (alpha < 0.05 || (actor.ko && rec.koElapsed > 2.2)) {
        continue;
      }

      // Hit-flash (2-frame pure white) and uninterruptible poise highlight
      const hitFlash = rec.hitFlashFrames > 0 ? 1.0 : 0.0;
      if (rec.hitFlashFrames > 0) {
        rec.hitFlashFrames--;
      }
      const poiseGlow = !actor.ko && pose.isPoiseWindow ? 1.0 : 0.0;
      const isDummy = actor.kind.toLowerCase().includes('dummy');

      this.rigPool.pushActor(rec.rig, rec.palette, {
        hitFlash,
        poiseGlow,
        alpha,
        isDummy,
      });

      // Push socketed gear (skip gear on collapsed KO bodies to keep scene crisp & save DCs)
      if (!actor.ko) {
        let er = 0, eg = 0, eb = 0, ea = 0;
        if (hitFlash > 0.01) {
          er = 1; eg = 1; eb = 1; ea = hitFlash;
        } else if (poiseGlow > 0.01) {
          er = 0.847; eg = 0.925; eb = 1.0; ea = 0.68;
        }
        this.pushGear(rec.weaponKey, rec.rig.weaponSocket.matrixWorld, er, eg, eb, ea);
        this.pushGear(rec.offhandKey, rec.rig.offhandSocket.matrixWorld, er, eg, eb, ea);
        this.pushGear(rec.headKey, rec.rig.headSocket.matrixWorld, er, eg, eb, ea);
      }

      // Ground contact shadow
      if (shadowCount < this.maxActors) {
        const sScale = rec.rig.scale * (actor.ko ? 1.15 : 1.0);
        this.tmpPos.set(actor.x, 0.02, actor.z);
        this.tmpScl.set(sScale, sScale, 1);
        this.tmpMat.compose(this.tmpPos, this.flatQuat, this.tmpScl);
        this.shadowMesh.setMatrixAt(shadowCount++, this.tmpMat);
      }

      // Hero ground aim indicator
      if (isHero && !actor.ko) {
        heroAimVisible = true;
        this.aimGroup.position.set(actor.x, actor.y + 0.035, actor.z);
        this.aimGroup.rotation.y = yaw;
        const meta = CLASS_META[actor.kind as PlayerClassId];
        if (meta) {
          this.aimMat.color.set(meta.colorHex);
        }
      }

      // Damaged enemy or boss health bar
      const isBoss = actor.kind.toLowerCase().includes('bellwarden') || actor.kind.toLowerCase().includes('boss');
      if (!isHero && !actor.ko && actor.maxHp > 0 && (actor.hp < actor.maxHp || isBoss) && hpCount < this.maxActors) {
        const ratio = Math.max(0, Math.min(1, actor.hp / actor.maxHp));
        const barW = isBoss ? 1.9 : 1.05 * Math.min(1.3, rec.rig.scale);
        const barY = actor.y + 2.15 * rec.rig.scale;

        // Background bar
        this.tmpPos.set(actor.x, barY, actor.z);
        this.tmpScl.set(barW + 0.08, isBoss ? 1.35 : 1.0, 1);
        this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
        this.hpBackMesh.setMatrixAt(hpCount, this.tmpMat);

        // Foreground fill bar (left-aligned along camera right axis)
        const fillW = Math.max(0.02, barW * ratio);
        const shift = -(barW - fillW) * 0.5;
        const rightX = shift;
        this.tmpPos.set(rightX, 0, 0.005).applyQuaternion(camQuat);
        this.tmpPos.x += actor.x;
        this.tmpPos.y += barY;
        this.tmpPos.z += actor.z;
        this.tmpScl.set(fillW, isBoss ? 1.05 : 0.72, 1);
        this.tmpMat.compose(this.tmpPos, camQuat, this.tmpScl);
        this.hpFillMesh.setMatrixAt(hpCount, this.tmpMat);

        this.tmpCol.set(isBoss ? '#ff5533' : ratio < 0.35 ? '#ff3b3b' : '#e04f43');
        this.hpFillMesh.setColorAt(hpCount, this.tmpCol);
        hpCount++;
      }
    }

    // Prune despawned actors
    for (const [id, rec] of this.records) {
      if (rec.lastSeenFrame < this.syncFrame - 2) {
        this.records.delete(id);
      }
    }

    // Finalize all instanced batches
    this.rigPool.endFrame();

    for (const b of this.gearBatches.values()) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count > 0) {
        b.mesh.instanceMatrix.needsUpdate = true;
        b.emissiveAttr.needsUpdate = true;
      }
    }

    this.shadowMesh.count = shadowCount;
    this.shadowMesh.visible = shadowCount > 0;
    if (shadowCount > 0) this.shadowMesh.instanceMatrix.needsUpdate = true;

    this.aimGroup.visible = heroAimVisible;

    this.hpBackMesh.count = hpCount;
    this.hpFillMesh.count = hpCount;
    this.hpBackMesh.visible = hpCount > 0;
    this.hpFillMesh.visible = hpCount > 0;
    if (hpCount > 0) {
      this.hpBackMesh.instanceMatrix.needsUpdate = true;
      this.hpFillMesh.instanceMatrix.needsUpdate = true;
      if (this.hpFillMesh.instanceColor) this.hpFillMesh.instanceColor.needsUpdate = true;
    }
  }

  public getDrawCallCount(): number {
    let dc = this.rigPool.getDrawCallCount();
    for (const b of this.gearBatches.values()) {
      if (b.mesh.visible && b.count > 0) dc++;
    }
    if (this.shadowMesh.visible) dc++;
    if (this.aimGroup.visible) dc++;
    if (this.hpBackMesh.visible) dc++;
    if (this.hpFillMesh.visible) dc++;
    return dc;
  }

  public dispose(): void {
    this.rigPool.dispose();
    for (const b of this.gearBatches.values()) {
      b.mesh.geometry.dispose();
    }
    this.gearBatches.clear();
    this.gearMat.dispose();
    this.shadowMesh.geometry.dispose();
    (this.shadowMesh.material as THREE.Material).dispose();
    this.aimMesh.geometry.dispose();
    this.aimMat.dispose();
    this.hpBackMesh.geometry.dispose();
    (this.hpBackMesh.material as THREE.Material).dispose();
    (this.hpFillMesh.material as THREE.Material).dispose();
    this.records.clear();
  }
}
