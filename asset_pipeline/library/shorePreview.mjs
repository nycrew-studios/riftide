import {createRequire} from 'node:module';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const path = name => new URL(name, import.meta.url);
const require = createRequire(path('../../web/package.json'));
const {buildSync} = require('esbuild');
const bundle = buildSync({
  entryPoints:[fileURLToPath(path('shoreViewer.mjs'))],
  nodePaths:[fileURLToPath(path('../../web/node_modules/'))],
  write:false, platform:'browser', format:'iife', bundle:true, minify:true, legalComments:'inline',
});
const font = name => readFileSync(path('../../web/public/fonts/'+name+'.woff2')).toString('base64');
const html = `<!doctype html><html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Riftide · Parish workshop</title>
<style>
@font-face{font-family:Barlow;src:url(data:font/woff2;base64,${font('barlow-latin-500-normal')})}
@font-face{font-family:Shoulders;src:url(data:font/woff2;base64,${font('big-shoulders-display-latin-800-normal')})}
*{box-sizing:border-box}body{margin:0 auto;width:min(1450px,93%);background:#101116;color:#f1e8d6;font:17px/1.4 Barlow,sans-serif}
header,nav,footer,.views{display:flex;align-items:center;flex-wrap:wrap;gap:14px}
header,footer{justify-content:space-between;padding:20px 0;border-bottom:1px solid #383942}
a{color:#ebbb73;text-underline-offset:4px}strong,h1{font:30px/1 Shoulders,sans-serif;text-transform:uppercase;letter-spacing:.04em}
h1{font-size:clamp(40px,5vw,62px);margin:0;letter-spacing:.01em}
main{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:4%;margin:30px 0}
aside{align-self:center}#stage{position:relative;background:radial-gradient(ellipse at 50% 60%,#37434d,#191b23 76%);border:1px solid #383942;height:clamp(450px,72vh,840px)}
canvas{display:block;width:100%;height:100%;touch-action:none}
button{cursor:pointer;color:inherit;background:#23232e;border:1px solid #50505b;padding:9px 13px;min-height:44px;font:inherit}
button:hover,button[aria-pressed=true]{border-color:#ebbb73;color:#ffda9f}button[aria-pressed=true]{background:#3a3027}
button:focus-visible,canvas:focus-visible{outline:2px solid #68deca;outline-offset:2px}
.views{position:absolute;bottom:14px;right:14px;gap:6px}p,footer{color:#c8c6d4}
small{display:block;color:#ebbb73;font:13px monospace;text-transform:uppercase;letter-spacing:1px;margin:12px 0}
#models{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:18px 0}
#export{width:100%;background:#ebbb73;color:#151319;border-color:#ebbb73;font-weight:bold}
footer{border-top:1px solid #383942;border-bottom:none;font-size:15px}
@media(max-width:900px){main{grid-template-columns:1fr;gap:12px;margin:14px auto}#stage{height:clamp(330px,55vh,480px)}header{padding:12px 0}aside p{margin:8px 0}#models{margin:10px 0}.views{right:8px;bottom:8px}button{font-size:15px}}
</style>
<header><strong>Riftide</strong><nav><a href="library.html">Environment library</a><a href="shore.html">Compare raids</a><a href="review.html">All scenes</a></nav></header>
<main><div id="stage"><div class="views"><button id="water" aria-pressed="true">Water</button><button id="top">From above</button><button id="reset">Reset</button></div></div>
<aside><small>The Drowned Parish &nbsp; / &nbsp; 3D library</small><h1 id="title"></h1>
<p>Drag to turn the model. Pinch or use the wheel to zoom. Hide the water to see the base.</p>
<div id="models" aria-label="Models"></div>
<small id="details"></small><button id="export">Download GLB</button>
<p id="note"></p></aside></main>
<footer><span>Metres · Y up · Waterline at 0 m</span><span>Exports include the model and its vertex colors.</span></footer>
<script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></html>`;
mkdirSync(path('../../build/art/'),{recursive:true});
writeFileSync(path('../../build/art/shore-library.html'),html);
