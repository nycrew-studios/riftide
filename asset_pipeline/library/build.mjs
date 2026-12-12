import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Mesh } from './mesh.mjs';
import { materialMap } from './paint.mjs';
import { tiles } from './tiles.mjs';
import { props } from './props.mjs';
import { architecture } from './architecture.mjs';
import './wallMaterial.mjs';

const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {zipSync,strToU8}=require('fflate');
const root=new URL('../../',import.meta.url);
const target='web/public/assets/torch_ink/';
const output=new URL('build/art/',root);
mkdirSync(new URL(target,root),{recursive:true});
mkdirSync(output,{recursive:true});
const assets=[], archive={};
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b};
function emit(id,mesh,family,min,max){
  const pigment=materialMap(mesh,family);
  if(!mesh.uv.every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw Error(id+' invalid UV');
  const n=mesh.positions.length/3;
  const blocks=[],views=[],accessors=[];
  function attribute(array,type,extra={}){
    const bytes=Buffer.from(array.buffer);
    const view=views.length;
    views.push({buffer:0,byteOffset:blocks.reduce((t,b)=>t+b.length,0),byteLength:bytes.length,target:34962});
    blocks.push(bytes);
    accessors.push({bufferView:view,componentType:array instanceof Float32Array?5126:5121,count:n,type,...extra});
    return view;
  }
  const attributes={
    POSITION:attribute(Float32Array.from(mesh.positions),'VEC3',{min,max}),
    NORMAL:attribute(Float32Array.from(mesh.normals),'VEC3'),
    COLOR_0:attribute(Uint8Array.from(mesh.colors),'VEC4',{normalized:true}),
    TEXCOORD_0:attribute(Float32Array.from(mesh.uv),'VEC2'),
  };
  const imgView=views.length;
  views.push({buffer:0,byteOffset:blocks.reduce((t,b)=>t+b.length,0),byteLength:pigment.length});
  const bin=Buffer.concat([...blocks,pigment,Buffer.alloc((4-pigment.length%4)%4)]);
  const metal=family==='iron_dark';
  const doc={asset:{version:'2.0',generator:'Riftide Torch-Ink'},scene:0,scenes:[{nodes:[0]}],
    nodes:[{name:id,mesh:0}],meshes:[{name:id,primitives:[{attributes,material:0}]}],
    materials:[{name:family,extras:{material_family:family},
      pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:metal?.24:0,
        roughnessFactor:metal?.79:family==='crystal_teal'?.35:.88}}],
    textures:[{source:0}],images:[{bufferView:imgView,mimeType:'image/png'}],
    accessors,bufferViews:views,buffers:[{byteLength:bin.length}]};
  const json=Buffer.from(JSON.stringify(doc));
  const head=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  return Buffer.concat([Buffer.from('glTF'),word(2),word(head.length+bin.length+28),word(head.length),
    Buffer.from('JSON'),head,word(bin.length),word(0x004e4942),bin]);
}
function add(id,title,category,family,make){
  if(assets.some(a=>a.id===id))throw Error('Duplicate '+id);
  const m=new Mesh(id);
  make(m);
  const wall=category==='Walls', tile=category.endsWith('tiles')||category==='Natural terrain';
  const pos=m.positions;
  let lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
  function measure(){
    pos.forEach((v,i)=>{
      if(!Number.isFinite(v))throw Error(id+' non-finite coordinate');
      lo[i%3]=Math.min(lo[i%3],Math.fround(v));
      hi[i%3]=Math.max(hi[i%3],Math.fround(v));
    });
  }
  measure();
  // Give every tile the same walk plane, including the highest cobble.
  if(tile) {
    const scale=.16/hi[1];
    for(let i=0;i<pos.length;i+=3){
      pos[i+1]*=scale;
      const n=m.normals;
      n[i+1]/=scale;
      const length=Math.hypot(n[i],n[i+1],n[i+2]);
      for(let j=0;j<3;j++)n[i+j]/=length;
    }
    hi[1]=-Infinity;
    measure();
  }
  if(!tile&&!wall){
    const mid=lo.map((v,i)=>i===1?v:(v+hi[i])/2);
    pos.forEach((v,i)=>pos[i]=v-mid[i%3]);
    lo=lo.map(()=>Infinity); hi=lo.map(x=>-x); measure();
  }
  const size=hi.map((v,i)=>+(v-lo[i]).toFixed(5));
  if(tile&&size.join()!=='2,0.16,2')throw Error(id+' tile '+size);
  if(wall&&size.join()!=='2,3.2,0.8')throw Error(id+' wall '+size);
  if(Math.abs(lo[1])>.00001||pos.length%9||!pos.length||pos.length/9>3200)throw Error(id+' invalid geometry');
  const glb=emit(id,m,family,lo,hi);
  const file=id+'.glb';
  archive[file]=glb;
  const entry={id,title,category,route:'hades_prop',web_out:target+file,material_families:[family],
    license_status:'original_procedural_internal',lod0_ceiling:3200,triangles:pos.length/9,
    max_primitives:1,dimensions_m:[size[0],size[2],size[1]],
    measurements:{space:'world_meters',pivot:'ground_center_y0',pivot_min_y_m:0,pivot_tolerance_m:.001,
      bounds_gltf_xyz_m:size,bounds_tolerance_pct:.1}};
  assets.push(entry);
}
for(const build of [tiles,architecture,props])build(add);
const manifest=JSON.stringify({version:'1.0',biome:'torch_ink',assets},null,2)+'\n';
for(const [name,file] of Object.entries(archive))writeFileSync(new URL(target+name,root),file);
writeFileSync(new URL('manifest.json',import.meta.url),manifest);
archive['manifest.json']=strToU8(manifest);
archive['README.md']=readFileSync(new URL('README.md',import.meta.url));
for (const name of ['torch_ink_wall_albedo.png','torch_ink_wall_bump.png']) {
  archive['textures/'+name]=readFileSync(new URL('web/public/textures/'+name,root));
}
const zip=zipSync(archive,{level:7,mtime:new Date('2020-01-01T00:00:00Z')});
writeFileSync(new URL('Riftide-Torch-Ink.zip',output),zip);
console.log('Exported',assets.length,'GLBs at',fileURLToPath(new URL(target,root)), 'max triangles',Math.max(...assets.map(a=>a.triangles)));
