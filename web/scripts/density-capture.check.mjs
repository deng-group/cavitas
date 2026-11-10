/** A contour tile consumes neighbouring hits; tiled surfaces and contours match whole captures exactly. */
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { harness } from './march-harness.mjs';
const out=resolve(process.env.OUT??'artifacts/density/capture');mkdirSync(out,{recursive:true});
const h=await harness(),rows=[];
try{
 for(const mode of ['surface','contours']){
  const opened=await h.open('B',{name:'triclinic',backend:'webgpu',size:[320,240],style:{showCavities:false,volumeMode:mode}});
  try{
   for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
    const result=await opened.page.evaluate(async({round,pose})=>{
     const a=window.cavitas;a.setCamera({angles:[pose*13,round*11,0],zoom:1});await a.settled();
     const pixels=async png=>{const img=new Image();img.src=png;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return ctx.getImageData(0,0,c.width,c.height).data;};
     const options={scale:1,crop:false,margin:0};
     const full=await pixels(await a.capture(options)),tiled=await pixels(await a.capture({...options,tileSize:96}));
     if(full.length!==tiled.length)throw Error("Capture dimensions changed");
     let different=0,worst=0;for(let i=0;i<full.length;i++){const d=Math.abs(full[i]-tiled[i]);if(d)different++;worst=Math.max(worst,d);}
     return {different,worst,backend:a.renderedBy().backend};
    },{round,pose});
    assert.equal(result.backend,'webgpu');assert.equal(result.different,0,JSON.stringify({mode,round,pose,...result}));rows.push({mode,round,pose,...result});
   }
   assert.deepEqual(opened.errors,[]);assert.deepEqual(opened.outside,[]);
  }finally{await opened.close();}
 }
 console.log(JSON.stringify({pictures:rows.length,different:rows.reduce((s,r)=>s+r.different,0)}));
}finally{writeFileSync(resolve(out,'result.json'),JSON.stringify(rows,null,2));await h.close();}
