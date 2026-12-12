import * as THREE from 'three';
import { lootPaint } from './lootPaint';
import { lootSatchel } from './lootArt';
import type { BodyContainerInfo, FloorPileInfo } from '../sim/types';

const MAX_PILES = 64;
const MAX_BODY_MARKERS = 48;
const MAX_LOOT_HALOS = 24;

export type ActiveLooterKind = 'self' | 'ally' | 'rival';

export interface ActiveChestHalo {
  x: number;
  z: number;
  who: ActiveLooterKind;
}

const COLOR_BODY_IDLE = new THREE.Color('#ff9a3d');
const COLOR_LOOT_ALLY = new THREE.Color('#36f2cf');
const COLOR_LOOT_SELF = new THREE.Color('#ffd166');
const COLOR_LOOT_RIVAL = new THREE.Color('#ff5a5f');

function colorForLooter(who: ActiveLooterKind): THREE.Color {
  if (who === 'ally') return COLOR_LOOT_ALLY;
  if (who === 'rival') return COLOR_LOOT_RIVAL;
  return COLOR_LOOT_SELF;
}

/**
 * Lightweight InstancedMesh renderer for floor loot piles (RAID_PLACE.PILE),
 * lootable fallen body beacons (color-coded when actively looted by a teammate/self/rival),
 * and active chest-looting floor halos (0 draw calls when idle).
 */
export class LootWorldMarkers {
  readonly group = new THREE.Group();
  private readonly pileMesh: THREE.InstancedMesh;
  private readonly pileRingMesh: THREE.InstancedMesh;
  private readonly bodyBeaconMesh: THREE.InstancedMesh;
  private readonly chestHaloMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'LootWorldMarkers';

    // Low-poly leather loot satchel for floor piles
    const pileGeo = lootSatchel();
    const pileMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: lootPaint(),
      flatShading: true,
      emissive: '#632b0b',
      emissiveIntensity: 0.22,
      roughness: 0.84,
      metalness: 0.06,
    });
    this.pileMesh = new THREE.InstancedMesh(pileGeo, pileMat, MAX_PILES);
    this.pileMesh.count = 0;
    this.pileMesh.frustumCulled = false;

    const ringGeo = new THREE.RingGeometry(0.28, 0.39, 16);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pileRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, MAX_PILES);
    this.pileRingMesh.count = 0;
    this.pileRingMesh.frustumCulled = false;

    // Glowing ring beacon around lootable fallen bodies — per-instance colored when actively looted
    const bodyGeo = new THREE.RingGeometry(0.45, 0.62, 24);
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bodyBeaconMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_BODY_MARKERS);
    this.bodyBeaconMesh.count = 0;
    this.bodyBeaconMesh.frustumCulled = false;

    // Active chest looting ring halo (0 draw calls when nobody is looting a chest)
    const haloGeo = new THREE.RingGeometry(0.68, 0.9, 28);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.chestHaloMesh = new THREE.InstancedMesh(haloGeo, haloMat, MAX_LOOT_HALOS);
    this.chestHaloMesh.count = 0;
    this.chestHaloMesh.frustumCulled = false;

    this.group.add(this.pileMesh, this.pileRingMesh, this.bodyBeaconMesh, this.chestHaloMesh);
  }

  sync(
    piles: FloorPileInfo[],
    bodies: BodyContainerInfo[],
    elapsed: number,
    bodyLootStates?: ReadonlyMap<number, ActiveLooterKind>,
    activeChestHalos?: readonly ActiveChestHalo[],
    visible?: (x: number, z: number, radius: number, height: number) => boolean
  ): void {
    const pulse = 1.0 + 0.08 * Math.sin(elapsed * 4.5);
    const activePulse = 1.18 + 0.14 * Math.sin(elapsed * 7.2);

    let pCount = 0;
    for (const p of piles) {
      if (pCount >= MAX_PILES || p.slots.length === 0) continue;
      if (visible && !visible(p.x, p.z, 0, 0.2)) continue;
      this.dummy.position.set(p.x, 0, p.z);
      this.dummy.rotation.set(0, p.index * 1.1, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.pileMesh.setMatrixAt(pCount, this.dummy.matrix);

      this.dummy.position.set(p.x, 0.04, p.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(pulse, 1, pulse);
      this.dummy.updateMatrix();
      this.pileRingMesh.setMatrixAt(pCount, this.dummy.matrix);
      pCount++;
    }
    this.pileMesh.count = pCount;
    this.pileRingMesh.count = pCount;
    if (pCount > 0) {
      this.pileMesh.instanceMatrix.needsUpdate = true;
      this.pileRingMesh.instanceMatrix.needsUpdate = true;
    }

    let bCount = 0;
    for (const b of bodies) {
      if (bCount >= MAX_BODY_MARKERS) continue;
      if (visible && !visible(b.x, b.z, 0, 0.15)) continue;
      const looter = bodyLootStates?.get(b.index);
      if (b.slots.length === 0 && !looter) continue;
      const s = looter ? activePulse : pulse;
      this.dummy.position.set(b.x, 0.06, b.z);
      this.dummy.rotation.set(0, elapsed * (looter ? 1.8 : 0), 0);
      this.dummy.scale.set(s, 1, s);
      this.dummy.updateMatrix();
      this.bodyBeaconMesh.setMatrixAt(bCount, this.dummy.matrix);
      this.bodyBeaconMesh.setColorAt(bCount, looter ? colorForLooter(looter) : COLOR_BODY_IDLE);
      bCount++;
    }
    this.bodyBeaconMesh.count = bCount;
    if (bCount > 0) {
      this.bodyBeaconMesh.instanceMatrix.needsUpdate = true;
      if (this.bodyBeaconMesh.instanceColor) {
        this.bodyBeaconMesh.instanceColor.needsUpdate = true;
      }
    }

    let hCount = 0;
    if (activeChestHalos && activeChestHalos.length > 0) {
      for (const h of activeChestHalos) {
        if (hCount >= MAX_LOOT_HALOS) break;
        if (visible && !visible(h.x, h.z, 0, 0.44)) continue;
        this.dummy.position.set(h.x, 0.06, h.z);
        this.dummy.rotation.set(0, elapsed * 1.4, 0);
        this.dummy.scale.set(activePulse, 1, activePulse);
        this.dummy.updateMatrix();
        this.chestHaloMesh.setMatrixAt(hCount, this.dummy.matrix);
        this.chestHaloMesh.setColorAt(hCount, colorForLooter(h.who));
        hCount++;
      }
    }
    this.chestHaloMesh.count = hCount;
    if (hCount > 0) {
      this.chestHaloMesh.instanceMatrix.needsUpdate = true;
      if (this.chestHaloMesh.instanceColor) {
        this.chestHaloMesh.instanceColor.needsUpdate = true;
      }
    }
  }
}
