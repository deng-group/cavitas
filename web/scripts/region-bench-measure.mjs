/** Passed directly to page.evaluate. One explicit draw and one completion wait per sample on both backends. */
export async function measure({backend,count,poses,warmupMs=0,probe=false,timestamps=false}) {
 const a=window.cavitas,v=a.renderer(),gl=v.getCanvas().getContext('webgl2');
 const yieldTask=window.__benchYield ?? (window.__benchYield=(()=>{const channel=new MessageChannel(),waiting=[];channel.port1.onmessage=()=>waiting.shift()?.();
     return ()=>new Promise(ok=>{waiting.push(ok);channel.port2.postMessage(0);});})());
 const stood=window.__benchStand ?? (window.__benchStand=v.getView());
 const elapsed=[],intervals={},uploaded=[], began=performance.now();
 let index=0;
 do {
  for(let i=0;i<count;i++,index++) {
   const phase=(index%poses)/poses*2*Math.PI,ax=(20+35*Math.sin(phase))*Math.PI/360,ay=(30+60*Math.cos(phase))*Math.PI/360;
   v.stand([...stood.slice(0,4),Math.sin(ax)*Math.cos(ay),Math.cos(ax)*Math.sin(ay),Math.sin(ax)*Math.sin(ay),Math.cos(ax)*Math.cos(ay)]);
   const sent=window.__benchFieldUploaded??0,start=performance.now();let timing;
   if(backend==='webgpu') {
    if(timestamps){timing=await a.webGpuTime(()=>v.draw(true));if(!timing)throw Error('Missing GPU intervals');}
    else {v.draw(true);if(!window.__benchDevice)throw Error('Missing configured GPU device');await window.__benchDevice.queue.onSubmittedWorkDone();}
    if(a.renderedBy().backend!=='webgpu')throw Error(a.renderedBy().reason);
   } else {
    v.draw(true);const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);if(!fence)throw Error('Missing GL fence');
    gl.flush();let status;
    do {
     await yieldTask();status=gl.clientWaitSync(fence,0,0);
     if(status===gl.WAIT_FAILED)throw Error('GL completion fence failed');
     if(performance.now()-start>30000)throw Error('GL completion fence timed out');
    } while(status===gl.TIMEOUT_EXPIRED);
    gl.deleteSync(fence);
   }
   elapsed.push(performance.now()-start);
   for(const [key,value] of Object.entries(timing?.passes??{}))(intervals[key]??=[]).push(value);
   if(timing)(intervals.frame??=[]).push(timing.ms);
   if(backend==='webgpu')uploaded.push((window.__benchFieldUploaded??0)-sent);
   if(window.__benchContextEvents?.length)throw Error('Context changed during benchmark: '+window.__benchContextEvents.join(','));
  }
 } while(performance.now()-began<warmupMs);
 const canvas=backend==='webgpu'?document.querySelector('[data-backend="webgpu"]'):gl.canvas;
 return {elapsed,intervals,uploaded,bytes:a.webGpuBytes(),buffer:[canvas.width,canvas.height],probe};
}
