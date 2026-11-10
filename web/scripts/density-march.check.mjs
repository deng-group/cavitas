/** Density backend acceptance and independent CPU surface-depth oracle. */
import assert from 'node:assert/strict';
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
const output=resolve(process.env.OUT??'artifacts/density/check');mkdirSync(output,{recursive:true});
const fixtures=resolve('artifacts/density/fixtures');
const records=Object.fromEntries(['closed','triclinic','periodic','thin','disordered','plateau'].map(name=>[name,JSON.parse(readFileSync(resolve(fixtures,name+'.json'))).volume]));
await build({configFile:false,logLevel:'warn',build:{outDir:output,emptyOutDir:false,
  lib:{entry:resolve('scripts/density-oracle.ts'),formats:['iife'],name:'DensityOracle',fileName:()=> 'oracle.js'}}});
let html='<script>'+readFileSync(resolve(output,'oracle.js'),'utf8')+'</script>';
const server=createServer((req,res)=>{if(req.url==='/favicon.ico')return res.writeHead(204).end();res.setHeader('Content-Type','text/html');res.end(html);});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch(gpuLaunch());
let oracle;
try{
 const page=await browser.newPage();page.setDefaultTimeout(120000);
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(`http://127.0.0.1:${server.address().port}/`);await logAdapter(page);
 oracle=await page.evaluate(records=>window.checkDensity(records),records);
 assert.deepEqual(errors,[]);writeFileSync(resolve(output,'oracle.json'),JSON.stringify(oracle,null,2));
 console.log(JSON.stringify({pictures:oracle.length,missing:oracle.reduce((n,r)=>n+r.missing,0),extra:oracle.reduce((n,r)=>n+r.extra,0),worst:Math.max(...oracle.map(r=>r.worst))}));
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
if(process.env.ORACLE_ONLY==='1')process.exit(0);
process.env.DOCUMENTS=fixtures;
const { harness } = await import('./march-harness.mjs');
const h=await harness(),rows=[];
try{
 for(const name of Object.keys(records))for(const backend of ['webgpu','webgl'])for(const mode of ['surface','contours']){
  const opened=await h.open('B',{name,backend,style:{showCavities:false,showVolume:true,volumeMode:mode},size:[320,240]});
  try{
   for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
    const result=await opened.page.evaluate(async({round,pose,mode})=>{
      const a=window.cavitas;a.setCamera({angles:[pose*31,round*17,pose*7],zoom:1});await a.settled();
      const actual=a.renderedBy();const image=actual.backend==='webgpu'?await a.webGpuPicture(true):null;
      if(image&&!image.pixels.some((v,i)=>i%4!==3&&v<240))throw Error('empty density picture');
      return {backend:actual.backend,mode,bytes:a.webGpuBytes?.()};
    },{round,pose,mode});
    assert.equal(result.backend,backend);rows.push({name,round,pose,...result});
   }
   if(backend==='webgpu'){
    const changed=await opened.page.evaluate(async()=>{
     const a=window.cavitas,on=await a.webGpuPicture(true);a.setSettings({showVolume:false});await a.settled();const off=await a.webGpuPicture(true);
     if(Object.keys(a.webGpuBytes()).some(k=>k.startsWith('density')))throw Error('Hidden density retains GPU resources');
     let changed=0;for(let i=0;i<on.pixels.length;i+=4)if(on.pixels[i]!==off.pixels[i]||on.pixels[i+1]!==off.pixels[i+1]||on.pixels[i+2]!==off.pixels[i+2])changed++;
     return changed;
    });
    assert.ok(changed>10,`density ${name}/${mode} draws no pixels`);
   }
   assert.deepEqual(opened.errors,[]);assert.deepEqual(opened.outside,[]);
  }finally{await opened.close();}
 }
 console.log(JSON.stringify({backendPictures:rows.length}));
}finally{writeFileSync(resolve(output,'backend.json'),JSON.stringify(rows,null,2));await h.close();}
