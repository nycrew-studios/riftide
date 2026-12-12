// Each broad polygon gets an independent UV island. Retain the colours in
// COLOR_0 and multiply them by the embedded ink and dry-brush material.
import { deflateSync, crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';

export function png(width,height,texels,channels=1){
  if(![1,3].includes(channels)||texels.length!==width*height*channels)throw Error('Unexpected atlas dimensions');
  const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
  function chunk(type,data){
    const body=Buffer.concat([Buffer.from(type),data]);
    return Buffer.concat([word(data.length),body,word(crc32(body))]);
  }
  const header=Buffer.concat([word(width),word(height),Buffer.from([8,channels===3?2:0,0,0,0])]);
  const stride=width*channels;
  const rows=Buffer.alloc((stride+1)*height);
  for(let y=0;y<height;y++)texels.copy(rows,1+y*(stride+1),y*stride,(y+1)*stride);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

const pad=3;
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function project(face,density){
  const [a,b,c,d]=face.points;
  let polygon;
  if(face.horizontal)polygon=face.points.map(p=>[p[0],p[2]]);
  else{
    const w=distance(a,d||c), h=distance(a,b);
    const upper=d?distance(b,c):0;
    polygon=[[0,h],[(w-upper)/2,0]];
    if(d)polygon.push([(w+upper)/2,0]);
    polygon.push([w,h]);
  }
  const u=polygon.map(p=>p[0]),v=polygon.map(p=>p[1]);
  const left=Math.min(...u),top=Math.min(...v);
  const width=Math.max(...u)-left,height=Math.max(...v)-top;
  if(Math.min(width,height)<.038||width*height<.004)return;
  const w=Math.ceil(width*density),h=Math.ceil(height*density);
  const rim=polygon.map(([x,y])=>[(x-left)*w/width,(y-top)*h/height]);
  const centre=[0,1].map(i=>rim.reduce((s,p)=>s+p[i],0)/rim.length);
  const vertices=face.horizontal?rim.flatMap((p,i)=>[centre,rim[(i+1)%rim.length],p]):
    d?[rim[0],rim[1],rim[3],rim[3],rim[1],rim[2]]:[rim[0],rim[1],rim[2]];
  return {...face,rim,vertices,w,h};
}

// Fill angular swatches and tapered nib strokes at texel centres.
export function paint(face,rand,family,pixels,stride){
  const {w,h,rim,x,y}=face;
  function swatch(poly,value){
    const ys=poly.map(p=>p[1]);
    const start=Math.max(-pad,Math.ceil(Math.min(...ys)-.5));
    const end=Math.min(h+pad,Math.ceil(Math.max(...ys)-.5));
    for(let j=start;j<end;j++){
      const xs=[];
      for(let i=0;i<poly.length;i++){
        const [a,b]=poly[i],[c,d]=poly[(i+1)%poly.length];
        if((b>j+.5)!==(d>j+.5))xs.push(a+(c-a)*(j+.5-b)/(d-b));
      }
      xs.sort((a,b)=>a-b);
      for(let k=0;k+1<xs.length;k+=2){
        const from=Math.max(-pad,Math.ceil(xs[k]-.5)),to=Math.min(w+pad,Math.ceil(xs[k+1]-.5));
        const offset=(y+j)*stride+x;
        if(to>from)pixels.fill(value,offset+from,offset+to);
      }
    }
  }
  function nib(a,b,width,taper,value){
    const [dx,dy]=[b[0]-a[0],b[1]-a[1]],len=Math.hypot(dx,dy)||1;
    const pt=(p,l)=>[p[0]+l*dy/len,p[1]-l*dx/len];
    swatch([pt(a,width),pt(b,taper),pt(b,-taper),pt(a,-width)],value);
  }
  const wood=family==='wood_planks',metal=family==='iron_dark';
  const size=Math.min(w,h);
  const direction=wood?(w>h?0:Math.PI/2):(rand()>.34?-1:1)*(.56+rand()*.42);
  const scale=Math.min(170,Math.max(24,size));
  const count=Math.min(130,Math.max(5,w*h/(scale*scale)*15));
  for(let i=0;i<count;i++){
    const t=direction+(rand()-.5)*(wood?.09:.26);
    const length=scale*(.28+rand()*.82), thick=scale*(.026+rand()*.106);
    const cx=rand()*w,cy=rand()*h;
    const pt=(l,k)=>[cx+l*length*Math.cos(t)-k*thick*Math.sin(t),cy+l*length*Math.sin(t)+k*thick*Math.cos(t)];
    const value=[169,184,193,221,229,239][Math.floor(rand()*6)];
    swatch([pt(-.54,-.3),pt(.18,-1),pt(.59,-.9),pt(.38,-.45),pt(.66,-.53),
      pt(.18,.42),pt(-.43,.88),pt(-.28,.48),pt(-.61,.67)],value);
    if(rand()<.52)nib(pt(-.42,1.1),pt(.15,.68),.1,thick*.13,value);
  }

  const weight=Math.min(1.4,size*.025);
  for(let i=0;i<rim.length;i++){
    const a=rim[i],b=rim[(i+1)%rim.length],len=distance(a,b);
    const along=(t,d=0)=>[a[0]+(b[0]-a[0])*t-(b[1]-a[1])*d/len,
      a[1]+(b[1]-a[1])*t+(b[0]-a[0])*d/len];
    const k=weight*(.8+rand()*.72);
    nib(a,b,k,k*.66,29);
    if(len<15||size<19)continue;
    nib(along(.03,k*1.8),along(.78,k*1.45),.65,.1,251);
    nib(along(.02,k*2.6),along(.22+rand()*.63,k*(1.4+rand()*2)),.62,0,44);
    if(rand()<.46)for(let j=0;j<Math.min(len*.26,18);j+=3)
      nib(along(j/len,k),along((j+4)/len,k+3+rand()*5),.65,.16,48);
    if(rand()<.25)for(let j=0;j<7;j++){
      const [u,v]=along(rand()*.32,3+rand()*10);
      nib([u,v],[u+rand()*2,v+rand()*2],rand()*1.3,.23,45);
    }
  }
  if(size<35)return;
  if(metal||wood){
    for(let i=0;i<3;i++){
      const a=[w*rand(),h*rand()];
      const b=[a[0]+Math.cos(direction)*size*.44,a[1]+Math.sin(direction)*size*.44];
      nib(a,b,.83,0,77);
      nib([a[0]+1,a[1]+1],b,.44,0,255);
    }
  }else if(family.startsWith('stone')&&rand()<.61){
    const edge=Math.floor(rand()*rim.length);
    const a=rim[edge],b=rim[(edge+1)%rim.length],t=.13+.72*rand();
    const start=a.map((v,i)=>v+(b[i]-v)*t);
    const end=[w*(.2+.56*rand()),h*(.25+.5*rand())];
    const part=(v)=>start.map((p,i)=>p+v*(end[i]-p)+(rand()-.5)*size*.16);
    const p=part(.38),q=part(.66);
    nib(start,p,2.2,.47,17);
    nib(p,q,1.3,.48,21);
    nib(q,end,.91,0,25);
    nib(p,part(.8),.58,.05,30);
    nib([start[0]+2,start[1]],p,.59,0,255);
  }
}

function layout(m,width,density){
  const faces=m.faces.map(f=>project(f,density)).filter(Boolean).sort((a,b)=>b.h-a.h);
  let x=0,y=8,row=0;
  for(const face of faces){
    if(x+face.w+pad*2>width){x=0;y+=row;row=0}
    face.x=x+pad;face.y=y+pad;
    x+=face.w+pad*2;row=Math.max(row,face.h+pad*2);
  }
  return {faces,height:y+row};
}
export function materialMap(m,family){
  if(m.originalStone)return readFileSync(new URL('../../web/public/textures/hades_stone_albedo.png',import.meta.url));
  // Keep each map within a 2 megapixel budget. Thin faces share a neutral strip.
  const width=1024;
  let density=245,plan=layout(m,width,density);
  while(plan.height>2048){
    density=Math.floor(density*Math.sqrt(2048/plan.height)*.98);
    if(density<70)throw Error('Insufficient paint resolution');
    plan=layout(m,width,density);
  }
  const {faces,height}=plan;
  const pixels=Buffer.alloc(width*height,205);
  pixels.fill(242,0,width*8);
  for(let i=0;i<m.uv.length;i+=2){m.uv[i]=.5;m.uv[i+1]=4/height}
  for(const face of faces){
    paint(face,()=>m.rand(),family,pixels,width);
    face.indices.forEach((index,i)=>{
      m.uv[2*index]=(face.x+face.vertices[i][0])/width;
      m.uv[2*index+1]=(face.y+face.vertices[i][1])/height;
      for(let j=0;j<3;j++)m.colors[4*index+j]=Math.min(255,Math.round(m.colors[4*index+j]*1.5));
    });
  }
  return png(width,height,pixels);
}
