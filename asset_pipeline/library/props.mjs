import { palette as p, circle } from './mesh.mjs';

function cluster(m,col,tip){
  m.rock(0,0,0,.68,.26,p.dark);
  for(const [x,z,r,h] of [[0,0,.21,1.52],[-.28,.07,.15,.86],[.27,-.05,.163,1.04],[.06,.24,.15,.67],[-.05,-.27,.14,.78]]){
    m.shard(x,.1,z,r,h,x*.86+.08,z*.97,col);
    m.rock(x*1.61,.03,z*1.55,.162,.21,tip);
  }
}
export function props(add){
  const prop=(id,name,family,fn)=>add(id,name,'Props',family,fn);
  prop('teal_cluster','Rift quartz','crystal_teal',m=>cluster(m,p.teal,p.sea));
  prop('cinder_cluster','Cinder quartz','lantern_amber',m=>cluster(m,p.ember,p.coal));
  prop('crag','Mossy crag','stone_moss',m=>{
    for(const [x,z,r,h] of [[.23,-.11,.72,1.12],[-.46,.04,.49,.67],[.12,.43,.45,.4],[-.44,.39,.31,.32]]){
      m.rock(x,0,z,r,h,p.slate);
      m.rock(x+.04,h*.84,z,r*.66,h*.2,p.moss);
    }
  });
  prop('stone_fan','Basalt outcrop','stone_ruin',m=>{
    for(let i=0;i<8;i++){
      const a=i*2.4,r=.16+i*.088;
      m.disc(r*Math.cos(a),0,r*Math.sin(a),.32,1.8-i*.19,i%2?p.slate:p.iron,6,.043);
    }
  });
  prop('bracken','Cave fern','stone_moss',m=>{
    m.rock(0,0,0,.29,.19,p.pine);
    for(let i=0;i<17;i++){
      const a=i*2.4,h=.43+m.rand()*.39;
      const r=.42+m.rand()*.31;
      const pt=(t,w,y)=>[t*r*Math.cos(a)-w*Math.sin(a),y,t*r*Math.sin(a)+w*Math.cos(a)];
      const leaf=(t,y,w)=>[pt(t,w,y),pt(t,0,y+.02),pt(t,-w,y),pt(t,0,y-.02)];
      m.rings([leaf(.08,.05,.021),leaf(.52,h*.82,.087),[pt(1,0,h*.7)]],i%3?p.moss:p.fern,[.67,1.14],.24);
    }
  });
  prop('fungus','Bell mushrooms','stone_moss',m=>{
    m.rock(0,0,0,.54,.18,p.pine);
    for(const [x,z,h] of [[-.13,-.07,.74],[.19,.07,.46],[-.24,.21,.32],[.09,-.24,.37]]){
      m.disc(x,.07,z,h*.1,h,p.rim,6,.007);
      const cap=(r,t)=>circle(r*h,8).map(([u,v])=>[x+u,.07+h*t,z+v]);
      m.rings([cap(.39,.92),cap(.42,1),cap(.26,1.25),cap(.11,1.32)],p.teal,[.52,1.03,1.3,1.12],.16);
    }
  });
  prop('lantern','Amber lantern','lantern_amber',m=>{
    m.disc(0,0,0,.37,.15,p.dark,8,.028);
    m.disc(0,.13,0,.31,.10,p.brass);
    m.disc(0,.22,0,.288,.58,p.ember);
    for(const [x,z] of circle(.3,6))m.box(x,.19,z,.05,.64,.05,p.dark,.008);
    m.disc(0,.76,0,.34,.09,p.brass);
    m.rings([circle(.4).map(([x,z])=>[x,.84,z]),circle(.14).map(([x,z])=>[x,1.08,z])],p.iron,[1.05,1],.3);
    m.disc(0,1.07,0,.11,.14,p.brass);
  });
  prop('urn','Bronze urn','iron_dark',m=>{
    const levels=[[.28,0],[.31,.09],[.24,.18],[.47,.63],[.48,.81],[.27,1],[.27,1.13]];
    m.rings(levels.map(([r,y])=>circle(r,12).map(([x,z])=>[x,y,z])),p.sea,[.65,.92,.87,1,1.12,1,1],.19);
    for (const [r,y] of [[.33,.045],[.488,.6],[.497,.78],[.33,1.09]])m.disc(0,y,0,r,.063,p.brass,12,.015);
    m.disc(0,1.14,0,.23,.015,p.recess,12,.003);
  });
  prop('stores','Supply crate','wood_planks',m=>{
    m.box(0,0,0,1.08,.99,1.08,p.earth,.03);
    for(let i=-2;i<=2;i++)m.box(i*.204,.956,0,.194,.078,1.04,i%2?p.wood:p.earth,.012);
    for(const s of [-1,1]){
      for(let j=0;j<5;j++){
        m.box(0,.19*j+.024,s*.533,1,.18,.055,p.wood,.009);
        m.box(s*.533,.19*j+.024,0,.055,.18,1,p.wood,.009);
      }
      for(const t of [-1,1])m.box(.514*s,0,.514*t,.128,1.07,.128,p.dark,.02);
      for(const y of [.02,.9]){
        m.box(0,y,s*.54,1.16,.14,.095,p.bark,.015);
        m.box(s*.54,y,0,.095,.14,1.16,p.bark,.015);
      }
      const start=m.positions.length;
      m.box(0,.45,s*.56,1.10,.098,.069,p.bark,.01);
      m.roll(start,0,.50,.697);
    }
  });
  prop('keg','Ironbound keg','wood_planks',m=>{
    const rings=[[.39,.0],[.46,.20],[.50,.60],[.46,.98],[.39,1.18]];
    m.rings(rings.map(([r,y])=>circle(r,12).map(([x,z])=>[x,y,z])),p.wood,[.77,.88,1,1.1,1],.34);
    for(const [y,r] of [[.04,.44],[.22,.491],[.88,.494],[1.07,.446]])m.disc(0,y,0,r,.091,p.dark,12,.012);
    m.disc(0,1.168,0,.401,.03,p.bark,12,.011);
    m.disc(0,1.18,0,.36,.022,p.wood,12,.009);
    m.disc(.18,1.198,0,.063,.027,p.brass);
  });
}
