/** Diagnostic only: steady atom passes, timer queries and geometric footprint bounds.
 * Evaluated in the benchmark page; no production shader or draw ordering changes.
 */
export async function measureGpuModel() {
  const a = window.cavitas.panes[0], v = a.renderer();
  const gl = document.querySelector('.shell-canvas').getContext('webgl2');
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  const materials = new Map(), atoms = [];
  v.subject.traverse(o => {
    if (!o.material || Array.isArray(o.material)) return;
    materials.set(o.material, o.material.visible);
    if (o.userData.batch?.kind === 'atoms') atoms.push(o);
  });
  const read = () => {
    const pixels = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  const pixel = new Uint8Array(4);
  const finish = () => gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  const originalDraws = new Map();
  let query = null, begun = false, active = false, calls = [], fraction = 1, partitions = 1;
  for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
    const original = gl[name]; originalDraws.set(name,original);
    gl[name] = function (...args) {
      if (active) {
        if (query && !begun) { gl.beginQuery(ext.TIME_ELAPSED_EXT,query); begun = true; }
        calls.push({ name, mode:args[0], count:args[name.includes('Elements')?1:2] });
      }
      if (active && name === 'drawElements' && args[0] === gl.TRIANGLES) {
        const count = Math.floor(args[1] / 6 * fraction) * 6;
        const chunk = Math.ceil(count / 6 / partitions) * 6;
        if (!chunk) return;
        const bytes = args[2] === gl.UNSIGNED_INT ? 4 : 2;
        for (let offset=0;offset<count;offset+=chunk) original.call(this,args[0],Math.min(chunk,count-offset),args[2],args[3]+offset*bytes);
        return;
      }
      return original.apply(this,args);
    };
  }
  const samples = async (exact) => {
    const values = [];
    for (let step=0;step<18;step++) {
      query = ext ? gl.createQuery() : null; begun = false; calls = []; active = true;
      const start=performance.now(); v.draw(exact); const drawn=performance.now();
      if (begun) gl.endQuery(ext.TIME_ELAPSED_EXT);
      active = false; finish(); const done=performance.now();
      let gpu = null;
      if (begun) {
        for (let tries=0;tries<100 && !gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE);tries++) await new Promise(r=>setTimeout(r,1));
        if (gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
      }
      if (query) gl.deleteQuery(query); query=null;
      if (step>=3) values.push({ cpu:drawn-start, completion:done-start, wait:done-drawn, gpu, calls });
    }
    return values;
  };
  const footprints = () => {
    let V=0,F=0,P=0,Q=0,discArea=0,rows=0,emitted=0,nearCrossings=0;
    const pm=v.three.projectionMatrix.elements, ortho=pm[15]>.5;
    for (const mesh of atoms) {
      if (!mesh.visible || !mesh.material.visible) continue;
      const batch=mesh.userData.batch, u=mesh.material.uniforms;
      const data=u.instanceRows.value.image.data, pos=u.positionsFrom.value.image.data;
      const listed=u.listed.value>0, list=listed?u.rowList.value.image.data:null;
      const count=Math.floor(Math.min(batch.count,mesh.geometry.drawRange.count/6)*fraction), start=mesh.geometry.drawRange.start/6;
      const m=v.three.matrixWorldInverse.clone().multiply(mesh.matrixWorld).elements;
      if (u.phase.value!==0 || u.curved.value!==0) throw Error('GPU footprint diagnostic requires static positions');
      rows+=count; P+=partitions; V+=count*(mesh.geometry.index?4:6); F+=count*(mesh.geometry.index?4:6)*(listed?5:4);
      for (let i=start;i<start+count;i++) {
        const row=(listed?list[i]:i)*12, site=data[row]*4;
        const px=pos[site]+data[row+1], py=pos[site+1]+data[row+2], pz=pos[site+2]+data[row+3];
        const x=m[0]*px+m[4]*py+m[8]*pz+m[12], y=m[1]*px+m[5]*py+m[9]*pz+m[13], z=m[2]*px+m[6]*py+m[10]*pz+m[14];
        const radius=data[row+4], q=-z;
        const onePixel=Math.max(2/W/pm[0],2/H/pm[5])*(ortho?1:Math.max(q,0));
        if (!(pos[site+3]>0) || radius<u.hideAtomBelow.value*onePixel) continue;
        const r=radius+(u.grow?.value??0), away=Math.hypot(x,y,z);
        if (!ortho && q<=r*1.001) { nearCrossings++; continue; }
        const spread=away>r?away/Math.sqrt(away*away-r*r):2, axial=ortho?1:away/Math.max(q,1e-4);
        let half=r*Math.min(spread*axial*axial,8);
        if (!ortho) {
          const rho=Math.hypot(x,y), ux=rho?x/rho:1, uy=rho?y/rho:0, depth=q*q-r*r;
          const shift=rho*r/depth, radial=q*Math.sqrt(depth+rho*rho)/depth, across=q/Math.sqrt(depth);
          half=Math.max(half,r*Math.max(Math.abs(ux)*shift+Math.sqrt(radial*radial*ux*ux+across*across*uy*uy),Math.abs(uy)*shift+Math.sqrt(radial*radial*uy*uy+across*across*ux*ux)));
        }
        const w=ortho?1:q, cx=(pm[0]*x/w+1)*W/2, cy=(pm[5]*y/w+1)*H/2;
        const hx=half*pm[0]/w*W/2, hy=half*pm[5]/w*H/2;
        const dx=Math.max(0,Math.min(W,cx+hx)-Math.max(0,cx-hx));
        const dy=Math.max(0,Math.min(H,cy+hy)-Math.max(0,cy-hy));
        if (!dx || !dy) continue;
        Q+=dx*dy; emitted++;
        discArea+=Math.PI*(r*pm[0]/w*W/2)*(r*pm[5]/w*H/2);
      }
    }
    return {V,F,P,Q,discArea,rows,emitted,nearCrossings};
  };
  const out=[];
  try {
    for (const projection of ['orthographic','perspective']) for (const zoom of [1,3,8]) {
      v.setProjection(projection); a.setCamera({angles:[0,0,0],offset:[0,0,0],zoom});
      await new Promise(r=>setTimeout(r,100));
      for (const material of materials.keys()) material.visible=false;
      v.draw(true); const empty=read();
      for (const mesh of atoms) mesh.material.visible=materials.get(mesh.material);
      v.draw(true); const full=read();
      let U=0; for(let i=0;i<full.length;i+=4) if(full[i]!==empty[i]||full[i+1]!==empty[i+1]||full[i+2]!==empty[i+2]) U++;
      for (const exact of [true,false]) for (const variant of (exact ? [[1,1],[.25,1],[.5,1],[1,4]] : [[1,1]])) {
        [fraction,partitions]=variant;
        v.draw(exact); const geometry=footprints(); const timing=await samples(exact);
        out.push({projection,zoom,exact,fraction,partitions,U: fraction===1?U:null,...geometry,
          wasteEstimate:fraction===1&&geometry.Q?1-U/geometry.Q:null,timing});
      }
      fraction=1; partitions=1;
    }
  } finally {
    active=false;
    for(const [name,fn] of originalDraws) gl[name]=fn;
    for(const [material,visible] of materials) material.visible=visible;
    a.setCamera({angles:[0,0,0],offset:[0,0,0],zoom:1}); v.draw();
  }
  return {timerQueries:Boolean(ext),width:W,height:H,results:out};
}
