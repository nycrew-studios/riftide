import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {addBelfry} from '../../web/src/world/hollow/hollowBelfry.ts';
import {addRowboat} from '../../web/src/world/hollow/hollowBoat.ts';
import {GeoBuilder} from '../../web/src/world/hollow/hollowGeo.ts';
import {addIslet} from '../../web/src/world/hollow/hollowIslet.ts';
import {buildOutcrop} from '../../web/src/world/hollow/hollowOutcrop.ts';
import {HOLLOW, makeRng, rgb} from '../../web/src/world/hollow/hollowPalette.ts';
import {addTree} from '../../web/src/world/hollow/hollowProps.ts';
import {createDistanceMask} from '../../web/src/world/hollow/hollowShore.ts';
import {WATER_Y} from '../../web/src/world/hollow/hollowWater.ts';

const $ = q => document.querySelector(q);
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({antialias:true, alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1,1,1,-1,0.1,180);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enablePan = false;
orbit.minZoom = 0.5;
orbit.maxZoom = 6;
const sun = new THREE.DirectionalLight(0xffeedc, 2.45);
sun.position.set(-22,33,17);
sun.castShadow = true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.normalBias = 0.018;
sun.shadow.bias = -0.00015;
Object.assign(sun.shadow.camera,{left:-10,right:10,top:18,bottom:-10,far:80});
sun.shadow.camera.updateProjectionMatrix();
const fill = new THREE.DirectionalLight(0xa9daee, 1.1);
fill.position.set(8,12,-15);
scene.add(sun,fill,new THREE.HemisphereLight(0xd2e5ff,0x8296aa,1.45));
// A cut section of the lake. Clip submerged vertices in this preview only.
const plane = new THREE.Plane(new THREE.Vector3(0,1,0),0.001);
const lake = new GeoBuilder();
const rings = [[0,0,HOLLOW.waterShallow],[0.56,0,'#71afa3'],[0.87,0,'#48948e'],
  [0.979,0,'#377776'],[1,-0.013,'#a6e1cd'],[1,-0.064,'#316463'],[0.975,-0.085,'#254452']];
for (let i=0;i<48;i++) {
  const point = (k,j) => {
    const [r,h] = rings[k], a = j*Math.PI/24;
    const s = k===1 || k===2 ? r+0.049*Math.sin(3*a)+0.028*Math.cos(11*a) : r;
    return [Math.cos(a)*s,h,Math.sin(a)*s];
  };
  for (let k=0;k<rings.length-1;k++) {
    const col = rgb(rings[k][2]).map(v=>v*(1+0.045*Math.sin(i*0.8+k)));
    lake.quad(point(k,i),point(k,i+1),point(k+1,i+1),point(k+1,i),col,0,-0.04,0);
  }
}
const water = new THREE.Mesh(lake.build(),new THREE.MeshLambertMaterial({vertexColors:true}));
water.receiveShadow = true;
// The base belongs to the stage, so the waterline must only clip model materials.
renderer.localClippingEnabled = true;
scene.add(water);
const stone = rgb(HOLLOW.cliff), cap = rgb(HOLLOW.wallTop), green = rgb(HOLLOW.moss);
const models = new Map();
function piece(id, title, note, build) {
  const out = {solid:new GeoBuilder(), foliage:new GeoBuilder(), glow:new GeoBuilder()};
  build(out);
  const root = new THREE.Group();
  root.name = 'Parish_' + id;
  for (const [name, builder] of Object.entries(out)) {
    if (!builder.triangleCount) continue;
    const geometry = builder.build();
    geometry.translate(0,-WATER_Y,0);
    const mesh = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
      vertexColors:true, roughness:0.89, side:name==='foliage'?THREE.DoubleSide:THREE.FrontSide,
    }));
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  const box = new THREE.Box3().setFromObject(root);
  const dimensions = box.getSize(new THREE.Vector3());
  const button = document.createElement('button');
  button.textContent = title;
  button.dataset.pick = id;
  button.onclick = () => choose(id);
  $('#models').append(button);
  const triangles = root.children.reduce((n,m) => n + m.geometry.attributes.position.count/3, 0);
  models.set(id, {root,title,note,button,dimensions,box,triangles});
}
piece('bell','Bell tower','The tower stands on a 5.4 m square foundation. The bell faces the courtyard.', out => addBelfry(out,0,0));
piece('boat','Rowboat','The boat includes its oars, rope and mooring post.', out => {
  addRowboat(out,0,0,0.84);
  out.solid.prism(1.5,-4.4,1.6,0.13,0.11,4.4+WATER_Y+1,6,rgb(HOLLOW.woodDark),rgb(HOLLOW.wood));
});
for (const [id,title,note,angle,size] of [
  ['blossom','Blossom rock','The flowering tree and the rock share one pivot.',1.2,2.65],
  ['column','Ruined column','A broken shaft marks the edge of a sunken building.',2.4,2.2],
  ['moss','Moss ledge','The moss hangs over the edge of the upper shelf.',4.1,3],
]) {
  piece(id,title,note,out => {
    const shore = createDistanceMask(-6,-6,12,12,0.5,4);
    addIslet(out,shore,0,-0.48,0,size,angle,stone,id==='column'?cap:green,id!=='column',angle+0.25);
    if (id==='blossom') addTree(out,makeRng('blossom:parish'),0,-0.48,0,4.8,false);
    if (id==='column') {
      const dark = rgb(HOLLOW.wallDark);
      out.solid.prism(0,-0.48,0,0.62,0.62,0.3,8,dark,dark);
      out.solid.prism(0,-0.18,0,0.5,0.46,2.5,8,rgb(HOLLOW.wallSide),green);
    }
  });
}
piece('shelf','Foundation','Place the straight edge against the wall. The broken edge faces the lake.',out => {
  buildOutcrop(out.solid,0,0,2,1.5,0,1,-4.6,-1,stone,green);
});

let active;
const render = () => renderer.render(scene,camera);
orbit.addEventListener('change',render);
function frame(top = false) {
  orbit.maxPolarAngle = water.visible ? Math.PI*0.48 : Math.PI;
  for (const m of active.root.children) m.material.clippingPlanes = water.visible ? [plane] : [];
  const box = active.box.clone();
  if (water.visible) box.min.y = 0;
  const size = box.getSize(new THREE.Vector3());
  const aspect = stage.clientWidth / stage.clientHeight;
  const span = Math.hypot(size.x, size.z);
  const height = Math.max(span * (water.visible ? 1.34 : 1.1) / aspect, (top ? span : Math.hypot(size.y,span)) * 1.14) / 2;
  Object.assign(camera,{left:-height*aspect,right:height*aspect,top:height,bottom:-height,zoom:1});
  camera.updateProjectionMatrix();
  box.getCenter(orbit.target);
  camera.position.set(...(top ? [0,50,0.01] : [20,active.root.name==='Parish_bell'?14:26,40])).add(orbit.target);
  orbit.update();
  render();
}
function choose(id) {
  if (active) scene.remove(active.root);
  active = models.get(id);
  scene.add(active.root);
  const {title,note,dimensions,triangles} = active;
  water.scale.setScalar(Math.hypot(dimensions.x,dimensions.z)*0.62);
  $('#title').textContent = title;
  $('#note').textContent = note;
  $('#details').textContent = triangles+' triangles · '+dimensions.toArray().map(n=>n.toFixed(2)).join(' × ')+' m';
  for (const m of models.values()) m.button.setAttribute('aria-pressed', String(m===active));
  frame();
}
$('#water').onclick = () => {
  water.visible = !water.visible;
  $('#water').setAttribute('aria-pressed',String(water.visible));
  frame();
};
$('#reset').onclick = () => frame();
$('#top').onclick = () => frame(true);
$('#export').onclick = async () => {
  const model = active.root.clone();
  const bytes = await new GLTFExporter().parseAsync(model,{binary:true,trs:true});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes],{type:'model/gltf-binary'}));
  link.download = model.name+'.glb';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
new ResizeObserver(() => {
  renderer.setSize(stage.clientWidth,stage.clientHeight,false);
  frame();
}).observe(stage);
choose('bell');
