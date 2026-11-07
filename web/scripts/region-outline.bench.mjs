/** M1 paired whole-frame benchmark. See spec/rendering/region-webgpu.md for the command and acceptance gate.
 * Defaults: 7 rounds, 240 frames/backend/round, 60-frame blocks, complete-cycle warmup >=3 seconds/backend.
 * Each ABBA/BAAB quartet matches the same poses. Timestamp intervals may overlap on Metal: never add them.
 * PASSES=1 splits passes (diagnostic overhead); TRANSIENT=0 / FILL=direct are cost ablations, not acceptance.
 * SMOKE=1 is a small SwiftShader control-flow check only. It cannot satisfy the speed gate.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gpuLaunch } from './gpu-browser.mjs';
import { measure } from './region-bench-measure.mjs';
import { stats,summarize } from './region-bench-stats.mjs';
const [input,...requested]=process.argv.slice(2);
if(!input)throw Error('Usage: node web/scripts/region-outline.bench.mjs <document.json | directory> [pages...]');
const smoke=process.env.SMOKE==='1',rounds=Number(process.env.ROUNDS??(smoke?1:7)),poses=Number(process.env.POSES??(smoke?2:60));
const block=Number(process.env.BLOCK_FRAMES??poses),frames=Number(process.env.FRAMES??(smoke?4:240));
if(![rounds,poses,block,frames].every(x=>Number.isSafeInteger(x)&&x>0)||block%poses||frames%(2*block))throw Error('BLOCK_FRAMES must contain complete POSES cycles; FRAMES must be divisible by 2*BLOCK_FRAMES');
const warmupMs=Number(process.env.WARMUP_MS??(smoke?0:3000));
const dir=input.endsWith('.json')?null:input,document=dir?null:JSON.parse(fs.readFileSync(input,'utf8'));
const bundle=document?fs.readFileSync(path.resolve(import.meta.dirname,'../../cavitas/studio/assets/cavitas-ui.html'),'utf8'):null;
const names=requested.length?requested:['regions-none.html','regions-edges.html','channels-none.html','channels-edges.html'];
const server=http.createServer((req,res)=>{
 if(req.url==='/favicon.ico'){res.writeHead(204);res.end();return;}
 if(document){
  const [mode,outline]=req.url.slice(1).replace(/\.html$/,'').split('-');
  if(!['regions','channels'].includes(mode)||!['none','edges'].includes(outline)){res.writeHead(404);res.end();return;}
  const scene={...document,style:{...document.style,cavityMode:mode,regionOutline:outline,panelOpen:false,showChrome:false}};
  res.setHeader('content-type','text/html');res.end(bundle.replace('<head>',`<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g,'\\u003c')};</script>`));return;
 }
 const file=path.join(dir,decodeURIComponent(req.url.split('?')[0]));
 if(!fs.existsSync(file)){res.writeHead(404);res.end();return;}
 res.setHeader('content-type','text/html');fs.createReadStream(file).pipe(res);
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
let browser;const blocks=[],warmups=[],summary=[],probes=[],diagnostics=[];
const metadata={commit:execFileSync('git',['rev-parse','HEAD'],{cwd:import.meta.dirname,encoding:'utf8'}).trim(),
 dirty:!!execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:import.meta.dirname,encoding:'utf8'}).trim(),
 node:process.version,platform:process.platform,host:os.hostname(),started:new Date().toISOString(),smoke,
 rounds,frames,poses,block,warmupMs,stageProbes:process.env.PROBES==='1',diagnosticPasses:process.env.PASSES==='1',transient:process.env.TRANSIENT!=='0',fill:process.env.FILL??'cached',
 inputSha256:createHash('sha256').update(document?fs.readFileSync(input):names.map(name=>fs.readFileSync(path.join(dir,name))).reduce((a,b)=>Buffer.concat([a,b]),Buffer.alloc(0))).digest('hex'),
 bundleSha256:bundle?createHash('sha256').update(bundle).digest('hex'):null,
 timing:'GL fence / GPU queue completion, without per-frame timing readbacks; separate GPU intervals are nonadditive',adapters:{}};
function save(){if(process.env.OUTPUT)fs.writeFileSync(process.env.OUTPUT,JSON.stringify({metadata,warmups,blocks,summary,probes,diagnostics},null,2));}
try {
 browser=await chromium.launch(smoke?gpuLaunch():{
  executablePath:process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,
  args:(process.env.CHROME_ARGS??'--use-angle=metal --enable-gpu --ignore-gpu-blocklist --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling').split(/\s+/).filter(Boolean),
 });metadata.browser=browser.version();
 const context=await browser.newContext({viewport:smoke?{width:240,height:150}:{width:1440,height:900},deviceScaleFactor:smoke?1:2});
 for(const name of names){
  const pages={};const errors=[];
  try {
   for(const backend of ['webgl','webgpu']){
    const page=pages[backend]=await context.newPage();
    page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.addInitScript(({backend,passes,transient,direct,probe})=>{
     window.__benchContextEvents=[];
     addEventListener('webglcontextlost',()=>window.__benchContextEvents.push('lost'),true);
     addEventListener('webglcontextrestored',()=>window.__benchContextEvents.push('restored'),true);
     if(globalThis.GPUCanvasContext){
      const configure=GPUCanvasContext.prototype.configure;
      GPUCanvasContext.prototype.configure=function(desc){
       if(this.canvas?.dataset?.backend==='webgpu'){
        window.__benchDevice=desc.device;
        desc.device.lost.then(info=>window.__benchContextEvents.push('gpu:'+info.reason));
        const queue=desc.device.queue,upload=queue.writeTexture.bind(queue);
        queue.writeTexture=(destination,data,...rest)=>{
         if(destination.texture.label.startsWith('surface '))window.__benchFieldUploaded=(window.__benchFieldUploaded??0)+data.byteLength;
         return upload(destination,data,...rest);
        };
       }
       return configure.call(this,desc);
      };
     }
     window.__CAVITAS_CULL__=!probe;window.__CAVITAS_RENDERER__=backend;window.__CAVITAS_REGION_PASSES__=passes;window.__CAVITAS_TRANSIENT__=transient;window.__CAVITAS_SURFACE_DIRECT__=direct;
    },{backend,passes:metadata.diagnosticPasses,transient:metadata.transient,direct:metadata.fill==='direct',probe:metadata.stageProbes});
    await page.goto(`http://127.0.0.1:${server.address().port}/${name}`);
    await page.waitForFunction(backend=>window.cavitas?.renderer?.()&&window.cavitas.renderedBy().backend===backend,backend,{timeout:30000});
    const adapter=await page.evaluate(async()=>{const a=await navigator.gpu.requestAdapter(),i=a?.info;return {vendor:i?.vendor,architecture:i?.architecture,description:i?.description,fallback:i?.isFallbackAdapter};});
    metadata.adapters[backend]=adapter;
    if(!smoke&&(adapter.vendor!=='apple'||!adapter.architecture?.includes('metal')))throw Error(`Expected Apple Metal: ${JSON.stringify(adapter)}`);
    await page.evaluate(async()=>{window.cavitas.setCamera({angles:[20,30,0],offset:[0,0,0],zoom:1.6});await window.cavitas.settled();});
    await page.bringToFront();const result=await page.evaluate(measure,{backend,count:2*poses,poses,warmupMs});
    warmups.push({name,backend,frames:result.elapsed.length,totalMs:result.elapsed.reduce((a,b)=>a+b,0),stats:stats(result.elapsed)});
    const expected=smoke?[240,150]:[2880,1800];if(String(result.buffer)!==String(expected))throw Error(`Expected ${expected} buffer, got ${result.buffer}`);
   }
   for(let round=0;round<rounds;round++)for(let cycle=0;cycle<frames/(2*block);cycle++){
    const order=(round+cycle)%2?['webgpu','webgl','webgl','webgpu']:['webgl','webgpu','webgpu','webgl'];
    for(let arm=0;arm<4;arm++){
     const backend=order[arm],page=pages[backend];await page.bringToFront();
     const result=await page.evaluate(measure,{backend,count:block,poses});
     if(errors.length)throw Error(errors.join('\n'));
     const row={name,round,cycle,arm,backend,...result};blocks.push(row);
     console.log(JSON.stringify({name,round,cycle,arm,backend,elapsed:stats(result.elapsed),passes:Object.fromEntries(Object.entries(result.intervals).map(([key,v])=>[key,stats(v)])),uploaded:Math.max(0,...result.uploaded),bytes:result.bytes}));save();
    }
   }
   const report=summarize(blocks.filter(b=>b.name===name),rounds);
   if(smoke||metadata.diagnosticPasses||metadata.stageProbes||metadata.fill!=='cached'||!metadata.transient)for(const row of report)row.verdict='diagnostic-only';
   summary.push(...report);console.log(JSON.stringify({summary:report}));save();
   await pages.webgpu.bringToFront();
   const timed=await pages.webgpu.evaluate(measure,{backend:'webgpu',count:2*poses,poses,timestamps:true});
   diagnostics.push({name,kind:'separate timestamp cycle after acceptance blocks',...timed});
   console.log(JSON.stringify({intervals:name,passes:Object.fromEntries(Object.entries(timed.intervals).map(([key,v])=>[key,stats(v)]))}));save();
   if(metadata.stageProbes)for(const backend of ['webgl','webgpu']){
    const page=pages[backend];await page.bringToFront();
    await page.evaluate(()=>window.cavitas.renderer().subject.traverse(o=>{
     if(o.material?.userData.region||o.material?.userData.regionEdge||o.renderOrder===29)o.visible=false;
    }));
    await page.evaluate(measure,{backend,count:2*poses,poses,warmupMs});
    const result=await page.evaluate(measure,{backend,count:2*block,poses,probe:true});
    if(errors.length)throw Error(errors.join('\n'));
    probes.push({name,backend,kind:'non-volume scene + resolve, volume consumers disabled',...result});
    console.log(JSON.stringify({probe:name,backend,elapsed:stats(result.elapsed),bytes:result.bytes}));save();
   }
  } finally {for(const page of Object.values(pages))await page.close();}
 }
} finally {save();await browser?.close();server.close();}
