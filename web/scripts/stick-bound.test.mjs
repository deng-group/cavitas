/** Production GPU end bounds checked against independent double-precision cylinder geometry. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/viewer/points/wgsl-stick-bound.ts", import.meta.url))],
  bundle: true, format: "esm", write: false, logLevel: "error" });
const { STICK_BOUND } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);
let seed = 419;
const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
const cases = [];
for (let index = 0; index < 2048; index++) {
  const scale = 10 ** (-4 + random() * 10);
  const a = [random(), random(), -1 - random()].map(value => Math.fround(value * scale));
  const b = a.map(value => Math.fround(value + (random() - 0.5) * scale));
  const radius = Math.fround((0.01 + random()) * scale);
  const covers = [Math.fround(random() * scale * 2), Math.fround(random() * scale * 2)];
  const pixel = Math.fround(scale * (index % 2 ? 1e-5 : 0.01));
  cases.push({ a, b, radius, covers, pixel });
}
for (const [a, b, radius, covers] of [
  [[0,0,-2], [0,0,-2], 1, [0.1,0.1]],
  [[0,0,-2], [1e-7,0,-2], 1, [2,2]],
  [[0,0,-2], [1,0,-2], 1, [1,1]],
  [[0,0,-2], [1,0,-2], 1, [0,0]],
  [[1e6,1e6,-1e6], [1e6+1,1e6,-1e6], 0.1, [1,1]],
  [[0,0,-2], [1,0,-2], 0.1, [0.6,0.6]],
  [[0,0,-2], [1,0,-2], 0.1, [0.2,0.2]],
  [[0,0,-2], [1,0,-2], 0, [0.2,0.2]],
]) cases.push({ a: a.map(Math.fround), b: b.map(Math.fround), radius, covers, pixel: 0.01 });
const input = cases.flatMap(({ a, b, radius, covers, pixel }) => [...a, radius, ...b, pixel, ...covers, 0, 0]);
const server = createServer((req, res) => res.end("<!doctype html><title>Bond bound check</title>"));
await new Promise(resolve => server.listen(9886, "127.0.0.1", resolve));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); await page.goto("http://127.0.0.1:9886");
      for (let round = 0; round < 5; round++) {
        const result = await page.evaluate(async ({ source, input, count }) => {
          const adapter = await navigator.gpu.requestAdapter(); const device = await adapter.requestDevice();
          device.pushErrorScope("validation");
          const code = `@group(0) @binding(0) var<storage, read> input: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> output: array<vec2f>;
var<private> pixel: f32;
const MARGIN = 0.71;
fn pixelAt(z: f32) -> f32 { return pixel; }
${source}
@compute @workgroup_size(64) fn check(@builtin(global_invocation_id) id: vec3u) {
 if (id.x >= ${count}u) { return; }
 let a = input[id.x * 3u]; let b = input[id.x * 3u + 1u]; let covers = input[id.x * 3u + 2u].xy;
 pixel = b.w;
 output[id.x] = stickBound(a.xyz, b.xyz, covers, a.w);
}`;
          const data = device.createBuffer({ size: input.length * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(data, 0, new Float32Array(input));
          const output = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
          const read = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          const pipeline = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "check" } });
          const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [data, output].map((buffer, binding) => ({ binding, resource: { buffer } })) });
          const encoder = device.createCommandEncoder(); const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(count / 64)); pass.end();
          encoder.copyBufferToBuffer(output, 0, read, 0, count * 8); device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ); const values = Array.from(new Float32Array(read.getMappedRange()));
          read.unmap(); const error = await device.popErrorScope();
          for (const buffer of [data, output, read]) buffer.destroy();
          device.destroy(); return { values, error: error?.message ?? null, adapter: adapter.info.description };
        }, { source: STICK_BOUND, input, count: cases.length });
        assert.equal(result.error, null);
        let shortened = 0, hidden = 0;
        for (let index = 0; index < cases.length; index++) {
          const { a, b, radius, covers } = cases[index];
          const trim = result.values.slice(2 * index, 2 * index + 2);
          for (let end = 0; end < 2; end++) {
            assert(Number.isFinite(trim[end]) && trim[end] >= 0);
            if (trim[end] > 0) {
              shortened++;
              // Every point on the removed cylinder section is inside the end sphere, even at its farthest ring.
              assert(trim[end] ** 2 + radius ** 2 < covers[end] ** 2, `unsafe end ${index}:${end}`);
            }
          }
          const span = Math.hypot(...a.map((value, axis) => value - b[axis]));
          if (span > 1e-6 && trim[0] + trim[1] >= span) {
            hidden++;
            for (let t = 0; t <= 32; t++) {
              const down = span * t / 32;
              assert(down ** 2 + radius ** 2 < covers[0] ** 2 || (span - down) ** 2 + radius ** 2 < covers[1] ** 2);
            }
          }
        }
        assert(shortened > 1000 && hidden > 100, "exercise useful shortening and wholly hidden bonds");
        console.log(JSON.stringify({ launch, round, cases: cases.length, shortened, hidden, adapter: result.adapter }));
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.close(resolve)); }
console.log("PASS: 25 GPU rounds of 2056 independent cylinder coverage proofs");
