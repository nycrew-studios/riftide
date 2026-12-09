import * as THREE from 'three';
import type { BodyContainerInfo, FloorPileInfo } from '../sim/types';

const MAX_PILES = 64;
const MAX_BODY_MARKERS = 48;

/**
 * Lightweight InstancedMesh renderer for floor loot piles (RAID_PLACE.PILE)
 * and lootable fallen body beacons (monster + raider bodies) so draw calls stay minimal.
 */
export class LootWorldMarkers {
  readonly group = new THREE.Group();
  private readonly pileMesh: THREE.InstancedMesh;
  private readonly pileRingMesh: THREE.InstancedMesh;
  private readonly bodyBeaconMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'LootWorldMarkers';

    // Low-poly leather loot satchel for floor piles
    const pileGeo = new THREE.DodecahedronGeometry(0.24, 0);
    pileGeo.scale(1.15, 0.72, 0.95);
    const pileMat = new THREE.MeshStandardMaterial({
      color: '#c98a3b',
      emissive: '#7a4b14',
      emissiveIntensity: 0.45,
      roughness: 0.65,
      metalness: 0.2,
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

    // Subtle glowing ring beacon around lootable fallen bodies (monster + raider)
    const bodyGeo = new THREE.RingGeometry(0.45, 0.58, 20);
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMat = new THREE.MeshBasicMaterial({
      color: '#ff9a3d',
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bodyBeaconMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_BODY_MARKERS);
    this.bodyBeaconMesh.count = 0;
    this.bodyBeaconMesh.frustumCulled = false;

    this.group.add(this.pileMesh, this.pileRingMesh, this.bodyBeaconMesh);
  }

  sync(piles: FloorPileInfo[], bodies: BodyContainerInfo[], elapsed: number): void {
    const pulse = 1.0 + 0.08 * Math.sin(elapsed * 4.5);

    let pCount = 0;
    for (const p of piles) {
      if (pCount >= MAX_PILES || p.slots.length === 0) continue;
      this.dummy.position.set(p.x, 0.18, p.z);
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
      if (bCount >= MAX_BODY_MARKERS || b.slots.length === 0) continue;
      this.dummy.position.set(b.x, 0.05, b.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(pulse, 1, pulse);
      this.dummy.updateMatrix();
      this.bodyBeaconMesh.setMatrixAt(bCount, this.dummy.matrix);
      bCount++;
    }
    this.bodyBeaconMesh.count = bCount;
    if (bCount > 0) {
      this.bodyBeaconMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
