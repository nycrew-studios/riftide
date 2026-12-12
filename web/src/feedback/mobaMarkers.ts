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

  // Click pulse (move / attack / attack_move)
  private readonly pulseGroup = new THREE.Group();
  private readonly pulseRingMat: THREE.MeshBasicMaterial;
  private readonly pulseRing: THREE.Mesh;
  private readonly pulseArrows: THREE.Mesh[] = [];
  private pulseAge = 99;
  private readonly pulseDuration = 0.36;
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
  private readonly attackClock = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 0.95, 64, 1, Math.PI / 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }),
  );

  private groundHeightFn: (x: number, z: number) => number = () => 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'moba-ground-markers';

    // 1. Click pulse ring + 4 inward arrows
    const pulseRingGeo = new THREE.RingGeometry(0.45, 0.53, 48);
    pulseRingGeo.rotateX(-Math.PI / 2);
    this.pulseRingMat = new THREE.MeshBasicMaterial({
      color: 0x39e58c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.pulseRing = new THREE.Mesh(pulseRingGeo, this.pulseRingMat);
    this.pulseGroup.add(this.pulseRing);

    // Flat notched chevrons stay legible from both tactical camera angles.
    const arrowGeo = new THREE.BufferGeometry();
    arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.17, 0, -0.12, 0, 0, 0.15, 0.17, 0, -0.12, 0, 0, -0.04,
    ], 3));
    arrowGeo.setIndex([0, 1, 3, 1, 2, 3]);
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
    const lockGeo = new THREE.RingGeometry(0.66, 0.74, 48);
    lockGeo.rotateX(-Math.PI / 2);
    const lockMat = new THREE.MeshBasicMaterial({
      color: 0xff4343,
      transparent: true,
      opacity: 0.96,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lockRing = new THREE.Mesh(lockGeo, lockMat);

    const outerGeo = new THREE.RingGeometry(0.88, 0.94, 6);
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
    const hoverGeo = new THREE.RingGeometry(0.6, 0.67, 40);
    hoverGeo.rotateX(-Math.PI / 2);
    const hoverMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.86,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hoverRing = new THREE.Mesh(hoverGeo, hoverMat);
    this.hoverRing.visible = false;
    this.root.add(this.hoverRing);

    // 4. Attack-move range indicator (unit radius scaled dynamically to class AA range)
    const rangeGeo = new THREE.RingGeometry(0.985, 1.0, 96);
    rangeGeo.rotateX(-Math.PI / 2);
    const rangeMat = new THREE.MeshBasicMaterial({
      color: 0x8ad8ff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rangeRing = new THREE.Mesh(rangeGeo, rangeMat);

    const rangeFillGeo = new THREE.CircleGeometry(0.985, 96);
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
    this.attackClock.visible = false;
    this.root.add(this.attackClock);

    scene.add(this.root);
  }

  setGroundHeightSampler(fn: (x: number, z: number) => number): void {
    this.groundHeightFn = fn;
  }

  hideAll(): void {
    this.attackClock.visible = false;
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
    if (!params.enabled || !params.hero?.active || params.hero.ko || params.hero.hp <= 0) {
      this.hideAll();
      return;
    }

    // A shrinking arc, without another HUD bar. Gold until release, then
    // cyan while the player can reposition without losing the attack.
    const { x, z, basicRecovery = 0, basicInterval = 0, basicWindupLeft = 0 } = params.hero;
    this.attackClock.visible = basicRecovery > 0 && basicInterval > 0;
    if (this.attackClock.visible) {
      this.attackClock.position.set(x, this.groundHeightFn(x, z) + 0.08, z);
      this.attackClock.geometry.setDrawRange(0, 6 * Math.ceil(64 * basicRecovery / basicInterval));
      this.attackClock.material.color.setHex(basicWindupLeft > 0 ? 0xffcb66 : 0x72efff);
      this.attackClock.material.opacity = basicWindupLeft > 0 ? 0.94 : 0.68;
    }

    // A downed target has zero HP but remains targetable until KO.
    const locked = params.lockedTargetId == null ? null : params.actors.find(
      (a) => a.id === params.lockedTargetId && a.active && !a.ko
    );
    // Trigger fresh click pulse when seq increments
    const pulse = params.lastPulse;
    if (!pulse || (pulse.kind === 'attack' && pulse.targetId !== locked?.id)) {
      this.pulseGroup.visible = false;
    } else if (pulse.seq !== this.lastPulseSeq) {
      this.lastPulseSeq = pulse.seq;
      this.pulseAge = 0;
      const gy = this.groundHeightFn(pulse.x, pulse.z);
      this.pulseGroup.position.set(pulse.x, gy + 0.05, pulse.z);
      const color = pulse.kind === 'move' ? 0x45f7a4 : pulse.kind === 'attack_move' ? 0xffae42 : 0xff5353;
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
        if (pulse?.kind === 'attack' && locked) {
          this.pulseGroup.position.set(locked.x, this.groundHeightFn(locked.x, locked.z) + 0.07, locked.z);
        }
        const remaining = (1 - t) ** 2;
        this.pulseRing.scale.setScalar(0.42 + remaining * 0.8);
        const arrowDist = 0.39 + remaining * 0.46;
        for (let i = 0; i < this.pulseArrows.length; i++) {
          const angle = (i * Math.PI) / 2;
          this.pulseArrows[i].position.set(
            Math.sin(angle) * arrowDist,
            0.05,
            Math.cos(angle) * arrowDist
          );
        }
        this.pulseRingMat.opacity = 1 - t * t;
      }
    }

    // Active locked target ring
    if (locked) {
      const gy = this.groundHeightFn(locked.x, locked.z);
      const pad = 0.55 + getActorTargetPadding(locked);
      this.lockGroup.position.set(locked.x, gy + 0.06, locked.z);
      this.lockGroup.scale.setScalar(pad);
      this.lockOuter.rotation.y = params.timeSec * 1.2;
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
      const pad = 0.55 + getActorTargetPadding(hovered);
      this.hoverRing.position.set(hovered.x, gy + 0.055, hovered.z);
      this.hoverRing.scale.setScalar(pad);
      this.hoverRing.visible = true;
    } else {
      this.hoverRing.visible = false;
    }

    // Attack-Move range circle around hero while `A` is armed
    if (params.attackMoveArmed) {
      const range = params.hero.basicReach ?? getAutoAttackRange(params.heroClass);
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
