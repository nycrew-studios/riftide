import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ActorViewManager } from '../src/actors/actorView';
import { RevenantWardrobe } from '../src/actors/revenants';

// Use the shipped joint order, even on a Node worker without an image decoder.
function stalker() {
  const glb = readFileSync(new URL('../public/models/actors/skeleton_minion_heroic.glb', import.meta.url));
  const doc = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  const bones = doc.skins[0].joints.map((id: number) => {
    const bone = new THREE.Bone();
    bone.name = THREE.PropertyBinding.sanitizeNodeName(doc.nodes[id].name);
    return bone;
  });
  const material = new THREE.MeshStandardMaterial();
  material.userData = doc.materials[0].extras;
  const geometry = new THREE.BoxGeometry();
  geometry.clearGroups();
  const n = geometry.getAttribute('position').count;
  geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(4 * n), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(4 * n), 4));
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.bind(new THREE.Skeleton(bones));
  return { mesh, material, geometry, n };
}

describe('SPEC-0021 AC-66 Ash Stalker variants', () => {
  it('leaves the original shared geometry alone and reuses one body per variant', () => {
    const wardrobe = new RevenantWardrobe();
    const { mesh, material, geometry, n } = stalker();
    wardrobe.fit('grunt', mesh, material);
    expect(mesh.geometry).toBe(geometry);
    const bodies = new Set<THREE.BufferGeometry>();
    const dispose = vi.fn();
    for (const kind of ['grunt_elite', 'wretch']) {
      mesh.geometry = geometry;
      wardrobe.fit(kind, mesh, material);
      const body = mesh.geometry;
      expect(body).not.toBe(geometry);
      bodies.add(body);
      body.addEventListener('dispose', dispose);
      const second = stalker();
      wardrobe.fit(kind, second.mesh, second.material);
      expect(second.mesh.geometry).toBe(body);
      expect(body.groups).toHaveLength(0);
      expect(body.getIndex()!.count - geometry.getIndex()!.count).toBeLessThanOrEqual(550 * 3);
      const count = body.getAttribute('position').count;
      for (const [name, attr] of Object.entries(geometry.attributes)) {
        const extended = body.getAttribute(name);
        expect(extended.count).toBe(count);
        expect(extended.array.slice(0, attr.array.length)).toEqual(attr.array);
      }
      const joint = body.getAttribute('skinIndex');
      const paint = body.getAttribute('mantle');
      const skin = body.getAttribute('skinWeight');
      const normal = body.getAttribute('normal');
      expect(paint.getW(0)).toBeLessThanOrEqual(0);
      const invalid: number[] = [];
      for (let i = n; i < count; i++) {
        const name = mesh.skeleton.bones[joint.getX(i)]?.name;
        if (paint.getW(i) !== 1 || skin.getX(i) !== 1 || !['head', 'chest', 'cloak', 'cloak_lower'].includes(name) ||
            !(new THREE.Vector3().fromBufferAttribute(normal, i).length() > .99)) invalid.push(i);
      }
      expect(invalid).toEqual([]);
    }
    expect(bodies.size).toBe(2);
    expect(geometry.hasAttribute('mantle')).toBe(false);
    wardrobe.dispose();
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('skips incompatible skeletons and fallback materials', () => {
    const wardrobe = new RevenantWardrobe();
    const { mesh, material, geometry } = stalker();
    wardrobe.fit('wretch', mesh, new THREE.MeshStandardMaterial());
    expect(mesh.geometry).toBe(geometry);
    mesh.skeleton.bones.length = 0;
    wardrobe.fit('grunt_elite', mesh, material);
    expect(mesh.geometry).toBe(geometry);
  });
});

it('SPEC-0021 AC-70 sorts live health above both fading layers in the same pass', () => {
  const view = new ActorViewManager();
  try {
    const layers = view.group.children.filter((m): m is THREE.InstancedMesh =>
      m instanceof THREE.InstancedMesh && m.geometry instanceof THREE.PlaneGeometry && m.geometry.parameters.height === .12
    ).sort((a, b) => a.renderOrder - b.renderOrder);
    expect(layers.map(m => m.renderOrder)).toEqual([10, 11, 12]);
    expect(layers.map(m => (m.material as THREE.Material).opacity)).toEqual([.85, .96, 1]);
    for (const m of layers) expect(m.material).toMatchObject({
      transparent: true, depthTest: false, depthWrite: false, forceSinglePass: true,
    });
  } finally {
    view.dispose();
  }
});
