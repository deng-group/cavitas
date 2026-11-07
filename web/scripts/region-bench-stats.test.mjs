import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stats,summarize} from './region-bench-stats.mjs';
test('spread does not hide an outlier behind a median',()=>{
 const s=stats([10,10,10,10,100]);assert.equal(s.median,10);assert.equal(s.mean,28);assert.equal(s.max,100);assert.ok(s.p90>60);
 assert.equal(stats([1,2,3,100]).mad,1);
 assert.throws(()=>stats([]));assert.throws(()=>stats([NaN]));
});
test('paired round ratios reject a consistent slowdown despite frame counts',()=>{
 const rows=Array.from({length:7},(_,round)=>['webgl','webgpu'].map(backend=>({name:'scene',round,backend,elapsed:Array(120).fill((round+1)*(backend==='webgpu'?1.5:1))}))).flat();
 const s=summarize(rows,7)[0];assert.equal(s.verdict,'slower');assert.deepEqual(s.confidence95,[1.5,1.5]);
 for(const r of rows)if(r.backend==='webgpu')r.elapsed=r.elapsed.map(x=>x/3);
 assert.equal(summarize(rows,7)[0].verdict,'at-least-as-fast');
 assert.equal(summarize(rows.filter(r=>r.round===0),1)[0].verdict,'insufficient-rounds');
});
