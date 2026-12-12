import * as THREE from 'three';

interface Band {
  bounds: THREE.Box3;
  start: number;
  count: number;
}

/**
 * SPEC-0021 AC-80. The fixed raid camera looks north. Order the opaque triangles
 * by latitude once, so the visible rows still take just one draw. Include all
 * three corners in the bounds, even when a long wall crosses several rows.
 */
function indexBands(geometry: THREE.BufferGeometry): Band[] {
  const pos = geometry.getAttribute('position');
  const rowOf = (i: number) => Math.floor((pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / (3 * 6));
  const rows = new Map<number, Band>();
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    const row = rowOf(i);
    let band = rows.get(row);
    if (!band) {
      band = { bounds: new THREE.Box3(), start: 0, count: 0 };
      rows.set(row, band);
    }
    for (let j = i; j < i + 3; j++) band.bounds.expandByPoint(p.fromBufferAttribute(pos, j));
    band.count += 3;
  }
  const bands = [...rows.keys()].sort((a, b) => a - b).map(k => rows.get(k)!);
  let offset = 0;
  for (const band of bands) {
    band.bounds.expandByScalar(0.15); // The wind shader moves leaves up to 0.10 m.
    band.start = offset;
    offset += band.count;
    band.count = 0;
  }
  const index = pos.count > 65535 ? new Uint32Array(pos.count) : new Uint16Array(pos.count);
  for (let i = 0; i < pos.count; i += 3) {
    const band = rows.get(rowOf(i))!;
    const j = band.start + band.count;
    index[j] = i;
    index[j + 1] = i + 1;
    index[j + 2] = i + 2;
    band.count += 3;
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return bands;
}

/** Only for the dedicated, non-indexed static stone and foliage builders. */
export function limitParishDraw(mesh: THREE.Mesh): void {
  const geometry = mesh.geometry;
  const bands = indexBands(geometry);
  const projection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const select = (camera: THREE.Camera) => {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem);
    let start = -1, end = 0;
    for (const band of bands) {
      if (!frustum.intersectsBox(band.bounds)) continue;
      if (start < 0) start = band.start;
      end = band.start + band.count;
    }
    if (start < 0) geometry.setDrawRange(0, 0);
    else geometry.setDrawRange(start, end - start);
  };
  // The sun can see casters outside the main camera. Never reuse a range between passes.
  const restore = () => geometry.setDrawRange(0, Infinity);
  mesh.onBeforeRender = (_renderer, _scene, camera) => select(camera);
  mesh.onBeforeShadow = (_renderer, _scene, _camera, sun) => select(sun);
  mesh.onAfterRender = restore;
  mesh.onAfterShadow = restore;
}
