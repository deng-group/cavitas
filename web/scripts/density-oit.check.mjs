/** The density march retains nested-shell coverage, overlay styling and opaque-depth clipping. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { harness } from './march-harness.mjs';
const output=resolve(process.env.OUT??'artifacts/density/oit');mkdirSync(output,{recursive:true});
const h=await harness(),rows=[];
try{
 for(const name of ['nested','nested-marker']){
  const opened=await h.open('B',{name,backend:'webgpu',size:[320,320],style:{showCavities:true,cavityMode:'spheres',volumeMode:'surface',volumeOpacity:.35,cameraProjection:'orthographic'}});
  try{
   for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
    const result=await opened.page.evaluate(async({round,pose})=>{
      const a=window.cavitas;a.setCamera({angles:[pose*9,round*7,0],zoom:1});await a.settled();
      const pictures=[];
      for(const backgroundColor of ['#ffffff','#000000'])for(const showVolume of [false,true]){
       a.setSettings({background:backgroundColor,showVolume});await a.settled();const image=await a.webGpuPicture(true);
       if(!image)throw Error('Missing density image');
       const centre=[0,0,0];let count=0;
       for(let y=Math.floor(image.height/2)-1;y<=Math.floor(image.height/2)+1;y++)for(let x=Math.floor(image.width/2)-1;x<=Math.floor(image.width/2)+1;x++){
        for(let c=0;c<3;c++)centre[c]+=image.pixels[4*(y*image.width+x)+c];count++;
       }
       pictures.push(centre.map(c=>c/count));
       if(!showVolume&&Object.keys(a.webGpuBytes()).some(k=>k.startsWith('density')))throw Error('Density resources retained when hidden');
      }
      const [whiteOff,whiteOn,blackOff,blackOn]=pictures;
      let channel=0;for(let c=1;c<3;c++)if(Math.abs(whiteOff[c]-blackOff[c])>Math.abs(whiteOff[channel]-blackOff[channel]))channel=c;
      const coverage=1-(whiteOn[channel]-blackOn[channel])/(whiteOff[channel]-blackOff[channel]);
      return {coverage,pictures,backend:a.renderedBy().backend};
    },{round,pose});
    const expected=1-(1-.7*.35)**2*(1-.35)**2;
    assert.equal(result.backend,'webgpu');assert.ok(Math.abs(result.coverage-expected)<.025,JSON.stringify({name,round,pose,expected,...result}));
    rows.push({name,round,pose,expected,...result});
   }
   assert.deepEqual(opened.errors,[]);assert.deepEqual(opened.outside,[]);
  }finally{await opened.close();}
 }
 console.log(JSON.stringify({pictures:rows.length,worst:Math.max(...rows.map(r=>Math.abs(r.coverage-r.expected)))}));
}finally{writeFileSync(resolve(output,'result.json'),JSON.stringify(rows,null,2));await h.close();}
