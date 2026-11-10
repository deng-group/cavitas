/** Fixed warm-up, short alternating windows, paired differences and independent A/A controls. */
import assert from 'node:assert/strict';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { harness,median } from './march-harness.mjs';
import { installDensityBench } from './density-bench-browser.mjs';
const out=resolve(process.env.OUT??'artifacts/density/paired.json');mkdirSync(resolve(out,'..'),{recursive:true});
const blocks=Number(process.env.BLOCKS??21),count=Number(process.env.WINDOW??4);
const region=process.env.REGION;
const referenceGL=process.env.REFERENCE_GL==='1';
assert.ok(!region||['regions','channels'].includes(region));
assert.ok(blocks>=15&&count>=1);
const gpu=()=>({at:new Date().toISOString(),state:execFileSync('nvidia-smi',[],{encoding:'utf8'})});
const quantile=(a,q)=>a.toSorted((x,y)=>x-y)[Math.floor((a.length-1)*q)];
const spread=a=>({median:median(a),p10:quantile(a,.1),p90:quantile(a,.9),min:Math.min(...a),max:Math.max(...a)});
const h=await harness(),result={revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),hashes:h.hashes,
 baseline:readFileSync(resolve(process.env.BASELINE,'revision'),'utf8').trim(),referenceGL,scenario:region??'density surfaces',blocksPerComparison:blocks,windowFrames:count,
 method:'64 fixed warm-up draws per context; balanced ABBA/BAAB windows; interleaved A/A and A/B blocks; baseline contexts swap each block; wall GPU-completion fences',blocks:[],summaries:[],initial:gpu()};
const save=()=>writeFileSync(out,JSON.stringify(result,null,2));
try{
 for(const size of (process.env.SIZES??'1440x900,2880x1800').split(',').map(s=>s.split('x').map(Number))){
  for(const moving of (process.env.MOVING==='both'?[false,true]:[process.env.MOVING==='1'])){
   const summaries={},opened={};let camera;
    try{
     for(const arm of ['A','C','B']){
      const old=arm!=='B';
      opened[arm]=await h.open(old&&!referenceGL?'A':'B',{name:region?'alf':old&&!referenceGL?'bench-old':'bench-new',backend:region||!old?'webgpu':'webgl',size,observe:true,
       style:{showCavities:Boolean(region),cavityMode:region??'regions',regionOutline:'edges',volumeMode:'surface'}});
      camera??=await opened[arm].page.evaluate(()=>window.cavitas.renderer().getView());
      await opened[arm].page.evaluate(view=>window.cavitas.renderer().stand(view),camera);
      await opened[arm].page.evaluate(installDensityBench);
      await opened[arm].page.bringToFront();await opened[arm].page.evaluate(()=>window.__densityBench.sample(64));
     }
     for(let block=0;block<blocks;block++){
      for(const control of (block%2?[false,true]:[true,false])){
      const key=`${size.join('x')}/${moving?'moving':'held'}/${control?'AA':'AB'}`;
      const rows=[],before=gpu(),order=block%2?['B','A','A','B']:['A','B','B','A'];let during;
      for(const arm of order){
       const context=arm==='A'?(block%2?'C':'A'):control?(block%2?'A':'C'):'B';
       const page=opened[context].page;await page.bringToFront();
       const values=await page.evaluate(({count,moving,phase})=>window.__densityBench.sample(count,{moving,phase}),{count,moving,phase:block*count});
       rows.push({arm,context,values,wall:median(values.map(v=>v.wall)),cpu:median(values.map(v=>v.cpu))});
       if(rows.length===2)during=gpu();
      }
      const avg=(arm,metric)=>rows.filter(r=>r.arm===arm).reduce((s,r)=>s+r[metric],0)/2;
      result.blocks.push({key,block,before,during,after:gpu(),rows,a:avg('A','wall'),b:avg('B','wall'),difference:avg('B','wall')-avg('A','wall'),cpuDifference:avg('B','cpu')-avg('A','cpu')});save();
      }
     }
     for(const control of [true,false]){
     const key=`${size.join('x')}/${moving?'moving':'held'}/${control?'AA':'AB'}`;
     const rows=result.blocks.filter(r=>r.key===key);
     summaries[control?'AA':'AB']={key,a:median(rows.map(r=>r.a)),b:median(rows.map(r=>r.b)),differences:spread(rows.map(r=>r.difference)),cpuDifferences:spread(rows.map(r=>r.cpuDifference))};
     console.log(JSON.stringify(summaries[control?'AA':'AB']));
     }
     for(const item of Object.values(opened)){assert.deepEqual(item.errors,[]);assert.deepEqual(item.outside,[]);}
    }finally{for(const item of Object.values(opened))await item.close();}
   const allowance=Math.max(0,summaries.AA.differences.p90);
   result.summaries.push({size,moving,camera,...summaries,allowance,noSlower:summaries.AB.differences.median<=allowance});save();
  }
 }
 assert.ok(result.summaries.every(s=>s.noSlower),'WebGPU paired difference exceeds A/A spread');
}finally{result.final=gpu();save();await h.close();}
