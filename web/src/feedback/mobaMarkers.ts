import * as THREE from 'three';
import type { ActorSnapshot, PlayerClassId } from '../sim/types';
import {
  getActorTargetPadding,
  getAutoAttackRange,
  type MobaClickPulse,
} from '../sim/mobaControls';

/**
 * Lightweight Three.js ground indicators for League of Legends point-and-click controls:
 * - Animated emerald move-click pulse + inward chevron arrows on ground RMB
 * - Animated crimson attack-click pulse on enemy RMB / A-click
 * - Rotating crimson target-lock ring beneath currently targeted enemy
 * - Subtle hover highlight ring beneath enemy under cursor
 * - Translucent auto-attack range circle around hero while `A` (Attack-Move) is armed
 */
export class MobaGroundMarkers {
  private readonly root = new THREE.Group();

  // Click pulse (move / attack / attack_move / interact)
  private readonly pulseGroup = new THREE.Group();
  private readonly pulseRingMat: THREE.MeshBasicMaterial;
  private readonly pulseRing: THREE.Mesh;
  private readonly pulseArrows: THREE.Mesh[] = [];
  private pulseAge = 99;
  private pulseDuration = 0.42;
  private lastPulseSeq = -1;

  // Active locked target reticle
  private readonly lockGroup = new THREE.Group();
  private readonly lockRing: THREE.Mesh;
  private readonly lockOuter: THREE.Mesh;

  // Hovered hostile highlight
  private readonly hoverRing: THREE.Mesh;

  // Attack-move range indicator around hero
  private readonly rangeRing: THREE.Mesh;
  private readonly rangeFill: THREE.Mesh;
  private rangeRadiusCurrent = 1;

  private groundHeightFn: (x: number, z: number) => number = () => 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'moba-ground-markers';

    // 1. Click pulse ring + 4 inward arrows
    const pulseRingGeo = new THREE.RingGeometry(0.46, 0.58, 32);
    pulseRingGeo.rotateX(-Math.PI / 2);
    this.pulseRingMat = new THREE.MeshBasicMaterial({
      color: 0x39e58c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pulseRing = new THREE.Mesh(pulseRingGeo, this.pulseRingMat);
    this.pulseGroup.add(this.pulseRing);

    const arrowGeo = new THREE.ConeGeometry(0.11, 0.28, 3);
    arrowGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(arrowGeo, this.pulseRingMat);
      const angle = (i * Math.PI) / 2;
      m.position.set(Math.sin(angle) * 0.72, 0.06, Math.cos(angle) * 0.72);
      m.rotation.y = angle + Math.PI;
      this.pulseArrows.push(m);
      this.pulseGroup.add(m);
    }
    this.pulseGroup.visible = false;
    this.root.add(this.pulseGroup);

    // 2. Locked target reticle (rotating crimson double ring)
    const lockGeo = new THREE.RingGeometry(0.68, 0.8, 32);
    lockGeo.rotateX(-Math.PI / 2);
    const lockMat = new THREE.MeshBasicMaterial({
      color: 0xff4343,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lockRing = new THREE.Mesh(lockGeo, lockMat);

    const outerGeo = new THREE.RingGeometry(0.88, 0.96, 6);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff8060,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lockOuter = new THREE.Mesh(outerGeo, outerMat);
    this.lockGroup.add(this.lockRing, this.lockOuter);
    this.lockGroup.visible = false;
    this.root.add(this.lockGroup);

    // 3. Hovered enemy ring
    const hoverGeo = new THREE.RingGeometry(0.62, 0.72, 28);
    hoverGeo.rotateX(-Math.PI / 2);
    const hoverMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hoverRing = new THREE.Mesh(hoverGeo, hoverMat);
    this.hoverRing.visible = false;
    this.root.add(this.hoverRing);

    // 4. Attack-move range indicator (unit radius scaled dynamically to class AA range)
    const rangeGeo = new THREE.RingGeometry(0.965, 1.0, 64);
    rangeGeo.rotateX(-Math.PI / 2);
    const rangeMat = new THREE.MeshBasicMaterial({
      color: 0x8ad8ff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rangeRing = new THREE.Mesh(rangeGeo, rangeMat);

    const rangeFillGeo = new THREE.CircleGeometry(0.965, 48);
    rangeFillGeo.rotateX(-Math.PI / 2);
    const rangeFillMat = new THREE.MeshBasicMaterial({
      color: 0x5ab8ff,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rangeFill = new THREE.Mesh(rangeFillGeo, rangeFillMat);
    this.rangeRing.add(this.rangeFill);
    this.rangeRing.visible = false;
    this.root.add(this.rangeRing);

    scene.add(this.root);
  }

  setGroundHeightSampler(fn: (x: number, z: number) => number): void {
    this.groundHeightFn = fn;
  }

  hideAll(): void {
    this.pulseGroup.visible = false;
    this.lockGroup.visible = false;
    this.hoverRing.visible = false;
    this.rangeRing.visible = false;
  }

  update(params: {
    enabled: boolean;
    dtSec: number;
    timeSec: number;
    hero: ActorSnapshot | null;
    heroClass: PlayerClassId;
    actors: readonly ActorSnapshot[];
    lastPulse: MobaClickPulse | null;
    lockedTargetId: number | null;
    hoveredHostileId: number | null;
    attackMoveArmed: boolean;
  }): void {
    if (!params.enabled) {
      this.hideAll();
      return;
    }

    // Trigger fresh click pulse when seq increments
    if (params.lastPulse && params.lastPulse.seq !== this.lastPulseSeq) {
      this.lastPulseSeq = params.lastPulse.seq;
      this.pulseAge = 0;
      const gy = this.groundHeightFn(params.lastPulse.x, params.lastPulse.z);
      this.pulseGroup.position.set(params.lastPulse.x, gy + 0.05, params.lastPulse.z);
      const color = params.lastPulse.kind === 'move' ? 0x39e58c : 0xff4747;
      this.pulseRingMat.color.setHex(color);
      this.pulseGroup.visible = true;
    }

    // Animate click pulse (inward converging arrows + crisp fade)
    if (this.pulseGroup.visible) {
      this.pulseAge += params.dtSec;
      const t = this.pulseAge / this.pulseDuration;
      if (t >= 1) {
        this.pulseGroup.visible = false;
      } else {
        const s = 1.25 - t * 0.82;
        this.pulseRing.scale.setScalar(Math.max(0.2, s));
        const arrowDist = 0.78 * (1 - t * 0.68);
        for (let i = 0; i < this.pulseArrows.length; i++) {
          const angle = (i * Math.PI) / 2;
          this.pulseArrows[i].position.set(
            Math.sin(angle) * arrowDist,
            0.05,
            Math.cos(angle) * arrowDist
          );
        }
        this.pulseRingMat.opacity = Math.max(0, (1 - t) * 0.92);
      }
    }

    // Active locked target ring
    const locked =
      params.lockedTargetId != null
        ? params.actors.find((a) => a.id === params.lockedTargetId && a.active && !a.ko)
        : null;
    if (locked) {
      const gy = this.groundHeightFn(locked.x, locked.z);
      const pad = 1.0 + getActorTargetPadding(locked) * 0.75;
      this.lockGroup.position.set(locked.x, gy + 0.06, locked.z);
      this.lockGroup.scale.setScalar(pad);
      this.lockOuter.rotation.y = params.timeSec * 2.4;
      this.lockGroup.visible = true;
    } else {
      this.lockGroup.visible = false;
    }

    // Hover ring (only if different from active locked target)
    const hovered =
      params.hoveredHostileId != null && params.hoveredHostileId !== params.lockedTargetId
        ? params.actors.find((a) => a.id === params.hoveredHostileId && a.active && !a.ko)
        : null;
    if (hovered) {
      const gy = this.groundHeightFn(hovered.x, hovered.z);
      const pad = 1.0 + getActorTargetPadding(hovered) * 0.75;
      this.hoverRing.position.set(hovered.x, gy + 0.055, hovered.z);
      this.hoverRing.scale.setScalar(pad);
      this.hoverRing.visible = true;
    } else {
      this.hoverRing.visible = false;
    }

    // Attack-Move range circle around hero while `A` is armed
    if (params.attackMoveArmed && params.hero && params.hero.active && !params.hero.ko) {
      const range = getAutoAttackRange(params.heroClass);
      const gy = this.groundHeightFn(params.hero.x, params.hero.z);
      this.rangeRing.position.set(params.hero.x, gy + 0.045, params.hero.z);
      if (Math.abs(range - this.rangeRadiusCurrent) > 0.01) {
        this.rangeRadiusCurrent = range;
        this.rangeRing.scale.setScalar(range);
      }
      this.rangeRing.visible = true;
    } else {
      this.rangeRing.visible = false;
    }
  }

  dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    this.root.parent?.remove(this.root);
  }
}
