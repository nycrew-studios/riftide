import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { unzipSync, strFromU8 } from 'fflate';

const $=s=>document.querySelector(s);
const archive=Uint8Array.from(atob($('#data').textContent.trim()),c=>c.charCodeAt(0));
const files=unzipSync(archive);
const {assets}=JSON.parse(strFromU8(files['manifest.json']));
const blob=(data,type)=>URL.createObjectURL(new Blob([data],{type}));
$('#pack').href=blob(archive,'application/zip');
$('#fileSize').textContent=(archive.length/1024/1024).toFixed(2)+' MB · ZIP';
const loader=new GLTFLoader();
const thumbs=window.libraryThumbs||{};
const models=new Map();
const labels=['All',...new Set(assets.map(a=>a.category))];
const first=['obsidian_course','overgrowth','hatch','moss_path','keep','parish_brick','teal_cluster','duct','vault_arch','crag','lantern','furnace'];
assets.sort((a,b)=>(first.indexOf(a.id)+1||99)-(first.indexOf(b.id)+1||99));
let filter='All',selected,repeated=false,straight=false,renderer,controls,download;
const scene=new THREE.Scene();
const camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,150);
const group=new THREE.Group();
scene.add(group,new THREE.HemisphereLight(0xe0e9ff,0x8b7692,1.5));
function light(hex,strength,x,y,z){
  const l=new THREE.DirectionalLight(hex,strength);
  l.position.set(x,y,z);
  scene.add(l);
  return l;
}
const key=light(0xfff4ec,1.98,4,8,5);
light(0xb5cbff,1.21,-5,4,0);
light(0xffcf99,1.03,-2,3,-5);
key.castShadow=true;
key.shadow.mapSize.set(1024,1024);
key.shadow.normalBias=.008;
key.shadow.bias=-.00025;
Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.1,far:24});
key.shadow.camera.updateProjectionMatrix();
const plane=new THREE.Mesh(new THREE.PlaneGeometry(80,80),new THREE.ShadowMaterial({opacity:.45}));
plane.rotation.x=-Math.PI*.5;plane.position.y=-.005;plane.receiveShadow=true;
scene.add(plane);
function render(){renderer.render(scene,camera)}
function init(){
  if(renderer)return;
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  controls=new OrbitControls(camera,renderer.domElement);
  controls.enablePan=false;
  controls.maxPolarAngle=1.53;
  controls.maxZoom=4;
  controls.minZoom=.55;
  controls.addEventListener('change',render);
}
async function load(a){
  if(!models.has(a.id)){
    const bytes=files[a.id+'.glb'];
    const model=await loader.parseAsync(bytes.slice().buffer,'');
    const node=model.scene.children[0];
    node.castShadow=true;node.receiveShadow=true;
    models.set(a.id,node);
  }
  return models.get(a.id);
}
function showMesh(a,w,h,repeat,face=false){
  init();
  group.clear();
  const tile=a.category==='Natural terrain'||a.category.endsWith('tiles');
  const copies=repeat?1:0,rows=tile?copies:0;
  for(let x=-copies;x<=copies;x++)for(let z=-rows;z<=rows;z++){
    const obj=models.get(a.id).clone();
    obj.position.set(x*2,0,z*2);
    group.add(obj);
  }
  const bounds=new THREE.Box3().setFromObject(group);
  const center=bounds.getCenter(new THREE.Vector3());
  if(face)camera.position.set(0,tile?1:0,tile?.0001:1);
  else camera.position.set(tile?.52:.82,tile?1.52:.61,1.28);
  camera.position.normalize().multiplyScalar(12).add(center);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const space=bounds.clone().applyMatrix4(camera.matrixWorldInverse);
  const ext=space.getSize(new THREE.Vector3());
  const r=Math.max(ext.y,ext.x*h/w)*(repeat?.63:.598);
  camera.left=-r*w/h;camera.right=r*w/h;camera.top=r;camera.bottom=-r;
  camera.zoom=1;camera.updateProjectionMatrix();
  controls.target.copy(center);
  renderer.setSize(w,h,false);controls.update();render();
}
function refresh(){
  const term=$('input').value.trim().toLowerCase();
  let n=0;
  for(const a of assets){
    const match=(filter==='All'||filter===a.category)&&
      [a.title,a.category,a.id,...a.material_families].join(' ').toLowerCase().includes(term);
    a.card.hidden=!match;
    if(match)n++;
  }
  $('.count').textContent=n+' of '+assets.length+' assets';
  $('#status').hidden=n>0;
  $('#status').textContent='No matching assets. Try another name or category.';
}
function inspect(){
  const box=$('.stage').getBoundingClientRect();
  showMesh(selected,Math.round(box.width*1.65),Math.round(box.height*1.65),repeated,straight);
  $('.stage').prepend(renderer.domElement);
  $('#repeat').textContent=repeated?'Single model':'Repeat';
  $('#face').textContent=straight?'3D':selected.category==='Natural terrain'||selected.category.endsWith('tiles')?'Top':'Front';
}
async function open(a){
  selected=a;
  repeated=false;
  straight=false;
  $('#title').textContent=a.title;
  $('#category').textContent=a.category;
  $('#repeat').hidden=!(a.category.endsWith('tiles')||['Natural terrain','Walls'].includes(a.category));
  $('#details').replaceChildren();
  for(const [term,value] of [['Size',a.measurements.bounds_gltf_xyz_m.map(n=>+n.toFixed(2)).join(' × ')+' m'],
    ['Material',a.material_families[0].replaceAll('_',' ')],['Triangles',a.triangles.toLocaleString('en-US')],
    ['Pivot','Base centre'],['File',a.id+'.glb']]){
    const row=document.createElement('div');row.className='facts';
    const dt=document.createElement('dt');dt.textContent=term;
    const dd=document.createElement('dd');dd.textContent=value;
    row.append(dt,dd);$('#details').append(row);
  }
  if(download)URL.revokeObjectURL(download);
  download=blob(files[a.id+'.glb'],'model/gltf-binary');
  $('#single').href=download;
  $('#single').download=a.id+'.glb';
  await load(a);
  $('dialog').showModal();
  try{inspect()}catch(err){
    $('.stage').innerHTML='<img style="width:100%" alt="Model preview"><p class="hint small">Enable WebGL to rotate</p>';
    $('.stage img').src=thumbs[a.id];
    $('#repeat').hidden=true;$('#reset').hidden=true;$('#face').hidden=true;
  }
}
$('#repeat').onclick=()=>{repeated=!repeated;inspect()};
$('#face').onclick=()=>{straight=!straight;inspect()};
$('#reset').onclick=()=>{repeated=false;straight=false;inspect()};
$('#close').onclick=()=>$('dialog').close();
window.addEventListener('resize',()=>{if($('dialog').open&&renderer)inspect()});
for(const label of labels){
  const btn=document.createElement('button');
  btn.textContent=label;
  const count=document.createElement('span');
  count.textContent=assets.filter(a=>label==='All'||a.category===label).length;
  btn.append(count);
  btn.setAttribute('aria-pressed',String(label===filter));
  btn.onclick=()=>{
    filter=label;
    for(const el of document.querySelectorAll('nav button'))el.setAttribute('aria-pressed',String(el===btn));
    refresh();
  };
  $('nav').append(btn);
}
for(const [i,a] of assets.entries()){
  const card=document.createElement('button');
  card.className='card';
  card.innerHTML='<div class="image"><img alt=""></div><span class="index"></span><span class="expand" aria-hidden="true">↗</span><div class="foot"><div><h3></h3><div class="small"></div></div><span class="chip">GLB</span></div>';
  card.querySelector('.index').textContent=String(i+1).padStart(2,'0');
  card.querySelector('h3').textContent=a.title;
  card.querySelector('.small').textContent=a.category;
  card.onclick=()=>open(a);
  a.card=card;
  $('#grid').append(card);
}
$('input').oninput=refresh;
refresh();
async function preview(){
  for(const a of assets){
    if(!thumbs[a.id]){
      await load(a);
      if($('dialog').open)await new Promise(resolve=>$('dialog').addEventListener('close',resolve,{once:true}));
      showMesh(a,552,380,false);
      thumbs[a.id]=renderer.domElement.toDataURL('image/webp',.93);
    }
    a.card.querySelector('img').src=thumbs[a.id];
  }
  window.libraryThumbs=thumbs;
  document.body.dataset.ready='true';
}
preview().catch(err=>{$('#status').hidden=false;$('#status').textContent=err.message;console.error(err)});
