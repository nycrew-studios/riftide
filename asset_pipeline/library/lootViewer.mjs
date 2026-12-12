import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { buildInteractables } from '../../web/src/world/interactables.ts';
import { lootPaint } from '../../web/src/world/lootPaint.ts';
import { lootSatchel } from '../../web/src/world/lootArt.ts';

const $ = q => document.querySelector(q);
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(33, 1, 0.01, 15);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enablePan = false;
orbit.maxPolarAngle = Math.PI * 0.495;
orbit.minDistance = 0.65;
orbit.maxDistance = 6;
const sun = new THREE.DirectionalLight(0xffecd2, 2.45);
sun.position.set(-2.8, 4.2, 2.4);
sun.castShadow = true;
Object.assign(sun.shadow.camera, {left:-1.3,right:1.3,top:1.3,bottom:-1.3});
sun.shadow.mapSize.set(1024,1024);
sun.shadow.normalBias = 0.006;
const fill = new THREE.DirectionalLight(0xbad2ff,1.55);
fill.position.set(2,1,-3);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(20,20),new THREE.ShadowMaterial({opacity:.39}));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground,sun,fill,new THREE.HemisphereLight(0xfff2df,0xc6b4cc,1.72));
const render = () => renderer.render(scene, camera);
orbit.addEventListener('change', render);

const paint = lootPaint(LOOT_PNG, render);
const kinds = ['common','rare','vault'];
const chests = buildInteractables({chests:kinds.map(rarity=>({rarity,x:0,z:0,yawDeg:0})),seams:[]},{id:'chiaroscuro'});
const models = new Map();
function piece(geometry, name, tint = new THREE.Color(0xffffff), metalness = 0.32) {
  // Flatten the instance stain for GLB viewers that do not support instancing.
  const geo = geometry.clone(), colors = geo.getAttribute('color');
  for (let i=0;i<colors.count;i++) {
    colors.setXYZ(i, Math.min(1,colors.getX(i)*tint.r),Math.min(1,colors.getY(i)*tint.g),Math.min(1,colors.getZ(i)*tint.b));
  }
  const mesh = new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,map:paint,roughness:0.72,metalness}));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}
for (const [i, name] of kinds.entries()) {
  const group = new THREE.Group();
  const tint = new THREE.Color();
  chests.chestBaseMesh.getColorAt(i,tint);
  const body = piece(chests.chestBaseMesh.geometry,'Body',tint);
  chests.chestLidMesh.getColorAt(i,tint);
  const lid = piece(chests.chestLidMesh.geometry,'Lid',tint);
  const transform = new THREE.Matrix4();
  chests.chestLidMesh.getMatrixAt(i,transform);
  lid.position.setFromMatrixPosition(transform);
  group.add(body,lid);
  models.set(name,group);
}
chests.dispose();
const pouch = new THREE.Group();
pouch.add(piece(lootSatchel(),'Satchel',undefined,0.06));
models.set('satchel',pouch);
let active, kind;
function reset(){
  const scale = kind === 'satchel' ? 0.51 : 1;
  orbit.target.set(0,0.39*scale,0);
  camera.position.set(1.2*scale,1.45*scale,2.45*scale);
  orbit.update();
  render();
}
function open(){
  const angle = Number($('#angle').value);
  $('output').value = angle + '%';
  if (kind !== 'satchel') active.getObjectByName('Lid').rotation.x = -1.18 * angle / 100;
  render();
}
function choose(id){
  if (active) scene.remove(active);
  kind=id;
  active=models.get(id);
  active.name='Riftide_'+id;
  scene.add(active);
  for (const b of document.querySelectorAll('[data-pick]')) b.setAttribute('aria-pressed',String(b.dataset.pick===id));
  $('#title').textContent = ({common:'Supply chest',rare:'Strongbox',vault:'Vault chest',satchel:'Loot satchel'})[id];
  $('#hinge').hidden = id === 'satchel';
  $('#note').textContent = id==='satchel' ? 'The pivot sits on the ground. The pickup ring stays in the game.' : 'The lid rotates around its rear hinge. The download keeps the selected angle.';
  $('#details').textContent=active.children.reduce((s,m)=>s+m.geometry.attributes.position.count/3,0)+' triangles';
  reset();
  open();
}
$('#angle').oninput=open;
$('#reset').onclick=reset;
for(const b of document.querySelectorAll('[data-pick]')) b.onclick=()=>choose(b.dataset.pick);
$('#export').onclick=async()=>{
  const model=active.clone();
  const bytes=await new GLTFExporter().parseAsync(model,{binary:true,trs:true});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'}));
  link.download=model.name+'.glb';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
new ResizeObserver(()=>{
  renderer.setSize(stage.clientWidth,stage.clientHeight,false);
  camera.aspect=stage.clientWidth/stage.clientHeight;
  camera.updateProjectionMatrix();
  render();
}).observe(stage);
choose('common');
