import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {buildSync}=require('esbuild');
const read=name=>readFileSync(new URL(name,import.meta.url));
const result=buildSync({
  entryPoints:[fileURLToPath(new URL('gallery.mjs',import.meta.url))],
  nodePaths:[fileURLToPath(new URL('../../web/node_modules/',import.meta.url))],
  write:false,platform:'browser',format:'iife',bundle:true,minify:true,legalComments:'inline',
});
const out=new URL('../../build/art/library.html',import.meta.url);
const html=read('gallery.html').toString()
  .replace('/*BUNDLE*/',()=>result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'))
  .replace('B64ZIP',()=>read('../../build/art/Riftide-Torch-Ink.zip').toString('base64'))
  .replace('MARKWEBP',()=>read('../../web/public/ui/emblem.webp').toString('base64'))
  .replace(/FONT\(([^)]+)\)/g,(_,font)=>read('../../web/public/fonts/'+font+'.woff2').toString('base64'));
writeFileSync(out,html);
console.log('Offline library',fileURLToPath(out),html.length);
