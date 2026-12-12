// Use the same brush swatches as the modular Torch-Ink kit. Each face samples
// a complete brush panel, with a four-pixel gutter for the mip chain.
import { writeFileSync } from 'node:fs';
import { paint, png } from './paint.mjs';
let seed = 83291;
const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
const atlas = Buffer.alloc(512 * 512, 211);
for (let i = 0; i < 15; ++i) {
  const x = (i % 4) * 128 + 4, y = Math.floor(i / 4) * 128 + 4;
  const family = i < 6 ? 'wood_planks' : i < 10 ? 'iron_dark' : 'leather';
  paint({ x, y, w: 120, h: 120, rim: [[0,0],[120,0],[120,120],[0,120]] }, rand, family, atlas, 512);
}
writeFileSync(new URL('../../web/public/textures/torch_ink_loot.png', import.meta.url), png(512,512,atlas));
