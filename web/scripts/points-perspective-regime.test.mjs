/** Independently evaluate GPU float32 radius tests against the production static perspective proof. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
const bundled = await build({ entryPoints: [fileURLToPath(new URL("../src/viewer/points/perspective-regime.ts", import.meta.url))], bundle: true,
  format: "esm", write: false, logLevel: "error" });
const { perspectivePoints } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);
const server = createServer((req, res) => res.end("<!doctype html><title>Perspective radius bounds</title>"));
await new Promise(resolve => server.listen(9897, "127.0.0.1", resolve));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); await page.goto("http://127.0.0.1:9897");
      for (let round = 0; round < 5; round++) {
        const result = await page.evaluate(async ({ proofSource, seed }) => {
          const prove = eval(`(${proofSource})`), threshold = 1.25;
          const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
          const records = [], claims = [], offsets = []; let proven = 0, declined = 0;
          for (let c = 0; c < 100; c++) {
            const world = [1e-40,1e-20,1e-3,1,1e3,1e20,1e30][c%7], scale = world<1e-30 ? 1e30 : 1/world, angle = random() * 6.28;
            const centre = c % 4 === 0 ? [0, 0, 0] : [1e6 * world, -3e5 * world, 2e5 * world];
            const half = [2, 3, 5].map(x => x * world);
            const bounds = { lower: centre.map((x, a) => x - half[a]), upper: centre.map((x, a) => x + half[a]) };
            const m = Array.from(new Float32Array([Math.cos(angle)*scale,0,-Math.sin(angle)*scale,0, 0,scale,0,0,
              Math.sin(angle)*scale,0,Math.cos(angle)*scale,0, 0,0,0,1]));
            const depth = c % 11 === 0 ? 1 : 100;
            m[14] = Math.fround(-depth - m[2]*centre[0] - m[6]*centre[1] - m[10]*centre[2]);
            const p = Array.from(new Float32Array([1.8,0,0,0,0,2.4,0,0,0,0,-1,-1,0,0,-0.2,0]));
            const size = c % 2 ? [2000,1240] : [400,300], pixel = size.map(x => Math.fround(2/x));
            let nearest = Infinity;
            const points = [];
            for (let i=0;i<48;i++) {
              const q = centre.map((x,a) => Math.fround(x + half[a] * (i<8 ? ((i>>a)&1 ? 1 : -1) : 2*random()-1)));
              points.push(q); nearest = Math.min(nearest, -(m[2]*q[0]+m[6]*q[1]+m[10]*q[2]+m[14]));
            }
            const radius = Math.fround(Math.max(1e-8, nearest) * Math.max(pixel[0]/p[0],pixel[1]/p[5]) * threshold * [0.3,0.98,0.9999,0.999999,1.000001,2][c%6]);
            const claim = prove(p,size,m,bounds,[{radius}],threshold); claims.push(claim); offsets.push(points.length);
            if(claim) proven++; else declined++;
            for(const q of points) records.push(...m,...p,...q,radius,...pixel,0,0);
          }
          const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice(); device.pushErrorScope("validation");
          const module = device.createShaderModule({ code: `
struct Probe { m:mat4x4f, p:mat4x4f, point:vec4f, pixel:vec2f, padding:vec2f };
@group(0) @binding(0) var<storage,read> probes:array<Probe>;
@group(0) @binding(1) var<storage,read_write> radii:array<f32>;
@compute @workgroup_size(64) fn check(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&probes)){return;}
  let s=probes[id.x];let c=(s.m*vec4f(s.point.xyz,1.0)).xyz;
  let pixel=max(s.pixel.x/s.p[0][0],s.pixel.y/s.p[1][1])*max(-c.z,0.0);
  radii[id.x]=s.point.w/pixel;
}` });
          const input = new Float32Array(records), count = records.length/40;
          const data = device.createBuffer({ size:input.byteLength, usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST });
          const output = device.createBuffer({ size:count*4, usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC });
          const read = device.createBuffer({ size:count*4, usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(data,0,input);
          const pipeline=device.createComputePipeline({layout:"auto",compute:{module,entryPoint:"check"}});
          const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[data,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
          encoder.copyBufferToBuffer(output,0,read,0,count*4);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
          const values=new Float32Array(read.getMappedRange());let at=0,largest=0,checked=0;
          for(let c=0;c<claims.length;c++)for(let i=0;i<offsets[c];i++,at++)if(claims[c]){
            if(!(values[at]<=threshold))throw new Error(`false proof: case${c}, radius${values[at]}`);
            largest=Math.max(largest,values[at]);checked++;
          }
          read.unmap();const error=await device.popErrorScope();for(const buffer of[data,output,read])buffer.destroy();device.destroy();
          return{proven,declined,checked,largest,error:error?.message??null};
        }, { proofSource:perspectivePoints.toString(),seed:931+launch*5+round });
        assert.equal(result.error,null);assert(result.proven>=8&&result.declined>=8);assert(result.checked>=384);
        console.log(JSON.stringify({launch,round,...result}));
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve=>server.close(resolve)); }
console.log("PASS:25 independent GPU rounds over AABB corners/interiors, threshold boundaries, rotations and cancellation");
