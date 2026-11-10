/** Stable warmup and paired A/B/B/A: saved WebGL density versus the WebGPU scalar march. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadavg } from 'node:os';
import { harness, median, hash, documents } from './march-harness.mjs';
const output=resolve(process.env.OUT??'artifacts/density/timing.json');
mkdirSync(resolve(output,'..'),{recursive:true});
const samples=32,blocks=3;
const gpu=()=>({at:new Date().toISOString(),load:loadavg(),state:execFileSync('nvidia-smi',[],{encoding:'utf8'})});
const h=await harness(),result={hashes:h.hashes,revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  baseline:readFileSync(resolve(process.env.BASELINE,'revision'),'utf8').trim(),
  driver:hash(readFileSync(import.meta.filename)),
  fixtures:Object.fromEntries(['bench-old','bench-new'].map(name=>[name,hash(readFileSync(resolve(documents,name+'.json')))])),
  method:'Held scene with exact overlay reuse; serial explicit draws, GPU completion fences, stable warmup, paired ABBA',initial:gpu(),warmups:[],blocks:[],summaries:[]};
const save=()=>writeFileSync(output,JSON.stringify(result,null,2));
async function batch(page,backend,count){
 return page.evaluate(async({backend,count})=>{
  const a=window.cavitas,v=a.renderer(),gl=v.getCanvas().getContext('webgl2'),values=[];
  const yieldTask=window.__densityYield??(window.__densityYield=(()=>{const channel=new MessageChannel(),waiting=[];
    channel.port1.onmessage=()=>waiting.shift()?.();return()=>new Promise(ok=>{waiting.push(ok);channel.port2.postMessage(0);});})());
  for(let i=0;i<count;i++){
   if(backend==='webgpu')await window.__marchDevice.queue.onSubmittedWorkDone();
   const began=performance.now();v.draw(true);
   if(backend==='webgpu')await window.__marchDevice.queue.onSubmittedWorkDone();
   else {const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();let status;
    do{await yieldTask();status=gl.clientWaitSync(fence,0,0);if(status===gl.WAIT_FAILED)throw Error('GL fence failed');}while(status===gl.TIMEOUT_EXPIRED);
    gl.deleteSync(fence);
   }
   values.push(performance.now()-began);
   if(a.renderedBy().backend!==backend)throw Error(a.renderedBy().reason);
  }
  if(window.__marchErrors?.length)throw Error(window.__marchErrors.join('\n'));
  return values;
 },{backend,count});
}
async function warm(page,backend,key,arm){
 await page.bringToFront();const began=Date.now(),windows=[];let stable=0;
 while(Date.now()-began<2500||stable<3){
  const values=await batch(page,backend,samples),mid=median(values),previous=windows.at(-1)?.median;
  stable=previous&&Math.abs(mid-previous)/previous<.08?stable+1:0;windows.push({median:mid,values});
  if(Date.now()-began>90000)throw Error('Warmup did not stabilize: '+key+'/'+arm);
 }
 result.warmups.push({key,arm,elapsed:Date.now()-began,windows});save();
}
try{
 for(const size of [[1440,900],[2880,1800]]){
  const key=size.join('x'),opened={};
  try{
   for(const arm of ['A','B'])opened[arm]=await h.open(arm,{name:arm==='A'?'bench-old':'bench-new',backend:arm==='A'?'webgl':'webgpu',size,
      style:{showCavities:false,showVolume:true,volumeMode:'surface'},observe:true});
   for(let block=0;block<blocks;block++){
    const rows=[],before=gpu();
    for(const arm of ['A','B','B','A']){
     const backend=arm==='A'?'webgl':'webgpu';await warm(opened[arm].page,backend,key,arm);
     const values=await batch(opened[arm].page,backend,samples);rows.push({arm,median:median(values),values});
    }
    result.blocks.push({key,block,rows,before,after:gpu()});save();
   }
   const paired=result.blocks.filter(b=>b.key===key).map(({rows})=>{
    const a=(rows[0].median+rows[3].median)/2,b=(rows[1].median+rows[2].median)/2;
    return {a,b,relative:(b-a)/a,noise:Math.max(Math.abs(rows[0].median-rows[3].median)/a,Math.abs(rows[1].median-rows[2].median)/b)};
   });
   const relative=median(paired.map(p=>p.relative)),noise=Math.max(...paired.map(p=>p.noise));
   const summary={key,paired,relative,noise,noSlower:relative<=noise};result.summaries.push(summary);save();console.log(JSON.stringify(summary));
   for(const item of Object.values(opened)){assert.deepEqual(item.errors,[]);assert.deepEqual(item.outside,[]);}
  }finally{for(const item of Object.values(opened))await item.close();}
 }
 assert.ok(result.summaries.every(r=>r.noSlower),'WebGPU density is slower than saved WebGL density');
}finally{result.final=gpu();save();await h.close();}
