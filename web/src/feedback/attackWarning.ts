import * as THREE from 'three';
import type { ActorSnapshot, DebugShape } from '../sim/types';

// SPEC-0026 AC-6. A single draw call for all visible windups. Each sector uses
// the centre, radii and angles supplied by combat_core, including gear scaling.
const MAX_SECTORS = 128; // One per kMaxActors in combat/types.h.
const SEGMENTS = 48;
const BAND_PX = 2;

export class AttackWarnings {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position = new THREE.BufferAttribute(new Float32Array(MAX_SECTORS * SEGMENTS * 6 * 3), 3)
    .setUsage(THREE.DynamicDrawUsage);
  private readonly edge = new THREE.BufferAttribute(new Float32Array(MAX_SECTORS * SEGMENTS * 6 * 4), 4)
    .setUsage(THREE.DynamicDrawUsage);
  private count = 0;
  readonly mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
    uniforms: { band: { value: BAND_PX } },
    vertexShader: `
      attribute vec4 warningEdge;
      varying vec4 vEdge;
      void main() {
        vEdge = warningEdge;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec4 vEdge;
      uniform float band;
      void main() {
        // Distances to the radial and side edges in screen pixels. A full
        // circle has no side seam. A solid sector has no inner boundary.
        vec2 pixel = max(fwidth(vEdge.xy), vec2(0.00001));
        float radial = vEdge.z > 0.5 ? min(vEdge.x, 1.0 - vEdge.x) : 1.0 - vEdge.x;
        float d = min(radial / pixel.x, vEdge.y / pixel.y);
        float fill = 1.0 - smoothstep(vEdge.w - pixel.x, vEdge.w + pixel.x, vEdge.x);
        vec4 area = mix(vec4(0.56, 0.018, 0.01, 0.30), vec4(1.0, 0.095, 0.018, 0.61), fill);
        vec4 ink = vec4(0.035, 0.003, 0.012, 0.97);
        vec4 fire = vec4(1.0, 0.67, 0.22, 0.97);
        vec4 rim = mix(ink, fire, smoothstep(band - 0.5, band + 0.5, d));
        gl_FragColor = mix(rim, area, smoothstep(2.0 * band - 0.5, 2.0 * band + 0.5, d));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));

  constructor() {
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('warningEdge', this.edge);
    this.mesh.name = 'hostile-windups';
    this.mesh.frustumCulled = false;
    // Keep the warning above transparent spells, including Nova. Solid cover still wins depth tests.
    this.mesh.renderOrder = 18;
    this.clear();
  }

  clear(): void {
    this.count = 0;
    this.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  add(actor: ActorSnapshot, shape: DebugShape): void {
    const span = shape.angleTo - shape.angleFrom;
    if (!(span > 0) || !(shape.radius > shape.inner)) return;
    const segments = Math.max(2, Math.min(SEGMENTS, Math.ceil(SEGMENTS * span / 360)));
    if (this.count + 6 * segments > this.position.count) return;
    const fill = THREE.MathUtils.clamp(actor.moveFrame / actor.moveActiveStart, 0, 1);
    const vertex = (step: number, outer: number) => {
      const degrees = span * step / segments;
      const theta = THREE.MathUtils.degToRad(shape.angleFrom + degrees);
      const r = outer ? shape.radius : shape.inner;
      const forward = r * Math.cos(theta);
      const right = r * Math.sin(theta);
      this.position.setXYZ(this.count, shape.ax + actor.faceX * forward - actor.faceZ * right,
        actor.y + 0.09, shape.az + actor.faceZ * forward + actor.faceX * right);
      const side = span >= 360 ? 1 : r * THREE.MathUtils.degToRad(Math.min(degrees, span - degrees));
      this.edge.setXYZW(this.count++, outer, side, shape.inner > 0 ? 1 : 0, fill);
    };
    for (let i = 0; i < segments; i++) {
      vertex(i, 0);
      vertex(i, 1);
      vertex(i + 1, 1);
      vertex(i, 0);
      vertex(i + 1, 1);
      vertex(i + 1, 0);
    }
  }

  flush(): void {
    if (!this.count) return;
    this.geometry.setDrawRange(0, this.count);
    for (const attribute of [this.position, this.edge]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.material.dispose();
    this.geometry.dispose();
  }
}
