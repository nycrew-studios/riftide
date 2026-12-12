// Run with node tools/stoneMips.mjs after repainting an architectural atlas.
// Keep a tiny synchronous first mip in the dungeon chunk, independent of network
// and image decoding. Two pixels per byte, 16 colors sampled from each source.
import fs from 'node:fs';
import { chromium } from 'playwright';

const root = new URL('../public/textures/', import.meta.url);
const executablePath = process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/chromium';
const browser = await chromium.launch({headless:true, executablePath:fs.existsSync(executablePath) ? executablePath : undefined});
try {
  const page = await browser.newPage();
  const mips = {};
  for (const [file, width, height = width] of [
    ['hades_stone_albedo',64], ['torch_ink_wall_albedo',64,32],
    ['torch_ink_iron',32], ['torch_ink_meadow',16], ['torch_ink_camp',16],
    ['dd_floor_albedo',32], ['vb_stone_albedo',32],
  ]) {
    const image = 'data:image/png;base64,' + fs.readFileSync(new URL(file+'.png',root)).toString('base64');
    const data = await page.evaluate(async ({image,width,height}) => {
      const source = new Image();
      source.src = image;
      await source.decode();
      const ctx = new OffscreenCanvas(width,height).getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source,0,0,width,height);
      return Array.from(ctx.getImageData(0,0,width,height).data);
    }, {image,width,height});
    const pixels = Array.from({length:width*height},(_,i)=>data.slice(i*4,i*4+3));
    let groups = [pixels];
    // Split each group along the widest channel.
    for(let pass=0;pass<4;pass++) groups = groups.flatMap(group=>{
      const ranges = [0,1,2].map(c=>{
        const values = group.map(p=>p[c]);
        return Math.max(...values)-Math.min(...values);
      });
      const axis = ranges.indexOf(Math.max(...ranges));
      const sorted = [...group].sort((a,b)=>a[axis]-b[axis]);
      return [sorted.slice(0,group.length/2),sorted.slice(group.length/2)];
    });
    const palette = groups.map(group=>[0,1,2].map(c=>Math.round(group.reduce((s,p)=>s+p[c],0)/group.length)));
    const packed = Buffer.alloc(pixels.length/2);
    pixels.forEach(([r,g,b],i)=>{
      const d = palette.map(([x,y,z])=>(x-r)**2+(y-g)**2+(z-b)**2);
      packed[i>>1] |= d.indexOf(Math.min(...d)) << ((i%2)*4);
    });
    mips[file+'.png'] = {width, height, palette:Buffer.from(palette.flat()).toString('base64'), data:packed.toString('base64')};
  }
  fs.writeFileSync(new URL('../src/world/stoneMips.json',import.meta.url),JSON.stringify(mips,null,2)+'\n');
} finally {
  await browser.close();
}
