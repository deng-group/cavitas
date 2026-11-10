/** Separate GPU execution from submission/completion latency, retaining the minimal-work controls. */
import { mkdirSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { harness,median } from './march-harness.mjs';
const out=resolve(process.env.OUT??'artifacts/density/cost.json');mkdirSync(resolve(out,'..'),{recursive:true});
const h=await harness(),result={initial:execFileSync('nvidia-smi',[],{encoding:'utf8'}),rows:[]};
try{
 for(const arm of ['A','B','B','A']){
  const backend=arm==='A'?'webgl':'webgpu';
  const opened=await h.open(arm,{name:arm==='A'?'bench-old':'bench-new',backend,size:[1440,900],style:{showCavities:false,volumeMode:'surface'},observe:true});
  try{
   const row=await opened.page.evaluate(async({backend})=>{
    const a=window.cavitas,v=a.renderer(),gl=v.getCanvas().getContext('webgl2');
    const channel=new MessageChannel(),pending=[];channel.port1.onmessage=()=>pending.shift()?.();const yieldTask=()=>new Promise(ok=>{pending.push(ok);channel.port2.postMessage(0);});
    const fence=async()=>{const f=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();let status;do{await yieldTask();status=gl.clientWaitSync(f,0,0);}while(status===gl.TIMEOUT_EXPIRED);gl.deleteSync(f);};
    const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const stood=v.getView(),rows=[];
    for(const moving of [false,true]){
     for(let i=0;i<96;i++){
      if(moving){const angle=i*.003;v.stand([...stood.slice(0,4),Math.sin(angle/2),0,0,Math.cos(angle/2)]);}
      const began=performance.now();let gpu,passes;
      if(backend==='webgpu'){
       const t=await a.webGpuTime(()=>v.draw(true));gpu=t.ms;passes=t.passes;
      }else{
       const q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q);v.draw(true);gl.endQuery(ext.TIME_ELAPSED_EXT);await fence();
       while(!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))await yieldTask();
       if(gl.getParameter(ext.GPU_DISJOINT_EXT))throw Error('Disjoint GL timer');gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;gl.deleteQuery(q);
      }
      if(i>=32)rows.push({moving,gpu,wall:performance.now()-began,passes});
     }
    }
    const empty=[];
    if(backend==='webgpu'){
     const d=window.__marchDevice,b=d.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST});
     for(let i=0;i<64;i++){const began=performance.now(),e=d.createCommandEncoder();e.clearBuffer(b);d.queue.submit([e.finish()]);await d.queue.onSubmittedWorkDone();empty.push(performance.now()-began);}b.destroy();
    }else{
     gl.enable(gl.SCISSOR_TEST);gl.scissor(0,0,1,1);
     for(let i=0;i<64;i++){const began=performance.now();gl.clear(gl.COLOR_BUFFER_BIT);await fence();empty.push(performance.now()-began);}gl.disable(gl.SCISSOR_TEST);
    }
    return {rows,empty};
   },{backend});
   result.rows.push({arm,backend,...row});writeFileSync(out,JSON.stringify(result,null,2));
   console.log(JSON.stringify({arm,held:median(row.rows.filter(r=>!r.moving).map(r=>r.gpu)),moving:median(row.rows.filter(r=>r.moving).map(r=>r.gpu)),empty:median(row.empty)}));
  }finally{await opened.close();}
 }
}finally{result.final=execFileSync('nvidia-smi',[],{encoding:'utf8'});writeFileSync(out,JSON.stringify(result,null,2));await h.close();}
