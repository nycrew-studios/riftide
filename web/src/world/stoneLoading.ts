import * as THREE from 'three';
import mips from './stoneMips.json';

// SPEC-0021 AC-81. The full paintings arrive asynchronously. WebGL samples
// uninitialised maps as black, even when the rest of a room is ready.
const previews = new Map<string, HTMLCanvasElement>();

function preview(file: string, color: boolean): HTMLCanvasElement {
  const mip = mips[file as keyof typeof mips];
  const key = mip ? file : color ? 'stone' : file.endsWith('_normal.png') ? 'normal' :
    file.endsWith('_orm.png') ? 'orm' : 'height';
  const cached = previews.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = mip?.width ?? 1;
  canvas.height = mip?.height ?? 1;
  const ctx = canvas.getContext('2d')!;
  if (mip) {
    const pixels = ctx.createImageData(mip.width, mip.height);
    const colors = atob(mip.palette);
    const indices = atob(mip.data);
    for (let i = 0; i < pixels.data.length / 4; i++) {
      const index = (indices.charCodeAt(i >> 1) >> ((i % 2) * 4)) & 15;
      for (let c = 0; c < 3; c++) pixels.data[i * 4 + c] = colors.charCodeAt(index * 3 + c);
      pixels.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
  } else {
    ctx.fillStyle = key === 'normal' ? '#8080ff' : key === 'orm' ? '#ffe100' : key === 'height' ? '#808080' : '#717682';
    ctx.fillRect(0, 0, 1, 1);
  }
  previews.set(key, canvas);
  return canvas;
}

export function loadStoneTexture(url: string, color: boolean): THREE.Texture {
  const tex = new THREE.Texture(preview(url.split('/').pop()!, color));
  tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  new THREE.ImageLoader().load(url, image => {
    // WebGL allocates immutable storage at first use. Release that allocation
    // before changing dimensions, keeping the texture bound to every material.
    tex.dispose();
    tex.image = image;
    tex.needsUpdate = true;
  });
  return tex;
}
