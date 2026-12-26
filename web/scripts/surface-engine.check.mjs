/** Compile a second field/style against the shared engine and compare depths to an analytic sphere. */
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const output = resolve(process.argv[2] ?? 'web/artifacts/region-webgpu/engine');
mkdirSync(output, { recursive: true });
// This fixture supplies a scalar field and a drawing style. It imports the production march verbatim.
const entry = `
import { SurfaceEngine } from ${JSON.stringify(resolve(import.meta.dirname, '../src/viewer/gpu/surface-engine.ts'))};
import { SURFACE_TRAVERSAL, SURFACE_OUTPUT } from ${JSON.stringify(resolve(import.meta.dirname, '../src/viewer/gpu/shader-surface.ts'))};
import { FRAME_GROUP, VIEW } from ${JSON.stringify(resolve(import.meta.dirname, '../src/viewer/gpu/shader-common.ts'))};
import {fieldOf,gpuField} from ${JSON.stringify(resolve(import.meta.dirname, '../src/viewer/gl/region-fields.ts'))};
window.checkSurface = async () => {
 let fieldBytesChecked=0;
 for(let round=0;round<5;round++)for(let pose=0;pose<5;pose++){
  const shape=[7,6,5],labels=Uint8Array.from({length:210},(_,i)=>((i+pose*31+round*17)%11)<3?1:0);
  const grid={dtype:'u8',shape:[labels.length],chunks:[btoa(String.fromCharCode(...labels))],grid:shape};
  const cpu=fieldOf(grid),gpu=await gpuField(grid);
  if(!gpu)throw Error('GPU field preparation unavailable');
  for(let i=0;i<cpu.length;i++)if(cpu[i]!==gpu[i])throw Error('Periodic CPU/GPU field byte '+i+': '+cpu[i]+'/'+gpu[i]);
  fieldBytesChecked+=cpu.length;
 }
 const adapter = await navigator.gpu.requestAdapter(); const device = await adapter.requestDevice();
 const errors = []; device.addEventListener('uncapturederror', e => errors.push(e.error.message));
 // Readback is diagnostic-only: normal engine layers need no copy usage.
 const create = device.createTexture.bind(device);
 device.createTexture = desc => create({ ...desc, usage: desc.usage | GPUTextureUsage.COPY_SRC });
 const engine = new SurfaceEngine(device);
 const I = 'mat4x4f(vec4f(1,0,0,0),vec4f(0,1,0,0),vec4f(0,0,1,0),vec4f(0,0,0,1))';
 const code = FRAME_GROUP + '\\n@group(0) @binding(0) var<uniform> frame: Frame;\\n@group(0) @binding(1) var<uniform> group: Group;\\n' + VIEW + SURFACE_TRAVERSAL + SURFACE_OUTPUT + \`\n
 struct Pixel { @builtin(position) position: vec4f };
 @vertex fn vertex(@builtin(vertex_index) i: u32) -> Pixel {
  let p = array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3)); return Pixel(vec4f(p[i],0,1));
 }
 fn surfaceConfig() -> SurfaceConfig {
  var inverse = \${I}; inverse[3] = vec4f(0.5,0.5,2,1);
  return SurfaceConfig(inverse, \${I}, 0.01,vec3f(0),vec3f(1),vec4f(0),0.0);
 }
 fn surfaceWithin(f: vec3f) -> f32 { return group.opacity - length(f - vec3f(0.5)); }
 fn surfaceCrossing(o: vec3f, d: vec3f, begin: f32, far: f32, step: f32, inward: bool, onWall: bool) -> Crossing {
  var before = begin;
  var pastBefore = 0.0;
  for (var i = 0; ; i++) {
   let t = min(begin + f32(i) * step, far);
   let past = surfaceWithin(o + d * t);
   if ((past >= 0.0) == inward && !(i == 0 && onWall)) { return Crossing(true, i == 0, before, t, pastBefore, past, false, vec2u(0u), vec3f(0.0)); }
   if (t >= far) { break; }
   before = t;
   pastBefore = past;
  }
  return Crossing(false, false, begin, begin, 0.0, 0.0, false, vec2u(0u), vec3f(0.0));
 }
 fn surfaceBeside(met: Crossing, o: vec3f, d: vec3f, t: f32) -> f32 { return surfaceWithin(o + d * t); }
 fn surfacePosition(p: vec4f) -> vec4f { return p; }
 fn surfaceSample(hit: SurfaceHit) -> SurfaceSample {
  let normal = normalize(hit.f - vec3f(0.5));
  return SurfaceSample(vec4f(normal * 0.5 + 0.5,1), -hit.view.z, vec2u(7,9));
 }
 \`;
 const module = device.createShaderModule({ code });
 const diagnostics = await module.getCompilationInfo();
 if (diagnostics.messages.some(m => m.type === 'error')) throw Error(JSON.stringify(diagnostics.messages));
 const layout = device.createBindGroupLayout({ entries: [
  { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
  { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { hasDynamicOffset: true } },
 ] });
 const frame = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
 const group = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
 const f = new Float32Array(64); f.set([2,0,0,0,0,2,0,0,0,0,-0.5,0,0,0,-1,1]); f.set([2/96,2/64,96,64,0,0,96,64],16);
 const g = new Float32Array(64); g.set([1,0,0,0,0,1,0,0,0,0,1,0,-0.5,-0.5,-2,1]);
 device.queue.writeBuffer(frame,0,f); device.queue.writeBuffer(group,0,g);
 const key = {}, program = { code, layout, labels: true };
 const bind = engine.bind(key,layout,[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:group,size:256}}]);
 // Capture the producer's R32F/labels through a diagnostic replacement of target creation.
 // The view-to-texture link is kept by wrapping the fixture device, never by product code.
 const textures = [];
 const make = device.createTexture.bind(device); device.createTexture = desc => { const t=make(desc); textures.push(t); return t; };
 const layer = engine.layer(key,96,64,true);
 const buffer = device.createBuffer({ size:128*128*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ });
 const labelBuffer = device.createBuffer({ size:256*128,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ });
 let observedWorst=0,samples=0;
 for(let round=0;round<5;round++) for(let pose=0;pose<5;pose++) {
  const radius=0.24+pose*0.01; g[16]=radius; device.queue.writeBuffer(group,0,g);
  const command = device.createCommandEncoder(); engine.build(command,program,layer,bind,0,96,64);
  command.copyTextureToBuffer({texture:textures[1]},{buffer,bytesPerRow:512},[128,128]);
  command.copyTextureToBuffer({texture:textures[2]},{buffer:labelBuffer,bytesPerRow:256},[128,128]);
  device.queue.submit([command.finish()]); await buffer.mapAsync(GPUMapMode.READ); await labelBuffer.mapAsync(GPUMapMode.READ);
  const depths = new Float32Array(buffer.getMappedRange()), labels = new Uint8Array(labelBuffer.getMappedRange());
  let compared=0, worst=0;
  for(let y=0;y<64;y++) for(let x=0;x<96;x++) {
   const a=(x+0.5)/96-0.5,b=0.5-(y+0.5)/64,r=radius*radius-a*a-b*b;
   const d=depths[y*128+x];
   if(r>0.001) {
    const error=Math.abs(d-(1.5-Math.sqrt(r))); worst=Math.max(worst,error); compared++;
    if(error>0.00017)throw Error('sphere first hit: '+error);
    if(labels[y*256+x*2]!==7||labels[y*256+x*2+1]!==9)throw Error('labels');
   } else if(r< -0.001 && d!==0)throw Error('outside sphere');
  }
  observedWorst=Math.max(observedWorst,worst); samples+=compared;
  buffer.unmap(); labelBuffer.unmap();
  if(compared<1000)throw Error('empty analytic fixture');
  if(engine.layer(key,96,64,true)!==layer)throw Error('layer allocation');
  if(textures.length!==3)throw Error('per-present texture allocation');
 }
 await device.queue.onSubmittedWorkDone();
 const held=engine.held(); engine.dispose(); frame.destroy(); group.destroy(); buffer.destroy(); labelBuffer.destroy();
 if(errors.length)throw Error(errors.join('\\n'));
 device.destroy(); return { comparisons:25, fieldBytesChecked, held, analyticDepthTolerance:0.00017, observedWorst, samples };
};
`;
writeFileSync(`${output}/fixture.ts`, entry);
await build({ configFile: false, logLevel: 'error', build: { outDir: `${output}/bundle`, emptyOutDir: true,
 lib: { entry: `${output}/fixture.ts`, name: 'SurfaceCheck', formats: ['iife'], fileName: () => 'fixture.js' } } });
const script = readFileSync(`${output}/bundle/fixture.js`, 'utf8');
const server = createServer((_, res) => { res.setHeader('Content-Type','text/html'); res.end(`<script>${script}</script>`); });
await new Promise(ok => server.listen(0,'127.0.0.1',ok));
let browser;
try {
 browser = await chromium.launch(gpuLaunch()); const page=await browser.newPage();
 await page.goto(`http://127.0.0.1:${server.address().port}/`); await logAdapter(page);
 const result=await page.evaluate(()=>window.checkSurface()); assert.equal(result.comparisons,25);
 writeFileSync(`${output}/result.json`,JSON.stringify(result,null,2)); console.log(result);
} finally { await browser?.close(); server.close(); }
