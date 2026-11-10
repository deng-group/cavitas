/** Native per-pass queries; WebGL mesh hooks measure disjoint draws in a separate diagnostic frame. */
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { harness,median } from './march-harness.mjs';
import { installDensityBench } from './density-bench-browser.mjs';
const out=resolve(process.env.OUT??'artifacts/density/profile.json');mkdirSync(resolve(out,'..'),{recursive:true});
const h=await harness(),result={hashes:h.hashes,revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),rows:[],initial:execFileSync('nvidia-smi',[],{encoding:'utf8'})};
const region=process.env.REGION_ONLY==='1';
const mixed=process.env.MIXED==='1';
const referenceGL=process.env.REFERENCE_GL==='1';
Object.assign(result,{referenceGL,mixed,region});
try{
 for(const backend of ['webgl','webgpu'])for(const mode of (region?['regions']:['off','surface','contours'])){
  const old=backend==='webgl'&&!referenceGL;
  const opened=await h.open(old?'A':'B',{name:region?'alf':mixed?(old?'bench-marker-old':'bench-marker'):old?'bench-old':'bench-new',backend,size:[1440,900],observe:true,
   boot:region||mixed?{__CAVITAS_REGION_PASSES__:true}:{},style:{showCavities:region||mixed,cavityMode:'regions',regionOutline:'edges',showVolume:mode!=='off',volumeMode:mode==='contours'?mode:'surface'}});
  try{
   await opened.page.evaluate(installDensityBench);
   for(const moving of [false,true]){
    await opened.page.evaluate(()=>window.__densityBench.sample(64));
    const values=await opened.page.evaluate(moving=>window.__densityBench.sample(32,{moving,profile:true}),moving);
    const names=[...new Set(values.flatMap(v=>Object.keys(v.passes)))];
    const row={backend,mode,moving,wall:median(values.map(v=>v.wall)),cpu:median(values.map(v=>v.cpu)),gpu:median(values.map(v=>v.gpu)),passes:Object.fromEntries(names.map(n=>[n,median(values.map(v=>v.passes[n]??0))])),values};
    result.rows.push(row);writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify({...row,values:undefined}));
   }
   assert.deepEqual(opened.errors,[]);
  }finally{await opened.close();}
 }
}finally{result.final=execFileSync('nvidia-smi',[],{encoding:'utf8'});writeFileSync(out,JSON.stringify(result,null,2));await h.close();}
