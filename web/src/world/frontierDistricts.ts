import * as THREE from 'three';

/**
 * Split one opaque batch into static districts. Keep each triangle intact across
 * tile boundaries. Three uses the true bounds for both the player and sun cameras.
 */
export function districts(source: THREE.BufferGeometry, material: THREE.Material) {
  const pos = source.getAttribute('position');
  const groups = new Map<number, number[]>();
  const tile = (center: number) => Math.round(center / 78);
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const key = tile(x) + 256 * tile(z);
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(i, i + 1, i + 2);
  }
  const meshes: THREE.Mesh[] = [];
  for (const indices of groups.values()) {
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const data = source.getAttribute(name);
      const target = new THREE.BufferAttribute(new Float32Array(indices.length * 3), 3);
      for (let j = 0; j < indices.length; j++) {
        const i = indices[j];
        target.setXYZ(j, data.getX(i), data.getY(i), data.getZ(i));
      }
      geometry.setAttribute(name, target);
    }
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  source.dispose();
  return meshes;
}
