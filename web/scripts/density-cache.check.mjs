/** An unchanged overlay is reused; camera and opaque-depth changes match a fresh march exactly. */
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { harness } from './march-harness.mjs';
const output=resolve(process.env.OUT??'artifacts/density/cache');mkdirSync(output,{recursive:true});
const h=await harness(),rows=[];
try{
 for(const mode of ['surface','contours']) {
 const opened=await h.open('B',{name:'nested',backend:'webgpu',size:[320,320],style:{showCavities:false,volumeMode:mode},observe:true});
 try{
  await opened.page.evaluate(()=>{
   const d=window.__marchDevice,create=d.createCommandEncoder.bind(d);window.__densityBuilds=0;
   d.createCommandEncoder=(...args)=>{const e=create(...args),begin=e.beginRenderPass.bind(e);
    e.beginRenderPass=descriptor=>{if((descriptor.label==='surface weighted crossings'||descriptor.label==='surface producer'))window.__densityBuilds++;return begin(descriptor);};return e;};
  });
  for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
   const result=await opened.page.evaluate(async({round,pose})=>{
    const a=window.cavitas;a.setCamera({angles:[pose*17,round*13,0],zoom:1});await a.settled();
    // Mutate a depth-producing parameter in place, without rebuilding the density owner.
    let changed=false;
    a.renderer().subject.traverse(o=>{if(!changed&&o.material?.userData?.imposter==='sphere'&&o.material.uniforms.grow){o.material.uniforms.grow.value=.1*(pose+round);changed=true;}});
    a.renderer().draw(true);const cached=await a.webGpuPicture(true);
    const timing=await a.webGpuTime(()=>a.renderer().draw(true));
    if(!timing || !(timing.passes.drawn>0))throw Error("Density scene timestamps missing");
    const before=window.__densityBuilds;await a.webGpuPicture(true);const repeated=window.__densityBuilds-before;
    a.setSettings({showVolume:false});await a.settled();a.setSettings({showVolume:true});await a.settled();const fresh=await a.webGpuPicture(true);
    let different=0;for(let i=0;i<fresh.pixels.length;i++)if(cached.pixels[i]!==fresh.pixels[i])different++;
    return {different,repeated,changed,backend:a.renderedBy().backend};
   },{round,pose});
   assert.equal(result.backend,'webgpu');assert.equal(result.different,0,JSON.stringify({round,pose,...result}));
   assert.equal(result.repeated,0,'held overlay was marched again');rows.push({round,pose,mode,...result});
  }
  assert.deepEqual(opened.errors,[]);assert.deepEqual(opened.outside,[]);
 }finally{await opened.close();}
 }
 console.log(JSON.stringify({pictures:rows.length,different:rows.reduce((s,r)=>s+r.different,0)}));
}finally{writeFileSync(resolve(output,'result.json'),JSON.stringify(rows,null,2));await h.close();}
