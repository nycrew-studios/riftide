import { createRequire } from 'node:module';
const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { Color, Vector3, Triangle } = require('three');

export const palette = {
  joint:'#272634', recess:'#191922', slate:'#545569', stone:'#73697a', rim:'#928695',
  iron:'#465165', steel:'#68778b', dark:'#2c3344', rust:'#865042', brass:'#bc8544', gold:'#e0ae64',
  moss:'#687c48', fern:'#95a65d', pine:'#34554a', earth:'#695042', bark:'#50382f', wood:'#935d40',
  sea:'#266c70', teal:'#46cdc5', ice:'#a0f7db', ember:'#ff9143', coal:'#753331'
};
export const circle = (r,n=8,phase=Math.PI/n) => Array.from({length:n},(_,i)=>{
  const t=phase+i*Math.PI*2/n;
  return [Math.cos(t)*r, Math.sin(t)*r];
});
export function rect(w,d,cut=0) {
  const x=w/2, z=d/2, c=Math.min(x*.85,z*.85,cut);
  return c ? [[-x+c,-z],[x-c,-z],[x,-z+c],[x,z-c],[x-c,z],[-x+c,z],[-x,z-c],[-x,-z+c]]
    : [[-x,-z],[x,-z],[x,z],[-x,z]];
}
export function turn(points,angle){
  const c=Math.cos(angle), s=Math.sin(angle);
  return points.map(([x,z])=>[c*x-s*z,s*x+c*z]);
}

export class Mesh {
  constructor(id) {
    this.faces=[];
    this.positions=[]; this.normals=[]; this.colors=[]; this.uv=[];
    this.seed=Array.from(id).reduce((s,c)=>Math.imul(s,31)+c.charCodeAt(0),123)>>>0;
  }
  rand() {
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    return this.seed/4294967296;
  }
  tri(a,b,c,col,light=1) {
    if(!col)throw Error('Missing pigment');
    const normal=Triangle.getNormal(...[a,b,c].map(p=>new Vector3(...p)),new Vector3());
    if(normal.lengthSq()<.5) throw Error('Degenerate triangle');
    const tint=new Color(col).multiplyScalar(light);
    const axis=Math.abs(normal.y)>.60?1:Math.abs(normal.x)>.7?0:2;
    for(const p of [a,b,c]){
      this.positions.push(...p);this.normals.push(...normal.toArray());
      this.colors.push(...tint.toArray().map(v=>Math.round(Math.max(0,Math.min(1,v))*255)),255);
      this.uv.push(p[axis===0?2:0],axis===1?-p[2]:p[1]);
    }
  }
  // Rings go counterclockwise in XZ. The last ring can end in a single point.
  rings(levels,col,tones=[],variation=0,origin) {
    const centre=ring=>[0,1,2].map(i=>ring.reduce((v,p)=>v+p[i],0)/ring.length);
    const first=levels[0],last=levels.at(-1),lo=centre(first),hi=centre(last);
    if(origin)for(const point of [lo,hi]){
      point[0]=origin[0];point[2]=origin[1];
    }
    const cap={points:last,indices:[],horizontal:true};
    if(last.length>1)this.faces.push(cap);
    for(let i=0;i<first.length;i++){
      const j=(i+1)%first.length;
      this.tri(lo,first[i],first[j],col,.72);
      for(let k=1;k<levels.length;k++){
        const a=levels[k-1],b=levels[k];
        const value=(tones[k-1]??1)*(1+variation*(this.rand()-.5));
        const start=this.positions.length/3;
        const points=b.length>1?[a[i],b[i],b[j],a[j]]:[a[i],b[0],a[j]];
        this.faces.push({points,indices:Array.from({length:b.length>1?6:3},(_,i)=>start+i)});
        this.tri(a[i],b[i%b.length],a[j],col,value);
        if(b.length>1)this.tri(a[j],b[i],b[j],col,value);
      }
      if(last.length>1){
        const start=this.positions.length/3;
        cap.indices.push(start,start+1,start+2);
        this.tri(hi,last[j],last[i],col,tones.at(-1)??1);
      }
    }
  }
  slab(x,y,z,shape,h,col,bevel=.025) {
    const b=Math.min(bevel,h*.46);
    const at=(py,inset)=>shape.map(([u,v])=>[x+u*inset,py,z+v*inset]);
    const radius=Math.min(...shape.map(([u,v])=>Math.hypot(u,v)));
    if (b>0) this.rings([at(y,1),at(y+h-b,1),at(y+h,1-Math.min(.32,b/radius))],col,[.87,1.36,1],.10);
    else this.rings([at(y,1),at(y+h,1)],col,[1,1],.06);
  }
  box(x,y,z,w,h,d,col,b=.025,angle=0) {
    this.slab(x,y,z,turn(rect(w,d,b*1.4),angle),h,col,b);
  }
  disc(x,y,z,r,h,col,n=8,b=.015) {this.slab(x,y,z,circle(r,n),h,col,b)}
  rock(x,y,z,r,h,col,ratio=.8,n=7) {
    const base=circle(r,n,this.rand()).map(([u,v])=>[u*(.81+.18*this.rand()),v*ratio*(.85+.14*this.rand())]);
    const at=(t,s)=>base.map(([u,v])=>[x+u*s+r*t*.09,y+h*t,z+v*s]);
    const crown=at(1,.55);
    for (const p of crown) p[1]-=this.rand()*.13*h;
    this.rings([at(0,.88),at(.47,1),crown],col,[.74,1,1.06],.3);
  }
  shard(x,y,z,r,h,dx,dz,color) {
    const level=(t,s)=>circle(r*s,5).map(([u,v])=>[x+u+t*dx,y+t*h,z+v+t*dz]);
    this.rings([level(0,.72),level(.68,1),[[x+dx,y+h,z+dz]]],color,[.66,1.38],.55);
  }
  // Rotate a completed component around its local Z axis. Useful for inset wall details.
  roll(start,x,y,angle) {
    const c=Math.cos(angle),s=Math.sin(angle);
    for(let i=start;i<this.positions.length;i+=3){
      for(const a of [this.positions,this.normals]){
        const ox=a===this.positions?x:0,oy=a===this.positions?y:0;
        const u=a[i]-ox,v=a[i+1]-oy;
        a[i]=ox+c*u-s*v; a[i+1]=oy+s*u+c*v;
      }
    }
  }
}
