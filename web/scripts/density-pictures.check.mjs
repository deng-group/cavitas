/**
 * Exact density RGBA regression against saved bundles, independently of geometric tolerance checks; and the
 * candidate's first picture of a freshly opened page against the same pose taken again at the end.
 */
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { harness } from './march-harness.mjs';
const out=resolve(process.env.OUT??'artifacts/density/pictures');mkdirSync(out,{recursive:true});
const h=await harness(),rows=[];
try{
 for(const name of ['closed','triclinic','periodic','thin','disordered','plateau'])for(const mode of ['surface','contours']){
  const images=[];
  for(const arm of ['A','B']){
   const opened=await h.open(arm,{name,backend:'webgpu',size:[320,240],style:{showCavities:false,volumeMode:mode}});
   try{
    const shots=[];
    for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
     shots.push(await opened.page.evaluate(async({round,pose})=>{
      const a=window.cavitas;a.setCamera({angles:[pose*31,round*17,pose*7],zoom:1});await a.settled();
      const p=await a.webGpuPicture(true);return Array.from(p.pixels);
     },{round,pose}));
    }
    const again=await opened.page.evaluate(async()=>{
     const a=window.cavitas;a.setCamera({angles:[0,0,0],zoom:1});await a.settled();return Array.from((await a.webGpuPicture(true)).pixels);
    });
    if(arm==='B')assert.deepEqual(shots[0],again,`${name} ${mode}: the first picture is not the pose's own`);
    shots[0]=again;images.push(shots);assert.deepEqual(opened.errors,[]);
   }finally{await opened.close();}
  }
  for(let i=0;i<25;i++){
   const different=images[0][i].reduce((s,v,k)=>s+(v!==images[1][i][k]?1:0),0);
   rows.push({name,mode,round:Math.floor(i/5),pose:i%5,different});
   assert.equal(different,0,JSON.stringify(rows.at(-1)));
  }
  console.log(JSON.stringify({name,mode,pictures:25,different:0}));
 }
}finally{writeFileSync(resolve(out,'result.json'),JSON.stringify({hashes:h.hashes,rows},null,2));await h.close();}
