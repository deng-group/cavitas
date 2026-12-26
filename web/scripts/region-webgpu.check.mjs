/**
 * Portable correctness check, never a software-adapter speed benchmark.
 * node web/scripts/region-webgpu.check.mjs <document.json> [output-dir]
 * ROUNDS=5 POSES=5, CASES=regions-edges,repeat,..., WIDTH=320 HEIGHT=240.
 * REGION_ONLY=1 isolates the surface; REFERENCE=<prior output> requires exact same-WebGPU pixels.
 * BUNDLE=<html> selects an older implementation; DIRECT=1 disables tiled edges.
 * The warming frame is left out: drawn small a while after the page opens, it makes the surface's targets anew halfway through the poses.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
const [input, output = 'web/artifacts/region-webgpu/check'] = process.argv.slice(2);
const bundle = readFileSync(process.env.BUNDLE ?? resolve(import.meta.dirname, '../../cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const document = JSON.parse(readFileSync(input, 'utf8'));
const width = Number(process.env.WIDTH ?? 320), height = Number(process.env.HEIGHT ?? 240);
const poses = Number(process.env.POSES ?? 5), rounds = Number(process.env.ROUNDS ?? 1);
const seamStyle={cavityMode:'channels',regionOutline:'silhouette',regionOutlineColor:'#ff0000',cavityOpacity:1,periodicCavityOpacity:1,channelWallColor:'#42698c',labelCavities:false,showUnitCell:false,showPeriodicContext:false};
const repeatStyle={showPeriodicCavities:true,repeat:{a:{count:2,mode:'positive'},b:{count:1,mode:'both'},c:{count:1,mode:'both'}}};
const cases = {
 spheres:{cavityMode:'spheres'},
 'regions-silhouette':{cavityMode:'regions',regionOutline:'silhouette'},
 'channels-silhouette':{cavityMode:'channels',regionOutline:'silhouette'},
 'region-cut':{cavityMode:'regions',regionOutline:'edges',cut:{hkl:[1,1,0],distance:1.5}},
 'seam-fill':{...seamStyle,...repeatStyle,regionOutline:'none'},
 'seam-window':{...seamStyle,...repeatStyle,window:{origin:[.5,-.25,.125]}},
 'seam-single':seamStyle,
 'seam-repeat':{...seamStyle,...repeatStyle},
 'seam-cut':{...seamStyle,...repeatStyle,cut:{hkl:[0,0,1],distance:0}},
 'regions-none': { cavityMode: 'regions', regionOutline: 'none' },
 'regions-edges': { cavityMode: 'regions', regionOutline: 'edges' },
 'channels-none': { cavityMode: 'channels', regionOutline: 'none' },
 'channels-edges': { cavityMode: 'channels', regionOutline: 'edges' },
 repeat: { cavityMode: 'regions', regionOutline: 'edges', showPeriodicCavities: true, showPeriodicContext: false, repeat: { a: { count: 2, mode: 'positive' }, b: { count: 1, mode: 'both' }, c: { count: 1, mode: 'both' } } },
 'repeat-four': { cavityMode: 'regions', regionOutline: 'edges', showPeriodicCavities: true, showPeriodicContext: false, repeat: { a: { count: 4, mode: 'positive' }, b: { count: 1, mode: 'both' }, c: { count: 1, mode: 'both' } } },
 wide: { cavityMode: 'regions', regionOutline: 'silhouette', regionOutlineWidth: 8, regionOutlineColor: '#376f91' },
 cut: { cavityMode: 'channels', regionOutline: 'edges', cut: { hkl: [1, 1, 0], distance: 1.5 } },
 perspective: { cavityMode: 'regions', regionOutline: 'edges', projection: 'perspective' },
};
const selected = process.env.CASES?.split(',') ?? Object.keys(cases).filter(name => name !== 'repeat-four' && !name.startsWith('seam-'));
let served;
const server = createServer((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end(served); });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
let browser;
const results = [];
function diff(a, b) {
 assert.equal(a.length, b.length);
 let different = 0, over8 = 0, over32 = 0, square = 0, worst = 0, coverage = 0;
 const bg = [...a.subarray(0, 3)];
 for (let i = 0; i < a.length; i += 4) {
  let max = 0;
  for (let c = 0; c < 3; c++) { const d = Math.abs(a[i + c] - b[i + c]); max = Math.max(max, d); square += d * d; }
  if (max) different++; if (max > 8) over8++; if (max > 32) over32++; worst = Math.max(worst, max);
  const empty = pixels => bg.every((v, c) => Math.abs(pixels[i + c] - v) <= 1);
  if (empty(a) !== empty(b)) coverage++;
 }
 return { different, over8, over32, worst, coverage, rmse: Math.sqrt(square / (a.length / 4 * 3)) };
}
try {
 browser = await chromium.launch(gpuLaunch());
 for (let round = 0; round < rounds; round++) for (const name of selected) {
  assert.ok(cases[name], `unknown case ${name}`);
  const pictures = {};
  for (const backend of (process.env.BACKENDS?.split(',')??['webgl', 'webgpu'])) {
   const style = { ...document.style, showChrome: false, panelOpen: false, showCavities: true, labelCavities: true, ...cases[name], ...JSON.parse(process.env.STYLE ?? '{}') };
   served = bundle.replace('<head>', `<head><script>window.__CAVITAS_RENDERER__=${JSON.stringify(backend)};window.__CAVITAS_TRANSIENT__=${process.env.TRANSIENT !== '0'};window.__CAVITAS_WARM__=false;window.__CAVITAS_REGION_DIRECT__=${process.env.DIRECT === '1'};window.__CAVITAS_SCENE__=${JSON.stringify({ ...document, ...(style.repeat ? { repeat: style.repeat } : {}), style }).replace(/</g, '\\u003c')};</script>`);
   const page = await browser.newPage({ viewport: { width, height } });
   await page.exposeFunction('__saveLost', ({ before, after }) => {
    mkdirSync(output, { recursive: true });
    writeFileSync(`${output}/lost-before.rgba`, Buffer.from(before)); writeFileSync(`${output}/lost-after.rgba`, Buffer.from(after));
   });
   const errors = [];
   page.on('pageerror', e => { errors.push(String(e)); console.error(name, backend, String(e)); });
   page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.error(name, backend, m.text()); } });
   await page.addInitScript(({breakSeam,breakWrap}) => {
    if(breakWrap){const create=GPUDevice.prototype.createSampler;GPUDevice.prototype.createSampler=function(desc={}){return create.call(this,desc.addressModeU==='repeat'?{...desc,addressModeU:'clamp-to-edge',addressModeV:'clamp-to-edge',addressModeW:'clamp-to-edge'}:desc);};}
    if(breakSeam){const create=GPUDevice.prototype.createShaderModule;GPUDevice.prototype.createShaderModule=function(desc){
      return create.call(this,{...desc,code:desc.label==='surface producer'?desc.code.replace('return inside(f);','return abs(f.x-1.0)>0.03 && inside(f);'):desc.code});
    };}
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
     const device = await request.apply(this, args), counts = { textures: 0, views: 0, bindings: 0, buffers:0, uploaded: 0 };
     const upload = device.queue.writeTexture.bind(device.queue);
     device.queue.writeTexture = (destination, bytes, ...rest) => {
      if (destination.texture.label.startsWith('surface ')) counts.uploaded += bytes.byteLength;
      return upload(destination, bytes, ...rest);
     };
     const generation = window.__surfaceRequests = (window.__surfaceRequests ?? 0) + 1;
     for (const [method, key] of [['createTexture', 'textures'], ['createBindGroup', 'bindings'], ['createBuffer','buffers']]) {
      const original = device[method].bind(device);
      device[method] = desc => {
       const result = original(desc);
       if ((desc.label?.startsWith('surface ') || desc.label?.startsWith('region '))) {
        window.__surfaceAllocations = counts; window.__surfaceDeviceGeneration = generation;
        counts[key]++;
        if (key === 'textures') { const create = result.createView.bind(result); result.createView = (...a) => { counts.views++; return create(...a); }; }
       }
       return result;
      };
     }
     return device;
    };
   },{breakSeam:process.env.BREAK_SEAM==='1',breakWrap:process.env.BREAK_WRAP==='1'});
   await page.goto(`http://127.0.0.1:${server.address().port}/`);
   await page.waitForFunction(() => window.cavitas?.renderer?.());
   await logAdapter(page);
   if (backend === 'webgpu') await page.waitForFunction(() => window.cavitas.renderedBy().backend === 'webgpu');
   pictures[backend] = [];
   let firstAllocations;
   for (let pose = 0; pose < poses; pose++) {
    const result = await page.evaluate(async ({ backend, pose, regionOnly, tiles, lifecycle, oracle, hiddenOracle, expectedOrigin, expectSections }) => {
     const a = window.cavitas;
     const renderer = async () => {
      const until=performance.now()+15000;
      while(!a.renderer()) { if(performance.now()>until) throw Error('viewer not ready'); await new Promise(ok=>requestAnimationFrame(ok)); }
      return a.renderer();
     };
     await renderer();
     a.setCamera({ angles: oracle ? [[0,0,0],[0,89.9,0],[89.9,0,0],[0,90,0],[35,43,0]][pose%5] : [40 + 13 * pose, 30 - 11 * pose, 0], zoom: 1, offset: [0, 0, 0] });
     await a.settled();
     if (a.frames > 1) {
      const from = pose % (a.frames - 1);
      a.setFrame(from); await a.settled();
      if (pose % 2) { if (!a.setPhase(from, from + 1, 0.37)) throw Error('interpolation refused'); }
     }
     const viewer = await renderer();
     if (regionOnly) viewer.subject.traverse(o => { if (o.material?.userData.imposter) o.material.visible = false; });
     if(oracle){
      let surface;viewer.subject.traverse(o=>{if(o.material?.userData.region && o.layers.mask!==8)surface=o;});
      const u=surface.material.uniforms;
      if(u.regionLow.value.toArray().some((x,a)=>Math.abs(x-expectedOrigin[a])>1e-6))throw Error('Crop ignored the requested window origin');
      const centre=surface.position.clone().addVectors(u.regionLow.value,u.regionHigh.value).multiplyScalar(.5).applyMatrix3(u.toFrac.value.clone().invert());
      const view=viewer.getView();viewer.stand([-centre.x,-centre.y,-centre.z,...view.slice(3)]);
     }
     let exactProbe;
     if(oracle && pose%5===0){
      let surface;viewer.subject.traverse(o=>{if(o.material?.userData.region && o.layers.mask!==8)surface=o;});
      if(surface.material.uniforms.regionHigh.value.x>1){
       const cart=surface.material.uniforms.toFrac.value.clone().invert();
       const ray=surface.position.clone().set(0,0,1).applyMatrix3(cart).normalize();
       const q=viewer.subject.parent.quaternion.clone().setFromUnitVectors(ray,ray.clone().set(0,0,-1));
       const view=viewer.getView();viewer.stand([...view.slice(0,4),...q.toArray()]);viewer.draw(true);
       const world=ray.clone().set(1,.15,.5).applyMatrix3(cart),p=viewer.project(world.toArray());
       const shift=ray.clone().set(Math.floor(p.x)+.5-p.x,-(Math.floor(p.y)+.5-p.y),0).multiplyScalar(viewer.perPixel()).applyQuaternion(q.clone().invert());
       viewer.stand([view[0]+shift.x,view[1]+shift.y,view[2]+shift.z,view[3],...q.toArray()]);
       exactProbe={x:Math.floor(p.x),y:Math.floor(p.y)};
      }
     }
     viewer.draw(true);
     const allocations = { ...window.__surfaceAllocations };
     viewer.draw(true);
     const reused = JSON.stringify(allocations) === JSON.stringify(window.__surfaceAllocations ?? {});
     let shot;
     if (backend === 'webgpu') {
      if (a.renderedBy().backend !== 'webgpu') throw Error(a.renderedBy().reason);
      shot = await a.webGpuPicture(true);
      if (tiles) {
       // Against the picture taken in one piece: like a tile, and unlike the frame read back, it reads the finest field.
       const read = canvas => canvas.getContext('2d').getImageData(0,0,shot.width,shot.height).data;
       const whole = read(await viewer.picture()), tiled = read(await viewer.tiledPicture(shot.width, shot.height, 97));
       let different=0;
       for(let i=0;i<tiled.length;i+=4) if([0,1,2].some(c=>tiled[i+c]!==whole[i+c])) different++;
       // An atom's or a hairline's edge may round otherwise in a tile, as tiled-pictures.check.mjs allows.
       if(different>8) throw Error('tiled picture differs in '+different+' pixels '+JSON.stringify(a.renderedBy()));
      }
      if (lifecycle) {
       const generation=window.__surfaceDeviceGeneration;
       const materials = () => { const answer=[]; a.renderer().subject.traverse(o=> {
        if(o.material?.userData.region && !o.material.defines?.SURFACE_PASS) answer.push(Object.fromEntries(['groupOpacity','regionFade','fogLevel','fogNear','fogFar','lightFloor','lightDirection','regionMix'].map(n=>[n,o.material.uniforms[n]?.value?.toArray?.()??o.material.uniforms[n]?.value])));
       }); return answer; };
       const before = { materials:materials(), fading:a.fading(), view: a.renderer().getView(), camera: a.camera(), bytes:a.webGpuBytes() };
       a.loseWebGpu();
       const until=performance.now()+15000;
       while(window.__surfaceDeviceGeneration===generation || a.renderedBy().backend!=='webgpu') {
        if(performance.now()>until) throw Error('device did not rebuild: '+a.renderedBy().reason);
        await new Promise(ok=>setTimeout(ok,20));
       }
       await a.settled();
       if (regionOnly) { a.renderer().subject.traverse(o => { if (o.material?.userData.imposter) o.material.visible = false; }); a.renderer().draw(true); }
       const restored=await a.webGpuPicture(true);
       let different=0;
       for(let i=0;i<restored.pixels.length;i++) if(restored.pixels[i]!==shot.pixels[i]) different++;
       if(different) await window.__saveLost({ before: Array.from(shot.pixels), after: Array.from(restored.pixels) });
       if(different) throw Error('lost-device picture differs in '+different+' channels '+JSON.stringify({ before, after: { materials:materials(), view:a.renderer().getView(),camera:a.camera(),bytes:a.webGpuBytes(),fading:a.fading() } }));
      }
     } else {
      const canvas = viewer.getCanvas(), gl = canvas.getContext('webgl2');
      const raw = new Uint8Array(canvas.width * canvas.height * 4), pixels = new Uint8Array(raw.length);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      for (let y = 0; y < canvas.height; y++) pixels.set(raw.subarray((canvas.height - 1 - y) * canvas.width * 4, (canvas.height - y) * canvas.width * 4), y * canvas.width * 4);
      shot = { width: canvas.width, height: canvas.height, pixels };
     }
     let hidden;
     if(hiddenOracle){
      let red=0;for(let i=0;i<shot.pixels.length;i+=4)if(shot.pixels[i]>shot.pixels[i+2]+8 && shot.pixels[i]>shot.pixels[i+1]+8)red++;
      if(red)throw Error('Hidden red label won '+red+' pixels');hidden={red};
     }
     let seam;
     if(oracle){
      let mesh;viewer.subject.traverse(o=>{if(o.material?.userData.region && o.layers.mask!==8)mesh=o;});
      if(!mesh)throw Error('Missing seam fixture surface');
      const u=mesh.material.uniforms,low=u.regionLow.value,high=u.regionHigh.value,camera=viewer.three;
      const inverse=mesh.matrixWorld.clone().invert(),toFrac=u.toFrac.value,mask=new Uint8Array(shot.width*shot.height);
      const a=mesh.position.clone(),direction=a.clone(),o=a.clone(),d=a.clone(),end=a.clone();
      const cut=u.regionCut.value,cutOn=u.regionCutOn.value;
      // Independent simplex reference: solve six 3x3 bases, rather than the shader's sorting network.
      // Integer modulo applies to global coordinates; this checks the one-cell reduction and halo path too.
      const shape=u.regionShapeA.value,nx=shape.x,ny=shape.y,nz=shape.z,raw=u.regionFieldA.value.image.data;
      const beta=a.clone(),tetras=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]].map(axes=>{
       const b=[0,0,0],c=[0,0,0];b[axes[0]]=1;c[axes[0]]=c[axes[1]]=1;
       return {vertices:[[0,0,0],b,c,[1,1,1]],inverse:toFrac.clone().set(b[0],c[0],1,b[1],c[1],1,b[2],c[2],1).invert()};
      });
      const scalarAt=f=>{
       const px=f.x*nx-.5,py=f.y*ny-.5,pz=f.z*nz-.5,bx=Math.floor(px),by=Math.floor(py),bz=Math.floor(pz);
       for(const t of tetras){
        beta.set(px-bx,py-by,pz-bz).applyMatrix3(t.inverse);const w0=1-beta.x-beta.y-beta.z;
        if(Math.min(w0,beta.x,beta.y,beta.z)<-1e-9)continue;
        let value=0;
        for(let c=0;c<4;c++){
         const v=t.vertices[c],x=((bx+v[0])%nx+nx)%nx,y=((by+v[1])%ny+ny)%ny,z=((bz+v[2])%nz+nz)%nz;
         value+=(c===0?w0:c===1?beta.x:c===2?beta.y:beta.z)*raw[((x*ny+y)*nz+z)*4]/255;
        }
        return value;
       }
       throw Error('Reference point not in a simplex');
      };
      const margin=2/255; // Exclude two UNORM code values around the level, not a spatial seam band.
      let exactFace=0,exactCellFaceChecked=false;
      for(let y=0;y<shot.height;y++)for(let x=0;x<shot.width;x++){
       a.set(2*(x+.5)/shot.width-1,1-2*(y+.5)/shot.height,-1).unproject(camera);
       if(camera.isOrthographicCamera){direction.set(0,0,-1).transformDirection(camera.matrixWorld);}else{direction.copy(a).sub(camera.position).normalize();a.copy(camera.position);}
       a.applyMatrix4(inverse);direction.transformDirection(inverse);o.copy(a).applyMatrix3(toFrac);d.copy(direction).applyMatrix3(toFrac);
       if(exactProbe?.x===x&&exactProbe?.y===y){
        if(Math.abs(o.x-1)>1e-5||Math.abs(d.x)>1e-8)throw Error('Probe missed exact cell face: '+o.x+'/'+d.x);
        const rgba=shot.pixels.subarray(4*(y*shot.width+x),4*(y*shot.width+x)+3);
        if([...rgba].every(c=>c>252))throw Error('Background on exact internal cell face');
        exactCellFaceChecked=true;
       }
       let near=0,far=Infinity;
       for(let axis=0;axis<3;axis++){
        const origin=o.getComponent(axis),ray=d.getComponent(axis),lo=low.getComponent(axis),hi=high.getComponent(axis);
        if(Math.abs(ray)<1e-10){if(origin<lo||origin>hi)far=-1;continue;}
        const t0=(lo-origin)/ray,t1=(hi-origin)/ray;near=Math.max(near,Math.min(t0,t1));far=Math.min(far,Math.max(t0,t1));
       }
       if(cutOn){const side=cut.x*a.x+cut.y*a.y+cut.z*a.z-cut.w,rate=cut.x*direction.x+cut.y*direction.y+cut.z*direction.z;
        if(Math.abs(rate)<1e-10){if(side>0)far=-1;}else if(rate>0)far=Math.min(far,-side/rate);else near=Math.max(near,-side/rate);}
       if(far<=near)continue;
       mask[y*shot.width+x]=1;end.copy(o).addScaledVector(d,near);
       const isSolid=f=>u.regionInvert.value>.5?scalarAt(f)<.5-margin:scalarAt(f)>.5+margin;
       let solid=isSolid(end);
       if(!solid){end.copy(o).addScaledVector(d,(near+far)/2);solid=isSolid(end);}
       if(!solid&&Math.abs(d.x)>1e-12){const t=(1-o.x)/d.x;if(t>=near&&t<=far){end.copy(o).addScaledVector(d,t);solid=isSolid(end);}}
       if(solid)mask[y*shot.width+x]=2;
       if(Math.abs(end.x-1)<.025&&high.x>1)exactFace++;
      }
      let checked=0,background=0,sectionLine=0;
      for(let y=2;y<shot.height-2;y++)for(let x=2;x<shot.width-2;x++){
       const at=y*shot.width+x;let inner=true;
       for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)inner&&=mask[at+dy*shot.width+dx]>0;
       if(!inner)continue;const rgba=shot.pixels.subarray(4*at,4*at+4);
       if(mask[at]===2){checked++;if(rgba[0]>252&&rgba[1]>252&&rgba[2]>252)background++;}
       if(rgba[0]>150&&rgba[1]<100&&rgba[2]<100)sectionLine++;
      }
      if(checked<100||background)throw Error('Analytic solid silhouette: '+JSON.stringify({checked,background,sectionLine,exactFace}));
      if(exactProbe&&!exactCellFaceChecked)throw Error('Exact cell face probe outside picture');
      // Only the red-line seam fixtures encode their section border in this colour.
      if(expectSections && pose%5===4 && sectionLine<20)throw Error('Missing 3D/2D border inside channel: '+sectionLine);
      seam={checked,background,sectionLine,exactFace,exactCellFaceChecked,fieldMargin:margin};
     }
     let encoded = '';
     for (let i = 0; i < shot.pixels.length; i += 32768) encoded += String.fromCharCode(...shot.pixels.subarray(i, i + 32768));
     return { width: shot.width, height: shot.height, pixels: btoa(encoded), seam, hidden, allocations, reused, bytes: a.webGpuBytes(), drawn: a.renderedBy() };
    }, { backend, pose, oracle:process.env.ORACLE==='1', hiddenOracle:process.env.HIDDEN_ORACLE==='1', expectedOrigin:cases[name].window?.origin??[0,0,0],expectSections:name.startsWith('seam-')&&cases[name].regionOutline!=='none', regionOnly: process.env.REGION_ONLY === '1', tiles: process.env.TILES === '1', lifecycle: process.env.LIFECYCLE === '1' && pose === poses-1 });
    if (backend === 'webgpu' && !process.env.BUNDLE && !(document.frames?.count > 1) && process.env.TILES !== '1' && process.env.LIFECYCLE !== '1') {
     // A pose with more edge blocks to march again may lengthen their lists; the targets and the fields stay.
     const { textures, uploaded } = result.allocations;
     firstAllocations ??= { textures, uploaded };
     assert.deepEqual({ textures, uploaded }, firstAllocations, `${name}/${pose}: surface allocation on camera motion`);
    }
    assert.ok(process.env.BUNDLE || result.reused, `${name}/${pose}: surface GPU allocation on a repeated present`);
    assert.deepEqual([result.width, result.height], [width, height]);
    const pixels = Buffer.from(result.pixels, 'base64'); delete result.pixels;
    const folder = `${output}/${name}/round-${round}`; mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/${backend}-${pose}.rgba`, pixels);
    pictures[backend].push({ pixels, ...result });
   }
   assert.deepEqual(errors, [], `${name}/${backend}: browser errors`);
   await page.close();
  }
  for (let pose = 0; pose < poses; pose++) {
   const gl = pictures.webgl?.[pose], gpu = pictures.webgpu?.[pose];
   if (process.env.REFERENCE && gpu) {
    const prior = readFileSync(`${process.env.REFERENCE}/${name}/round-${round}/webgpu-${pose}.rgba`);
    assert.equal(diff(prior, gpu.pixels).different, 0, `${name}/${pose}: changed from the WebGPU reference`);
   }
   if(!gl||!gpu){
    const {pixels:_pixels,...details}=gpu??gl;
    const result={round,name,pose,backend:gpu?'webgpu':'webgl',...details};results.push(result);console.log(JSON.stringify(result));continue;
   }
   const comparison = diff(gl.pixels, gpu.pixels);
   // The existing GPU parity suite permits 1% coverage difference between the two rasterizers.
   assert.ok(comparison.coverage <= width * height * 0.01, `${name}/${pose}: coverage ${comparison.coverage}`);
   const { pixels: _pixels, ...details } = gpu;
   const result = { round, name, pose, ...comparison, ...details };
   results.push(result); console.log(JSON.stringify(result));
  }
 }
} finally {
 mkdirSync(output, { recursive: true }); writeFileSync(`${output}/result.json`, JSON.stringify(results, null, 2));
 await browser?.close(); server.close();
}
