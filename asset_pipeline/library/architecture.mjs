import { palette as p, circle } from './mesh.mjs';

// The walls use long slate blocks. Reserve the interlocking mauve shapes for paving.
export const stones=['#555b6e','#464c60','#676575','#5b596d','#4a5062','#686d7b','#586073','#505369'];
const sides=[-1,1];
function masonry(m,rows=6){
  m.box(0,0,0,1.97,3.1,.64,p.joint,.018);
  for(let j=0;j<rows;j++){
    const y=.19+j*(2.78/rows), h=2.78/rows-.009;
    const widths=[[1.26,.74],[.49,1.51],[.96,1.04],[.32,1.24,.44],[1.12,.88],[.66,1.34]][j];
    let x=-1;
    for(const w of widths){
      m.box(x+w/2,y,0,w-.012,h,.68+.076*m.rand(),stones[Math.floor(m.rand()*stones.length)],.035);
      x+=w;
    }
  }
}
function cap(m,color=p.slate,moss=false){
  m.box(0,0,0,2,.22,.8,color,.04);
  m.box(0,2.94,0,2,moss?.21:.26,moss?.71:.8,color,.045);
  m.box(0,2.83,0,2,.104,moss?.70:.77,p.dark,.018);
}
function ivy(m,x,y,s,lean,length,col){
  // Fold each leaf along a raised midrib. Face both sides of the wall outwards.
  const top=[x,y,.379*s], tip=[x+lean,y-length,.395*s];
  const left=[x+lean*.36-.063,y-length*.34,.381*s];
  const right=[left[0]+.126,left[1],left[2]];
  const fold=[x+lean*.41,y-length*.45,.399*s];
  const edge=s>0?[top,left,tip,right]:[top,right,tip,left];
  edge.forEach((point,i)=>m.tri(fold,point,edge[(i+1)%4],col,[1.12,.88,.76,1][i]));
}
function stud(m,x,y,z,c){
  const i=m.positions.length;
  m.disc(x,y-.03,z,.055,.06,c,6,.012);
  m.roll(i,x,y,Math.PI/2);
}
function ribs(m,c){
  for(const x of sides){
    m.box(.827*x,.12,0,.18,2.89,.792,c,.034);
    for(const y of [.36,2.69]){
      m.box(.827*x,y,0,.25,.19,.80,p.dark,.024);
      for(const s of sides)m.box(.827*x,y+.05,.38*s,.09,.09,.04,p.gold,.01);
    }
  }
}
function badge(m,y,col){
  for(const side of sides){
    for(const a of sides){
      const start=m.positions.length;
      const x=.135*a;
      m.box(x,y-.34,side*.368,.12,.68,.056,col,.013);
      m.roll(start,x,y,a*.48);
    }
    m.box(0,y-.63,.37*side,.085,1.08,.048,col,.012);
  }
}
export function architecture(add){
  const wall=(id,name,family,build)=>add(id,name,'Walls',family,build);
  wall('curtain','Curtain wall','stone_ruin',m=>{masonry(m);cap(m)});
  wall('keep','Keep wall','stone_ruin',m=>{
    masonry(m,4);cap(m,p.iron);ribs(m,p.stone);
    m.box(0,2.835,0,2,.07,.797,p.brass,.01);
    badge(m,1.75,p.gold);
  });
  wall('overgrowth','Moss wall','stone_moss',m=>{
    masonry(m);cap(m,p.slate,true);
    for(let i=0;i<6;i++){
      const x=(i-2.5)/3;
      m.box(x,3.12,0,.332,i===1?.08:.05+.026*m.rand(),.765,[p.pine,p.moss,'#5f764d','#556c49',p.pine,'#465e49'][i],.021);
      for(const s of sides){
        const count=2+Math.floor(m.rand()*6);
        m.box(x,3.134-.118*count,s*.362,.044,.118*count,.034,p.pine,.007);
        for(let j=0;j<count;j++)
          ivy(m,x,3.15-j*.118,s,(j%2?1:-1)*(.062+.05*m.rand()),.145+.056*m.rand(),j%3?p.moss:p.fern);
      }
    }
  });
  wall('rift_seam','Crystal vein wall','crystal_teal',m=>{
    masonry(m,5);cap(m,p.dark);
    for(let j=0;j<5;j++){
      const x=(j%2?.12:-.12);
      const i=m.positions.length;
      m.box(x,.22+j*.52,0,.145,.66,.79,j%2?p.sea:p.teal,.024);
      m.roll(i,x,.55+j*.52,j%2?.45:-.45);
    }
  });
  wall('foundry','Foundry wall','iron_dark',m=>{
    m.box(0,0,0,2,3.1,.65,p.dark,.03);cap(m,p.iron);ribs(m,p.steel);
    for(let i=0;i<3;i++){
      m.box(0,.29+i*.82,0,1.37,.78,.717,i===1?p.iron:p.slate,.04);
      for(const x of sides)for(const z of sides)stud(m,x*.51,.72+i*.82,.345*z,p.brass);
    }
  });
  wall('furnace','Furnace wall','iron_dark',m=>{
    m.box(0,0,0,2,3.1,.55,p.recess,.03);cap(m,p.dark);ribs(m,p.rust);
    for(let i=-3;i<=3;i++){
      m.box(i*.185,.32,0,.08,2.44,.57,p.ember,.024);
      m.box(0,1.48+i*.35,0,1.47,.233,.726,p.iron,.032);
    }
    m.box(0,.18,0,.12,2.73,.78,p.brass,.024);
  });
  wall('retaining','Timber retaining wall','wood_planks',m=>{
    for(let i=0;i<11;i++)m.box(0,i*.28,0,1.99,.278,.59,i%3?p.wood:p.earth,.025);
    cap(m,p.bark);ribs(m,p.bark);
    for(const s of sides){
      const i=m.positions.length;
      m.box(0,.12,s*.34,.155,2.82,.095,p.bark,.018);
      m.roll(i,0,1.53,s*.51);
    }
  });
  wall('basalt_cut','Basalt wall','stone_moss',m=>{
    m.box(0,0,0,2,3,.46,p.joint,.035);
    for(let i=0;i<5;i++){
      const x=-.79+i*.395;
      const h=i===1?3.2:2.42+.74*m.rand();
      const hex=circle(.21,6,Math.PI/6).map(([u,v])=>[u,v*1.89]);
      m.slab(x,0,0,hex,h,stones[i],.06);
    }
    m.box(0,0,0,2,.18,.8,p.dark,.031);
  });

  function column(id,name,color,capColor,n,band){
    add(id,name,'Architecture',color===p.iron?'iron_dark':'stone_ruin',m=>{
      m.disc(0,0,0,.73,.24,capColor,n,.052);
      m.disc(0,.21,0,.63,.24,color,n,.032);
      m.disc(0,.43,0,.52,2.24,color,n,.06);
      m.disc(0,2.56,0,.60,.32,capColor,n,.043);
      m.disc(0,2.84,0,.72,.36,color,n,.045);
      for(const y of [.49,2.41,2.73])m.disc(0,y,0,.56+(y>2.7?.065:0),.092,band,n,.015);
      for(let i=0;i<n;i++){
        const a=i*2*Math.PI/n;
        const r=.52*Math.cos(Math.PI/n);
        m.box(r*Math.cos(a),.78,r*Math.sin(a),.035,1.42,.082,capColor,.012,a);
      }
    });
  }
  column('belfry_column','Belfry column',p.stone,p.dark,8,p.brass);
  column('iron_pier','Iron pier',p.iron,p.recess,4,p.rust);
  column('tide_column','Tide column',p.slate,p.sea,10,p.teal);
  add('vault_arch','Vault arch','Architecture','stone_ruin',m=>{
    // The central opening stays 2 m wide to 2.2 m above the floor.
    for(const s of sides){
      for(let j=0;j<5;j++)m.box(1.5*s,j*.462,0,.88,.46,.70,stones[j],.043);
      for(const y of [0,2.07])m.box(1.5*s,y,0,1,.245,.8,p.iron,.04);
      m.box(1.5*s,1.97,0,.95,.114,.77,p.brass,.019);
    }
    // Recess the backing below the lintel and clear its underside.
    m.box(0,2.33,0,4,.79,.63,p.joint,.024);
    for(let i=-3;i<=3;i++)m.box(i*.56,i?2.31:2.22,0,.55,i?.84:.98,i?.72:.8,i?stones[Math.abs(i)]:p.brass,.033);
  });
  add('broken_pier','Broken pier','Architecture','stone_ruin',m=>{
    m.disc(0,0,0,.77,.18,p.dark,8,.04);m.disc(0,.17,0,.66,.26,p.slate,8,.04);
    m.disc(0,.4,0,.55,.72,p.stone,8,.028);m.disc(0,.45,0,.59,.076,p.brass);
    for(let i=0;i<5;i++)m.rock(.28*Math.cos(i*1.26),1.07,.28*Math.sin(i*1.26),.245,.17+.32*m.rand(),stones[i]);
  });
  add('stairs','Stone stair','Architecture','stone_ruin',m=>{
    for(let i=0;i<5;i++)m.box(0,0,.8-i*.4,2,(i+1)*.16,.4,stones[i],.023);
    for(const s of sides)for(let i=0;i<5;i++)m.box(.91*s,.14+i*.16,.8-i*.4,.18,.11,.398,p.dark,.012);
  });
}
