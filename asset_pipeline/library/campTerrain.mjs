// Run with node asset_pipeline/library/campTerrain.mjs. Bake loose pieces from the
// natural tiles into four reusable ground patches, without the square tile bases.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { Mesh } from './mesh.mjs';
import { tiles } from './tiles.mjs';
import { paint } from './paint.mjs';

const pieces = {};
tiles((id, title, category, family, make) => {
  if (!['sunbaked', 'basalt', 'lichen'].includes(id)) return;
  const mesh = new Mesh(id);
  make(mesh);
  pieces[id] = mesh.faces.filter(f => f.horizontal && f.points[0][1] > .145).map(face => {
    const pts = face.points.map(([x,,z]) => [x,z]);
    const mean = axis => pts.reduce((s,p) => s+p[axis],0)/pts.length;
    const x = mean(0), z = mean(1);
    const radius = Math.max(...pts.map(p => Math.hypot(p[0]-x,p[1]-z)));
    const offset = face.indices[0] * 4;
    return {
      rim: pts.map(p => [(p[0]-x)/radius,(p[1]-z)/radius]),
      rgb: mesh.colors.slice(offset,offset+3).map(v => 255 * (v/255)**(1/2.2)),
    };
  });
});

const seed = new Mesh('rupture_clay');
const rand = () => seed.rand();
const pick = a => a[Math.floor(rand()*a.length)];
const side = 512, width = 2*side;
const pixels = Buffer.alloc(width*width*4);
const tau = 2*Math.PI;

// Paint the exposed cap with the same brush and ink nib as the GLB generator.
// A shallow dark lip underneath separates overlapping fragments at game scale.
function stamp(cx,cz,rim,rgb,opacity,lip) {
  const radius = Math.ceil(Math.max(...rim.map(p=>Math.hypot(...p))));
  const w = radius*2+8;
  const mask = Buffer.alloc(w*w,205);
  const centre = w/2;
  const poly = rim.map(([x,z])=>[x+centre,z+centre]);
  if (radius >= 7) paint({ w:w-8, h:w-8, x:4, y:4,
    rim:poly.map(p=>[p[0]-4,p[1]-4]) },rand,'stone_moss',mask,w);
  const x0 = Math.round(cx)-centre, z0 = Math.round(cz)-centre;
  for (let z=0;z<w;z++) {
    const xs=[];
    for(let i=0;i<poly.length;i++){
      const [a,b]=poly[i], [c,d]=poly[(i+1)%poly.length];
      if ((b>z+.5)!==(d>z+.5)) xs.push(a+(c-a)*(z+.5-b)/(d-b));
    }
    xs.sort((a,b)=>a-b);
    for(let k=0;k<xs.length;k+=2) {
      const start=Math.round(xs[k]), end=Math.round(xs[k+1]);
      for(let x=start;x<end;x++){
        const pos=4*((z0+z)*width+x0+x);
        const light=(x===start ? 1.22 : x+1===end ? .62 : 1)*mask[z*w+x]/205;
        if(lip) {
          const shade=pos+4*(width*lip+1);
          pixels.set([34,28,34,245],shade);
        }
        for(let c=0;c<3;c++) pixels[pos+c]=Math.min(255,rgb[c]*light);
        pixels[pos+3]=opacity;
      }
    }
  }
}

for(let n=0;n<4;n++){
  const cx=(n%2+.5)*side, cz=(Math.floor(n/2)+.5)*side;
  const phase=rand()*tau;
  // The middle of the patch sits inside a boulder. The long tongues follow
  // individual fractures, with islands of intact slate left between them.
  const extent=a=>149+27*Math.sin(3*a+phase)+17*Math.cos(5*a-phase)+15*Math.cos(a+phase);
  for(const [scale,alpha,colour] of [[1.08,68,[114,86,65]],[.94,167,[106,74,60]],[.83,242,[71,49,46]]]){
    const rim=Array.from({length:46},(_,i)=>{
      const a=tau*i/46,r=extent(a)*scale*(.86+.18*rand());
      return [r*Math.cos(a),r*Math.sin(a)];
    });
    stamp(cx,cz,rim,colour,alpha,0);
  }
  const fragment=(x,z,r,id,light)=>{
    const {rim,rgb}=pick(pieces[id]);
    const a=rand()*tau, c=Math.cos(a),s=Math.sin(a), aspect=.55+rand()*.45;
    const shape=rim.map(([u,v])=>{
      const k=r*(.77+.26*rand());
      return [k*(c*u-s*v*aspect),k*(s*u+c*v*aspect)];
    });
    stamp(cx+x,cz+z,shape,rgb.map(v=>v*light),255,r>10?3:1);
  };
  // Broken clay plates with chipped corners. Stagger rows and turn each piece.
  for(let row=-6;row<=6;row++)for(let col=-6;col<=6;col++){
    const x=col*33+16*(row&1)+rand()*8-4,z=row*27+rand()*10-5;
    const d=Math.hypot(x,z), a=Math.atan2(z,x);
    if(d<36||d>extent(a)*(.73+.24*rand())) continue;
    const moss=Math.cos(2*a+phase)>.77 && rand()<.49;
    fragment(x,z,18+rand()*13,moss?'lichen':rand()<.78?'sunbaked':'basalt',.88+rand()*.31);
  }
  for(let i=0;i<62;i++){
    const a=rand()*tau, d=Math.min(218,extent(a)*(.51+.72*rand()));
    const kind=pick(['sunbaked','basalt','basalt','lichen']);
    for(let j=0;j<4;j++){
      fragment(d*Math.cos(a)+rand()*23-11,d*Math.sin(a)+rand()*23-11,
        (j?3:8)+rand()*(j?4:10),kind,.88+rand()*.43);
    }
  }
}

// The colour atlas carries coverage in its fourth channel.
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const chunk=(tag,data)=>{
  const body=Buffer.concat([Buffer.from(tag),data]);
  return Buffer.concat([word(data.length),body,word(crc32(body))]);
};
const rows=Buffer.alloc((width*4+1)*width);
for(let i=0;i<width;i++) pixels.copy(rows,1+i*(width*4+1),i*width*4,(i+1)*width*4);
writeFileSync(new URL('../../web/public/textures/torch_ink_camp.png',import.meta.url),Buffer.concat([
  Buffer.from('89504e470d0a1a0a','hex'),
  chunk('IHDR',Buffer.concat([word(width),word(width),Buffer.from([8,6,0,0,0])])),
  chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0)),
]));
