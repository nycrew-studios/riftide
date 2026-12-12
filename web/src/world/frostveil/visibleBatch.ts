import * as THREE from 'three';
import { GeoBuilder } from '../hollow/hollowGeo';

/** Keep one draw per material but omit whole clusters outside the camera.
 * Attributes stay static; only the index prefix changes at a visibility edge. */
export class VisibleBatch extends GeoBuilder {
  private readonly parts: { start: number; end: number; bounds: THREE.Sphere; visible: boolean }[] = [];

  finishCluster(x: number, z: number, radius: number) {
    const start = this.parts.at(-1)?.end ?? 0;
    const end = this.triangleCount * 3;
    if (end === start) return;
    const bounds = new THREE.Sphere(new THREE.Vector3(x, 0, z), radius);
    this.parts.push({ start, end, bounds, visible: true });
  }

  /** Geometry after the last cluster (the sanctuary) stays resident. */
  makeCuller(g: THREE.BufferGeometry) {
    const parts = this.parts;
    const total = this.triangleCount * 3;
    const fixedStart = parts.at(-1)?.end ?? 0;
    const indices = Uint32Array.from({ length: total }, (_, i) => i);
    const index = new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage);
    g.setIndex(index);
    return (view: THREE.Frustum) => {
      let count = 0, dirty = false;
      for (const part of parts) {
        const visible = view.intersectsSphere(part.bounds);
        if (part.visible !== visible) {
          dirty = true;
          part.visible = visible;
        }
        if (!visible) continue;
        if (dirty) {
          for (let i = part.start; i < part.end; i++) indices[count++] = i;
        } else count += part.end - part.start;
      }
      if (!dirty) return;
      for (let i = fixedStart; i < total; i++) indices[count++] = i;
      g.setDrawRange(0, count);
      index.needsUpdate = true;
    };
  }
}
