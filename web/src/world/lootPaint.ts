import * as THREE from 'three';
import { GeoBuilder } from './hollow/hollowGeo';
import type { RGB } from './hollow/hollowPalette';

let atlas: THREE.Texture | undefined;

/** One shared, linear mask for the lifetime of the game. The viewer embeds the same file. */
export function lootPaint(url = './textures/torch_ink_loot.png', onLoad?: () => void): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  if (!atlas) {
    atlas = new THREE.TextureLoader().load(url, onLoad);
    atlas.flipY = false;
    atlas.anisotropy = 4;
  }
  return atlas;
}

/** Apply a single ink border to each face, even when GeoBuilder flips the winding. */
export class LootBuilder extends GeoBuilder {
  private readonly faces: { start: number; corners: number[][]; tile: number }[] = [];

  constructor(private readonly hide = false) { super(); }

  override quad(a: number[], b: number[], c: number[], d: number[], color: RGB,
    ox: number, oy: number, oz: number): void {
    const n = this.triangleCount;
    super.quad(a,b,c,d,color,ox,oy,oz);
    if (this.triangleCount !== n + 2) return;
    const ab = Math.hypot(...a.map((x, i) => x - b[i]));
    const ad = Math.hypot(...a.map((x, i) => x - d[i]));
    if (Math.min(ab, ad) < 0.045) return;
    const idx = this.faces.length * 7;
    const tile = this.hide ? 10 + idx % 5 : color[0] < 0.42 || color[0] > 2 ? 6 + idx % 4 : idx % 6;
    this.faces.push({ start: n * 3, corners: ab > ad ? [a, d, c, b] : [a, b, c, d], tile });
  }

  override build(): THREE.BufferGeometry {
    const g = super.build();
    const p = g.getAttribute('position');
    const uv = new THREE.BufferAttribute(new Float32Array(p.count * 2).fill(0.875), 2);
    for (const { start, corners, tile } of this.faces) {
      for (let v = start; v < start + 6; ++v) {
        const i = corners.findIndex(([x,y,z]) => Math.fround(x) === p.getX(v)
          && Math.fround(y) === p.getY(v) && Math.fround(z) === p.getZ(v));
        const u = i === 0 || i === 1 ? 4 : 124;
        const t = i === 0 || i === 3 ? 4 : 124;
        uv.setXY(v, (tile % 4 * 128 + u) / 512, (Math.floor(tile / 4) * 128 + t) / 512);
      }
    }
    g.setAttribute('uv', uv);
    // Compensate for the neutral mask's 211/255 value.
    const colors = g.getAttribute('color');
    for (let i = 0; i < colors.array.length; i++) colors.array[i] *= 255 / 211;
    return g;
  }
}
