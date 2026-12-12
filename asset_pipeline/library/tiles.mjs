import { palette as p, rect, circle } from './mesh.mjs';
import { obsidian } from './obsidian.mjs';

const slate=['#52526a','#63576b','#6e6474','#495366','#745965','#545b6b'];
const earth=['#705041','#825d48','#684736','#8c6951'];
const choose=(m,a)=>a[Math.floor(m.rand()*a.length)];
const base=(m,color=p.recess)=>m.box(0,0,0,2,.115,2,color,0);
function paving(m,n,colors,offset=false){
  const step=2/n;
  for(let row=0;row<n;row++){
    const stagger=offset&&row%2?.5:0;
    for(let i=stagger?-1:0;i<n;i++){
      const a=Math.max(-1,-1+(i+stagger)*step), b=Math.min(1,-1+(i+1+stagger)*step);
      const corners=rect(b-a-.016,step-.016,.035+.046*m.rand());
      m.slab((a+b)/2,.108,-1+(row+.5)*step,corners,.052,choose(m,colors),.025);
    }
  }
}
function scatter(m,colors,count,edge=false){
  for(let i=0;i<count;i++){
    const x=(m.rand()-.5)*1.64,z=(m.rand()-.5)*1.64;
    if(edge&&Math.abs(x)<.48&&Math.abs(z)<.52) continue;
    const r=.035+.104*m.rand();
    m.rock(x,.128,z,r,.034+.016*m.rand(),choose(m,colors),.76,5);
  }
}
function broken(m,colors,accent){
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
    const x=i*.66,z=j*.66,cut=.085+m.rand()*.12;
    const shape=rect(.645,.645,cut);
    m.slab(x,.106,z,shape,.054,choose(m,colors),.023);
    if(i<1&&j<1)m.slab(x+.33,.109,z+.33,circle(.115,4,0),.047,accent,.013);
  }
}
function ring(m,x,z,outer,inner,y,col,n=12){
  for(let i=0;i<n;i++){
    const a=(i+.5)*2*Math.PI/n;
    const r=(outer+inner)/2;
    m.box(x+Math.cos(a)*r,y,z+Math.sin(a)*r,outer-inner,.012,2*inner*Math.tan(Math.PI/n)*.96,col,.003,a);
  }
}
function bolts(m,x,z,s=.75){
  for(const dx of [-1,1])for(const dz of [-1,1]){
    m.disc(x+dx*s,.15,z+dz*s,.04,.01,p.gold,6,.003);
  }
}
function ironFrame(m){
  base(m);
  for(const s of [-1,1]){
    m.box(.9*s,.102,0,.18,.05,1.61,p.steel,.015);
    m.box(0,.102,.9*s,1.98,.05,.18,p.steel,.015);
  }
  bolts(m,0,0,.9);
}
export function tiles(add){
  function wild(id,title,ground,fn){
    add(id,title,'Natural terrain','stone_moss',m=>{
      base(m,ground);m.box(0,.10,0,1.998,.044,1.998,ground,.008);fn(m);
    });
  }
  wild('moss_path','Moss path',p.pine,m=>{
    scatter(m,[p.fern,p.moss,p.pine],48);
    for(const [x,z,r] of [[-.21,-.65,.33],[.18,-.02,.48],[-.12,.64,.39]])
      m.rock(x,.12,z,r,.041,p.rim,.74);
  });
  wild('riverbed','River pebbles','#3d4a4b',m=>{
    for(let i=0;i<7;i++)for(let j=0;j<7;j++){
      const r=.066+.11*m.rand();
      const offset=()=>m.rand()*.13-.065;
      m.rock((i-3)*.249+offset(),.119,(j-3)*.25+offset(),r,.046+.014*m.rand(),choose(m,[p.sea,'#748584','#565c64',p.iron]),.86,6);
    }
  });
  wild('forest_loam','Forest loam',p.bark,m=>{
    scatter(m,earth,48);
    for(let i=0;i<8;i++){
      const a=i*1.62;
      m.slab(.64*Math.cos(a),.14,.64*Math.sin(a),circle(.1,4,a),.02,i%2?p.moss:p.brass,.007);
    }
  });
  wild('sunbaked','Dry clay',p.bark,m=>broken(m,earth,'#a07952'));
  wild('lichen','Lichen shelf','#414d3e',m=>{
    paving(m,3,['#64704d','#77865b','#4e664b','#636e5f'],true);
    scatter(m,[p.fern,p.pine],24,true);
  });
  wild('basalt','Basalt shelf',p.joint,m=>{
    for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)
      m.disc(i*.388,.108,j*.388,.194,.038+.014*m.rand(),choose(m,slate),6,.015);
  });

  const stone=(id,title,fn)=>add(id,title,'Stone tiles','stone_ruin',m=>{base(m,p.joint);fn(m)});
  add('obsidian_course','Obsidian course','Stone tiles','stone_ruin',obsidian);
  stone('parish_brick','Parish brick',m=>paving(m,4,slate,true));
  stone('vault_flagstone','Vault flagstone',m=>paving(m,2,slate));
  stone('gilded_cross','Gilded crossing',m=>{
    for(const a of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
      const x=Math.cos(a),z=Math.sin(a);
      m.box(.67*x,.11,.67*z,.635,.05,.55,p.slate,.022,a);
      m.box(.64*(x-z),.11,.64*(z+x),.68,.05,.68,p.stone,.019,a);
      m.box(.63*x,.144,.63*z,.72,.02,.049,p.brass,.005,a);
    }
    m.disc(0,.108,0,.36,.051,p.brass,4,.016);
    m.disc(0,.14,0,.21,.02,p.dark,4,.007);
  });
  stone('well_cover','Well cover',m=>{
    m.box(0,.11,0,1.98,.026,1.98,p.slate,.009);
    m.disc(0,.122,0,.87,.019,p.recess,16,.006);
    ring(m,0,0,.86,.68,.144,p.rim);
    ring(m,0,0,.62,.56,.143,p.brass);
    m.disc(0,.13,0,.48,.03,p.stone,8,.014);
  });
  stone('cloister','Cloister border',m=>{
    paving(m,3,slate);
    for(const z of [-.37,.37])m.box(0,.137,z,2,.024,.08,p.brass,.008);
    for(let i=-2;i<3;i++)m.disc(i*.4,.141,0,.15,.02,p.brass,4,.007);
  });

  const iron=(id,title,fn)=>add(id,title,'Metal tiles','iron_dark',m=>{ironFrame(m);fn(m)});
  iron('forge_grating','Forge grating',m=>{
    for(const x of [-.58,0,.58])m.box(x,.115,0,.09,.02,1.64,p.rust,.005);
    for(let i=-6;i<=6;i++)m.box(0,.128,i*.124,1.62,.032,.071,p.iron,.012);
  });
  iron('riveted','Riveted plate',m=>{
    for(const x of [-.4,.4])for(const z of [-.4,.4]){
      m.box(x,.11,z,.78,.04,.78,x===z?p.iron:p.dark,.016);
      bolts(m,x,z,.29);
    }
  });
  iron('hatch','Service hatch',m=>{
    m.box(0,.11,0,1.61,.026,1.61,p.dark,.011);
    m.disc(0,.12,0,.76,.026,p.recess,16,.008);
    ring(m,0,0,.76,.61,.145,p.brass,12);
    m.disc(0,.136,0,.57,.022,p.iron,12,.01);
    for(let i=-2;i<=2;i++)m.box(0,.15,i*.145,.71-.08*Math.abs(i),.01,.055,p.recess,.003);
  });
  iron('duct','Copper duct',m=>{
    for(let i=-2;i<=2;i++){
      m.box(i*.31,.112,0,.26,.035,1.6,i%2?p.rust:p.brass,.015);
      m.box(i*.31,.141,0,.12,.009,1.55,p.earth,.003);
    }
    for(const z of [-.49,.49])m.box(0,.14,z,1.61,.02,.088,p.steel,.008);
  });
  iron('hazard','Furnace vent',m=>{
    for(let i=-5;i<=5;i++)m.box(i*.145,.115,0,.058,.015,1.5,p.ember,0);
    for(let i=-3;i<=3;i++)m.box(0,.126,i*.231,1.62,.034,.17,p.dark,.014);
    for(const a of [-.72,.72])m.box(0,a<0?.151:.154,0,1.96,.014,.09,p.brass,.004,a);
  });
  iron('verdigris','Verdigris plate',m=>{
    m.box(0,.109,0,1.62,.035,1.62,p.sea,.012);
    m.box(0,.128,0,1.1,.023,1.1,p.brass,.01,Math.PI/4);
    m.box(0,.135,0,.96,.022,.96,p.pine,.009,Math.PI/4);
    m.disc(0,.145,0,.22,.015,p.gold,8,.007);
  });
}
