import {createRequire} from 'node:module';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const path = name => new URL(name, import.meta.url);
const require = createRequire(path('../../web/package.json'));
const {buildSync} = require('esbuild');
const bundle = buildSync({
  entryPoints:[fileURLToPath(path('lootViewer.mjs'))],
  nodePaths:[fileURLToPath(path('../../web/node_modules/'))],
  define: { LOOT_PNG: JSON.stringify('data:image/png;base64,'+readFileSync(path('../../web/public/textures/torch_ink_loot.png')).toString('base64')) },
  write:false, platform:'browser', format:'iife', bundle:true, minify:true, legalComments:'inline',
});
const font = name => readFileSync(path('../../web/public/fonts/'+name+'.woff2')).toString('base64');
const html = `<!doctype html><html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Riftide · Field gear</title>
<style>
@font-face{font-family:Barlow;src:url(data:font/woff2;base64,${font('barlow-latin-500-normal')})}
@font-face{font-family:Shoulders;src:url(data:font/woff2;base64,${font('big-shoulders-display-latin-800-normal')})}
*{box-sizing:border-box}body{margin:0 auto;width:min(1380px,92%);background:#101116;color:#f1e8d6;font:17px/1.4 Barlow,sans-serif}
header,nav,footer,.row{display:flex;align-items:center;flex-wrap:wrap;gap:14px}header,footer{justify-content:space-between}
header{padding:22px 0;border-bottom:1px solid #383942}a{color:#ebbb73;text-underline-offset:4px}
strong,h1{font:30px/1 Shoulders,sans-serif;text-transform:uppercase;letter-spacing:.04em}
h1{font-size:clamp(40px,5vw,64px);margin:0;letter-spacing:.01em}main{display:grid;grid-template-columns:1fr 352px;gap:4%;margin:32px auto}
aside{align-self:center}#stage{background:radial-gradient(ellipse at 50% 65%,#363545,#1b1b23 70%);position:relative;border:1px solid #383942;height:clamp(390px,68vh,740px)}
canvas{display:block;width:100%;height:100%;touch-action:none}button{cursor:pointer;color:inherit;background:#23232e;border:1px solid #50505b;padding:9px 15px;min-height:44px;font:inherit}
button:hover,button[aria-pressed=true]{border-color:#ebbb73;color:#ffda9f}button[aria-pressed=true]{background:#3a3027}
button:focus-visible,canvas:focus-visible{outline:2px solid #68deca;outline-offset:2px}
#reset{position:absolute;bottom:15px;right:15px}p,footer{color:#b8b6c4}small{display:block;color:#ebbb73;font:13px monospace;text-transform:uppercase;letter-spacing:1px;margin-bottom:12px}
.row{gap:6px;margin:18px 0}label{display:block}input{width:100%;accent-color:#ebbb73;margin:14px 0 20px}
#export{width:100%;background:#ebbb73;color:#151319;border-color:#ebbb73;font-weight:bold}
footer{border-top:1px solid #383942;padding:18px 0;font-size:15px}
@media(max-width:880px){main{grid-template-columns:1fr;gap:20px;margin:18px auto}#stage{height:clamp(285px,46vh,480px)}aside{max-width:540px}header{padding:15px 0}.row{margin:12px 0}aside p{margin:8px 0}}
</style>
<header><strong>Riftide</strong><nav><a href="library.html">Environment library</a><a href="field.html">In the raid</a></nav></header>
<main><div id="stage"><button id="reset">Reset view</button></div>
<aside><small>Torch-Ink / Field gear</small><h1 id="title"></h1>
<p>Drag to rotate. Use the wheel or pinch to zoom.</p>
<div class="row" aria-label="Model"><button data-pick="common">Common</button><button data-pick="rare">Rare</button><button data-pick="vault">Vault</button><button data-pick="satchel">Satchel</button></div>
<label id="hinge">Lid opening <output for="angle">0%</output><input id="angle" type="range" min="0" max="100" value="0"></label>
<small id="details"></small><button id="export">Download GLB</button>
<p id="note"></p></aside></main>
<footer>Runtime geometry · Metres · Y up</footer>
<script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></html>`;
mkdirSync(path('../../build/art/'),{recursive:true});
writeFileSync(path('../../build/art/field-gear.html'),html);
