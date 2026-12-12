import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import './viewer.mjs';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {chromium}=require('playwright');
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({
  headless:true,...(existsSync(chrome)?{executablePath:chrome}:{}),
  args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
});
const html=new URL('../../build/art/library.html',import.meta.url);
const shot=file=>fileURLToPath(new URL(file,html));
const errors=[];
try {
  const page=await browser.newPage({viewport:{width:1440,height:980}});
  page.on('pageerror',err=>{console.error(err.message);errors.push(err.message)});
  page.on('console',msg=>{if(msg.type()==='error'){console.error(msg.text());errors.push(msg.text())}});
  await page.goto(html.href);
  await page.waitForFunction(()=>document.body.dataset.ready==='true',undefined,{timeout:120000});
  const data=await page.evaluate(()=>window.libraryThumbs);
  assert.equal(Object.keys(data).length,42);
  // Bake previews from the GLBs so the gallery opens instantly, including without WebGL.
  const src=readFileSync(html,'utf8').replace('<script id="data"',()=>'<script>window.libraryThumbs='+JSON.stringify(data)+'</script><script id="data"');
  writeFileSync(html,src);
  await page.reload();
  await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
  await page.screenshot({path:shot('library.png')});
  await page.screenshot({path:shot('all-assets.png'),fullPage:true});
  const count=await page.locator('nav button').count();
  for(let i=1;i<count;i++){
    await page.locator('nav button').nth(i).click();
    assert.ok(await page.locator('.card:visible').count()>0);
  }
  await page.locator('nav button').first().click();
  await page.locator('.card').first().click();
  await page.locator('canvas').waitFor();
  await page.screenshot({path:shot('obsidian.png')});
  await page.locator('#face').click();
  await page.screenshot({path:shot('obsidian-top.png')});
  await page.locator('#reset').click();
  await page.locator('#repeat').click();
  await page.screenshot({path:shot('obsidian-repeat.png')});
  await page.keyboard.press('Escape');
  await page.fill('input','moss wall');
  assert.equal(await page.locator('.card:visible').count(),1);
  await page.locator('.card:visible').click();
  await page.locator('#repeat').click();
  await page.locator('canvas').waitFor();
  await page.screenshot({path:shot('wall-preview.png')});
  const download=async(id,expected)=>{
    const [file]=await Promise.all([page.waitForEvent('download'),page.click(id)]);
    assert.equal(file.suggestedFilename(),expected);
    assert.equal(await file.failure(),null);
  };
  await download('#single','overgrowth.glb');
  await page.keyboard.press('Escape');
  await page.fill('input','hatch');
  await page.locator('.card:visible').click();
  await page.locator('#repeat').click();
  await page.screenshot({path:shot('tile-preview.png')});
  await page.locator('#reset').click();
  await page.locator('#close').click();
  await page.fill('input','');
  await download('#pack','Riftide-Torch-Ink.zip');
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:shot('library-mobile.png')});
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  assert.deepEqual(errors,[]);
  console.log('Loaded 42 GLBs. Passed search, category filters, repeat, reset, close, both downloads and mobile width.');
} finally {await browser.close()}
