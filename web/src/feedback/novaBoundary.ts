import * as THREE from 'three';
import type { ActorSnapshot, NovaCircle, SimBridge } from '../sim/types';
import { feelTrace, traceEmit } from '../trace/feelTrace';

// SPEC-0022 AC-11. The simulation owns the cast, the hazard and its effective radius.
// The rim sits inside the circle. The dark edge stays readable on pale paving.
function makeBoundary(geometry: THREE.PlaneGeometry) {
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { tint: { value: new THREE.Color() }, fuse: { value: 0 } },
    vertexShader: `
      varying vec2 vLocal;
      void main() {
        vLocal = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vLocal;
      uniform vec3 tint;
      uniform float fuse;
      void main() {
        float r = length(vLocal);
        float d = (1.0 - r) / max(fwidth(r), 0.00001);
        if (d < 0.0) discard;
        float edge = smoothstep(0.0, 0.8, d);
        float band = 1.0 - smoothstep(4.0, 5.0, d);
        vec3 color = mix(vec3(0.009, 0.003, 0.016), tint, smoothstep(1.4, 2.2, d));
        float glow = (0.16 + 0.22 * fuse) * pow(r, 5.0) + 0.05 + 0.09 * fuse;
        gl_FragColor = vec4(color, edge * mix(glow, 0.98, band));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 16; // Keep hostile melee warnings above the spell.
  mesh.name = 'nova-boundary';
  return mesh;
}

export class NovaBoundaries {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.PlaneGeometry(2, 2);
  private readonly pool: ReturnType<typeof makeBoundary>[] = [];
  private readonly shown = new Map<number, NovaCircle>();
  private readonly current = new Set<number>();

  constructor(private readonly ground: (x: number, z: number) => number) {}

  sync(circles: readonly NovaCircle[], viewer: ActorSnapshot, actors: readonly ActorSnapshot[],
    inSight: ReadonlySet<number>, sim: Pick<SimBridge, 'signalSight'>): void {
    this.current.clear();
    let count = 0;
    for (const c of circles) {
      if (!inSight.has(c.owner) || !(c.radius > 0)) continue;
      if (c.owner !== viewer.id && !sim.signalSight?.(viewer.id, c.owner)) continue;
      const caster = actors.find(a => a.id === c.owner);
      if (!caster?.active) continue;
      if (count === this.pool.length) {
        const mesh = makeBoundary(this.geometry);
        this.pool.push(mesh);
        this.group.add(mesh);
      }
      const mesh = this.pool[count++];
      mesh.visible = true;
      mesh.position.set(c.x, this.ground(c.x, c.z) + 0.055, c.z);
      mesh.scale.setScalar(c.radius);
      mesh.material.uniforms.tint.value.set(caster.team === viewer.team ? '#64f5e1' : '#ff702f');
      mesh.material.uniforms.fuse.value = c.phase === 'fuse' ? 1 : 0;
      this.current.add(c.owner);
      if (feelTrace.on && this.shown.get(c.owner)?.phase !== c.phase) {
        traceEmit('vfx', 'nova_boundary', undefined, { ...c });
      }
      this.shown.set(c.owner, c);
    }
    for (let i = count; i < this.pool.length; i++) this.pool[i].visible = false;
    for (const [owner, c] of this.shown) {
      if (this.current.has(owner)) continue;
      if (feelTrace.on) traceEmit('vfx', 'nova_boundary', undefined, { ...c, phase: 'end' });
      this.shown.delete(owner);
    }
  }

  clear(): void {
    for (const mesh of this.pool) mesh.visible = false;
    this.shown.clear();
    this.current.clear();
  }
}
