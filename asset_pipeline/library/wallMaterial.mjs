// Paint the sculpted runtime walls at a fixed scale. Keep the original GLBs,
// bronze trim, batch layout and door cutaways. The floor has its own painting.
import { writeFileSync } from 'node:fs';
import { Mesh } from './mesh.mjs';
import { stones } from './architecture.mjs';
import { paint, png } from './paint.mjs';

const m = new Mesh('citadel_wall_ashlar');
const W = 1024, H = 512;
const color = Buffer.alloc(W * H * 3);
const height = Buffer.alloc(W * H, 18);
const slate = stones.map(hex => Buffer.from(hex.slice(1), 'hex'));

// Different course heights and through stones break the regular grid. Blocks
// which cross a texture boundary wrap with their original hatching intact.
const courses = [
  [0, 84, -53, [224, 214, 148, 234, 204]],
  [84, 184, -157, [282, 218, 275, 249]],
  [184, 302, -14, [248, 302, 210, 264]],
  [302, 403, -128, [230, 210, 186, 227, 171]],
  [403, 512, -21, [245, 289, 237, 253]],
];

function block(x0, y0, w, h, index) {
  const cut = () => 4 + Math.floor(m.rand() * 10);
  const a = cut(), b = cut(), c = cut(), d = cut();
  const rim = [[a,0],[w-b,0],[w,b],[w,h-c],[w-c,h],[d,h],[0,h-d],[0,a]];
  const stride = w + 8;
  const pigment = Buffer.alloc(stride * (h + 8), 205);
  paint({w, h, x:4, y:4, rim}, () => m.rand(), 'stone_ruin', pigment, stride);
  const tone = slate[index % slate.length];
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    const i = (y0+y)*W + (x0+x+W)%W;
    const left=x, right=w-1-x, top=y, bottom=h-1-y;
    const bevel = Math.min(left, right, top, bottom, (left+top-a)*.71, (right+top-b)*.71,
      (right+bottom-c)*.71, (left+bottom-d)*.71);
    const ink = pigment[(y+4)*stride+x+4] / 205;
    const lip = bevel < 2 ? .21 : bevel < 4 ? .55 : bevel < 8 ? 1.24 : 1;
    const wear = bevel < 2 ? 1 : ink;
    for (let k=0; k<3; k++) color[3*i+k] = Math.round(tone[k] * lip * wear);
    height[i] = Math.max(8, Math.round(20 + 174*Math.min(1, Math.max(0, bevel-2)/7) + 13*(wear-1)));
  }
}

let index = 0;
for (const [start, end, offset, widths] of courses) {
  let x = offset;
  for (const w of widths) {
    block(x, start, w, end-start, index++ * 5);
    x += w;
  }
  if (x-offset !== W) throw Error('Incomplete masonry course');
}
const url = name => new URL('../../web/public/textures/torch_ink_wall_'+name+'.png', import.meta.url);
writeFileSync(url('albedo'), png(W,H,color,3));
writeFileSync(url('bump'), png(W,H,height));
console.log('Baked', index, 'staggered blocks for the Citadel wall material.');
