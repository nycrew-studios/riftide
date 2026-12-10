import * as THREE from 'three';
import { GADGET_KIND, type GadgetSnapshot } from '../sim/types';

const MAX_FLARES = 16;
const MAX_SMOKE_CLOUDS = 16;
const SMOKE_LOBES_PER_CLOUD = 5;

const FLARE_CORE_COLOR = new THREE.Color('#fff0b3');
const FLARE_RING_COLOR = new THREE.Color('#66d9ff');
const FLARE_DOME_COLOR = new THREE.Color('#8ce6ff');
const SMOKE_COLOR_PRIMARY = new THREE.Color('#5b6472');
const SMOKE_COLOR_SECONDARY = new THREE.Color('#3f4754');

/**
 * Modular instanced renderer for active Phase 1 Tactical Belt gadgets:
 * - Vision Flares (GADGET_KIND.FLARE): luminous core orb, reveal perimeter ring, and Fog-of-War pierce dome.
 * - Smoke Vials (GADGET_KIND.SMOKE): multi-lobe low-poly LOS-blocking smoke cylinders and ground shadow rings.
 *
 * Uses 0 draw calls when no gadget zones are active.
 */
export class GadgetsWorldView {
  readonly group = new THREE.Group();

  private readonly flareOrbMesh: THREE.InstancedMesh;
  private readonly flareRingMesh: THREE.InstancedMesh;
  private readonly flareDomeMesh: THREE.InstancedMesh;

  private readonly smokeLobeMesh: THREE.InstancedMesh;
  private readonly smokeRingMesh: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly scratchColor = new THREE.Color();

  constructor() {
    this.group.name = 'GadgetsWorldView';

    // Vision Flare emissive ground orb
    const orbGeo = new THREE.OctahedronGeometry(0.18, 1);
    const orbMat = new THREE.MeshBasicMaterial({
      color: FLARE_CORE_COLOR,
      transparent: true,
      opacity: 0.95,
    });
    this.flareOrbMesh = new THREE.InstancedMesh(orbGeo, orbMat, MAX_FLARES);
    this.flareOrbMesh.count = 0;
    this.flareOrbMesh.frustumCulled = false;

    // Vision Flare perimeter ring (unit outer radius 1.0, scaled by gadget.radius)
    const flareRingGeo = new THREE.RingGeometry(0.94, 1.0, 36);
    flareRingGeo.rotateX(-Math.PI / 2);
    const flareRingMat = new THREE.MeshBasicMaterial({
      color: FLARE_RING_COLOR,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flareRingMesh = new THREE.InstancedMesh(flareRingGeo, flareRingMat, MAX_FLARES);
    this.flareRingMesh.count = 0;
    this.flareRingMesh.frustumCulled = false;

    // Vision Flare translucent hemisphere dome
    const domeGeo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const domeMat = new THREE.MeshBasicMaterial({
      color: FLARE_DOME_COLOR,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flareDomeMesh = new THREE.InstancedMesh(domeGeo, domeMat, MAX_FLARES);
    this.flareDomeMesh.count = 0;
    this.flareDomeMesh.frustumCulled = false;

    // Smoke Vial low-poly billowing lobes (unit radius 1.0 scaled cleanly)
    const smokeGeo = new THREE.DodecahedronGeometry(0.58, 1);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.96,
      metalness: 0.02,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.smokeLobeMesh = new THREE.InstancedMesh(
      smokeGeo,
      smokeMat,
      MAX_SMOKE_CLOUDS * SMOKE_LOBES_PER_CLOUD
    );
    this.smokeLobeMesh.count = 0;
    this.smokeLobeMesh.frustumCulled = false;

    // Smoke Vial perimeter footprint ring (matches deterministic World::sight_clear_with_gadgets cylinder)
    const smokeRingGeo = new THREE.RingGeometry(0.95, 1.0, 32);
    smokeRingGeo.rotateX(-Math.PI / 2);
    const smokeRingMat = new THREE.MeshBasicMaterial({
      color: '#93a0b3',
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.smokeRingMesh = new THREE.InstancedMesh(smokeRingGeo, smokeRingMat, MAX_SMOKE_CLOUDS);
    this.smokeRingMesh.count = 0;
    this.smokeRingMesh.frustumCulled = false;

    this.group.add(
      this.flareOrbMesh,
      this.flareRingMesh,
      this.flareDomeMesh,
      this.smokeLobeMesh,
      this.smokeRingMesh
    );
  }

  /**
   * Synchronizes active deterministic gadget zones (Vision Flares & Smoke Vials) from WASM snapshots.
   */
  sync(gadgets: readonly GadgetSnapshot[], elapsed: number): void {
    let flareCount = 0;
    let smokeCount = 0;
    let lobeCount = 0;

    for (const g of gadgets) {
      const lifeRatio =
        g.durationTicks > 0 ? Math.max(0, Math.min(1, g.ticksLeft / g.durationTicks)) : 1;
      const fadeScale = lifeRatio < 0.15 ? Math.max(0.25, lifeRatio / 0.15) : 1.0;

      if (g.kind === GADGET_KIND.FLARE) {
        if (flareCount >= MAX_FLARES) continue;
        const r = Math.max(0.5, g.radius);
        const pulse = 1.0 + 0.03 * Math.sin(elapsed * 5.0 + g.id);

        this.dummy.position.set(g.x, 0.28 + 0.06 * Math.sin(elapsed * 3.8 + g.id), g.z);
        this.dummy.rotation.set(elapsed * 0.9, elapsed * 1.6, 0);
        this.dummy.scale.setScalar(fadeScale);
        this.dummy.updateMatrix();
        this.flareOrbMesh.setMatrixAt(flareCount, this.dummy.matrix);

        this.dummy.position.set(g.x, 0.05, g.z);
        this.dummy.rotation.set(0, elapsed * 0.35, 0);
        this.dummy.scale.set(r * pulse * fadeScale, 1, r * pulse * fadeScale);
        this.dummy.updateMatrix();
        this.flareRingMesh.setMatrixAt(flareCount, this.dummy.matrix);

        this.dummy.position.set(g.x, 0.02, g.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(r * fadeScale, Math.min(3.4, r * 0.48) * fadeScale, r * fadeScale);
        this.dummy.updateMatrix();
        this.flareDomeMesh.setMatrixAt(flareCount, this.dummy.matrix);

        flareCount++;
      } else if (g.kind === GADGET_KIND.SMOKE) {
        if (smokeCount >= MAX_SMOKE_CLOUDS) continue;
        const r = Math.max(0.5, g.radius);

        this.dummy.position.set(g.x, 0.04, g.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(r * fadeScale, 1, r * fadeScale);
        this.dummy.updateMatrix();
        this.smokeRingMesh.setMatrixAt(smokeCount, this.dummy.matrix);

        for (let l = 0; l < SMOKE_LOBES_PER_CLOUD; l++) {
          const angle = (l / SMOKE_LOBES_PER_CLOUD) * Math.PI * 2 + elapsed * 0.25 + g.id * 0.9;
          const radial = l === 0 ? 0.0 : r * 0.44;
          const yOff = l === 0 ? 1.35 : 0.95 + 0.14 * Math.sin(elapsed * 1.4 + l * 1.7);
          const lobeScaleXZ = (l === 0 ? r * 1.15 : r * 0.88) * fadeScale;
          const lobeScaleY = (l === 0 ? 2.15 : 1.75) * fadeScale;

          this.dummy.position.set(
            g.x + Math.cos(angle) * radial,
            yOff * fadeScale,
            g.z + Math.sin(angle) * radial
          );
          this.dummy.rotation.set(0.2 * l, angle, 0.15 * Math.sin(elapsed + l));
          this.dummy.scale.set(lobeScaleXZ, lobeScaleY, lobeScaleXZ);
          this.dummy.updateMatrix();
          this.smokeLobeMesh.setMatrixAt(lobeCount, this.dummy.matrix);
          this.scratchColor.copy(l % 2 === 0 ? SMOKE_COLOR_PRIMARY : SMOKE_COLOR_SECONDARY);
          this.smokeLobeMesh.setColorAt(lobeCount, this.scratchColor);
          lobeCount++;
        }

        smokeCount++;
      }
    }

    this.flareOrbMesh.count = flareCount;
    this.flareRingMesh.count = flareCount;
    this.flareDomeMesh.count = flareCount;
    if (flareCount > 0) {
      this.flareOrbMesh.instanceMatrix.needsUpdate = true;
      this.flareRingMesh.instanceMatrix.needsUpdate = true;
      this.flareDomeMesh.instanceMatrix.needsUpdate = true;
    }

    this.smokeRingMesh.count = smokeCount;
    this.smokeLobeMesh.count = lobeCount;
    if (smokeCount > 0) {
      this.smokeRingMesh.instanceMatrix.needsUpdate = true;
    }
    if (lobeCount > 0) {
      this.smokeLobeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeLobeMesh.instanceColor) {
        this.smokeLobeMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    this.flareOrbMesh.geometry.dispose();
    (this.flareOrbMesh.material as THREE.Material).dispose();
    this.flareRingMesh.geometry.dispose();
    (this.flareRingMesh.material as THREE.Material).dispose();
    this.flareDomeMesh.geometry.dispose();
    (this.flareDomeMesh.material as THREE.Material).dispose();
    this.smokeLobeMesh.geometry.dispose();
    (this.smokeLobeMesh.material as THREE.Material).dispose();
    this.smokeRingMesh.geometry.dispose();
    (this.smokeRingMesh.material as THREE.Material).dispose();
  }
}
