// Capture the actual world renderer without the HUD. Only the local capture server has this camera.
// Run from web with node tools/captureMapViews.mjs <output folder> [map ID ...].
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, '../build/art/map-views'));
fs.mkdirSync(out, {recursive:true});

// Target X, Z. Camera offset X, Y, Z. Vertical field of view and aim height.
const shots = {
  citadel_grounds: [0,0,-8,8,12,42,0.8],
  sunken_vault: [2,-15,5,6,7,44,1],
  rupture_camp: [0,1,0,5,11,44,1],
  rupture_valley: [47,-47,-9,9,10,43,1],
  rupture_reaches: [6,-54,-5,6,8,43,1],
  frostveil: [3,99,-6,10,11,43,1],
  obsidian_citadel: [52,-52,-3,7,14,42,1],
  citadel_grounds_2: [0,-21,12,14,18,41,3],
  summoners_rift: [-23,-23,-13,12,15,43,1],
};
const names = process.argv.length>3 ? process.argv.slice(3) : Object.keys(shots);
const sceneShot = `
  window.captureMapView = ([x,z,dx,y,dz,fov,h]) => {
    manualStepMode = true;
    fog.setTorchFog(false);
    fog.setWallLosOcclusion(false);
    mapWorld.losOcclusion?.setEnabled(false);
    camLook.set(x,0,z);
    renderFrame(1/60);
    camera.position.set(x+dx,y,z+dz);
    camera.fov = fov;
    camera.lookAt(x,h,z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (mapWorld.activeMapId === 'frostveil') {
      mapWorld.dungeon.update(0, elapsed, cachedSeams, undefined, {x, z}, camera);
    }
    sun.position.set(x+air.sunPos[0],air.sunPos[1],z+air.sunPos[2]);
    sun.target.position.set(x,0,z);
    sun.target.updateMatrixWorld();
    if(scene.fog) {
      scene.fog.near = Math.max(scene.fog.near,Math.hypot(dx,y,dz)-1);
      scene.fog.far = Math.max(scene.fog.far,scene.fog.near+38);
    }
    renderer.toneMappingExposure = air.exposure * (air.torchFog ? 1.36 : 1.04);
    postFx ? postFx.render() : renderer.render(scene,camera);
    return [mapWorld.activeMapId,renderer.domElement.toDataURL('image/webp',.9)];
  };
`;
const server=await createServer({root, configFile:false, cacheDir:path.join(root,"../build/art/vite-map-cache"), server:{host:'127.0.0.1',port:0, hmr:false},
 plugins:[{name:'riftide-capture',enforce:'pre',transform(src,id) {
   if (!id.endsWith('/src/main.ts')) return;
   const pos=src.lastIndexOf('requestAnimationFrame(loop);');
   if(pos<0)throw Error('Cannot locate bootstrap loop');
   return src.slice(0,pos)+sceneShot+src.slice(pos);
 }}]});
await server.listen();
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM||undefined,
 args:process.platform==='win32'?['--use-gl=angle','--use-angle=d3d11']:['--enable-unsafe-swiftshader']});
try{
 for(const id of names) {
   if(!Object.hasOwn(shots,id))throw Error('Unknown map '+id);
   const page=await browser.newPage({viewport:{width:1600,height:900}});
   try {
     page.on('pageerror',e=>console.error(e.message.slice(0,180)));
     const failed=[];
     page.on('response',r=>{if(r.status()>=400)failed.push(r.status()+' '+r.url().slice(-100))});
     await page.goto(server.resolvedUrls.local[0]+'?map='+id+'&models=base');
     await page.waitForFunction(()=>!!window.captureMapView,undefined,{timeout:90000});
     await page.waitForLoadState('networkidle');
     if (failed.length) throw Error('Missing map resources: '+failed.join(', '));
     const [active,image]=await page.evaluate(p=>window.captureMapView(p),shots[id]);
     if(active!==id||!image.startsWith('data:image/webp;'))throw Error('Expected '+id+', got '+active);
     const dest=path.join(out,id+'.webp');
     fs.writeFileSync(dest,Buffer.from(image.split(',')[1],'base64'));
     console.log(path.basename(dest),fs.statSync(dest).size);
   } finally { await page.close() }
 }
} finally { await browser.close(); await server.close() }
