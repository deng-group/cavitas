/** Browser-side completion fences and optional disjoint, non-overlapping WebGL pass queries. */
export function installDensityBench() {
 const a=window.cavitas,v=a.renderer(),gl=v.getCanvas().getContext('webgl2');
 const backend=a.renderedBy().backend,ext=gl?.getExtension('EXT_disjoint_timer_query_webgl2');
 const channel=new MessageChannel(),waiting=[];channel.port1.onmessage=()=>waiting.shift()?.();
 const yieldTask=()=>new Promise(ok=>{waiting.push(ok);channel.port2.postMessage(0);});
 const fence=async()=>{
  if(backend==='webgpu')return window.__marchDevice.queue.onSubmittedWorkDone();
  const q=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.flush();let status;
  do{await yieldTask();status=gl.clientWaitSync(q,0,0);if(status===gl.WAIT_FAILED)throw Error('GL fence failed');}while(status===gl.TIMEOUT_EXPIRED);
  gl.deleteSync(q);
 };
 let enabled=false,active=false,queries=[];
 const time=(name,work)=>{
  if(!enabled||active)return work();
  const q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q);active=true;
  try{return work();}finally{gl.endQuery(ext.TIME_ELAPSED_EXT);active=false;queries.push({name,q});}
 };
 const classify=o=>{
  const m=o.material,u=m?.uniforms??{},g=o.geometry;
  if(u.accum&&u.reveal)return 'density-resolve';
  if(g?.attributes.normalA)return 'density-contour';
  if(u.oit)return 'density-triangles-accumulate';
  if(!gl.getParameter(gl.COLOR_WRITEMASK).some(Boolean))return 'opaque-depth';
  if(m?.fragmentShader?.includes('region'))return 'region';
  return 'scene';
 };
 const restore=[];
 if(backend==='webgl'){
  let root=v.subject;while(root.parent)root=root.parent;
  root.traverse(o=>{
   if(!o.material)return;
   const before=o.onBeforeRender,after=o.onAfterRender;
   o.onBeforeRender=function(...args){before.apply(this,args);if(enabled&&!active){const name=classify(this),q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q);active=true;this.__densityQuery={name,q};}};
   o.onAfterRender=function(...args){if(this.__densityQuery){gl.endQuery(ext.TIME_ELAPSED_EXT);active=false;queries.push(this.__densityQuery);delete this.__densityQuery;}after.apply(this,args);};
   restore.push(()=>{o.onBeforeRender=before;o.onAfterRender=after;});
  });
  const clear=gl.clear.bind(gl);gl.clear=bits=>time(gl.getParameter(gl.FRAMEBUFFER_BINDING)?'target-clear':'scene-clear',()=>clear(bits));
  restore.push(()=>{gl.clear=clear;});
 }
 const stood=v.getView();
 window.__densityBench={
  async sample(count,{moving=false,profile=false,phase=0}={}){
   const rows=[];
   for(let i=0;i<count;i++){
    if(moving){const angle=(phase+i)*.003;v.stand([...stood.slice(0,4),Math.sin(angle/2),0,0,Math.cos(angle/2)]);}
    await fence();queries=[];const began=performance.now();let cpu,gpu,passes;
    if(profile&&backend==='webgpu'){
     const t=await a.webGpuTime(()=>{const start=performance.now();v.draw(true);cpu=performance.now()-start;});
     passes=t.passes;gpu=Object.values(passes).reduce((s,v)=>s+Math.max(0,v),0);
    }else{
     let q;if(profile){q=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,q);}
     const start=performance.now();v.draw(true);cpu=performance.now()-start;
     if(q)gl.endQuery(ext.TIME_ELAPSED_EXT);
     await fence();
     if(q){while(!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))await yieldTask();gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;gl.deleteQuery(q);}
    }
    const wall=performance.now()-began;
    if(profile&&backend==='webgl'){
     enabled=true;v.draw(true);enabled=false;await fence();passes={};
     for(const {name,q}of queries){while(!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))await yieldTask();passes[name]=(passes[name]??0)+gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;gl.deleteQuery(q);}
     if(gl.getParameter(ext.GPU_DISJOINT_EXT))throw Error('Disjoint WebGL timestamps');
    }
    if(a.renderedBy().backend!==backend)throw Error(a.renderedBy().reason);
    rows.push({wall,cpu,gpu,passes});
   }
   if(window.__marchErrors?.length)throw Error(window.__marchErrors.join('\n'));
   return rows;
  },
  close(){restore.forEach(f=>f());channel.port1.close();channel.port2.close();},
 };
}
