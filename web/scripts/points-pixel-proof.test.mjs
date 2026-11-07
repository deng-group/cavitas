/** The CPU regime proof is checked against the production GPU pixel-radius arithmetic. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

async function compiled(path) {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, format: "esm", write: false, logLevel: "error" });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);
}
const { pixelRegime } = await compiled("../src/viewer/points/pixel-regime.ts");
const { FRAME_GROUP, VIEW } = await compiled("../src/viewer/gpu/shader-common.ts");
let seed = 419;
const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
const cases = [], input = [];
for (let index = 0; index < 2048; index++) {
  const width = 4 + Math.floor(random() * 8192), height = 4 + Math.floor(random() * 8192);
  const projection = Array(16).fill(0); projection[0] = 10 ** (-8 + random() * 16); projection[5] = 10 ** (-8 + random() * 16);
  projection[15] = index % 7 ? 1 : 0;
  const pixel = Math.max(Math.fround(2 / width) / Math.fround(projection[0]), Math.fround(2 / height) / Math.fround(projection[5]));
  const radius = Math.fround(pixel * 1.25 * (1 + (random() * 128 - 64) * 2 ** -23));
  const other = Math.fround(radius * (index % 2 ? 1.7 : 0.8));
  const regime = pixelRegime(projection, [width, height], [{ radius }, { radius: other }], 1.25);
  cases.push({ regime });
  input.push(Math.fround(projection[0]), Math.fround(projection[5]), Math.fround(2 / width), Math.fround(2 / height), radius, other, projection[15], 0);
}
const server = createServer((req, res) => res.end("<!doctype html><title>Quad regime proof</title>"));
await new Promise(resolve => server.listen(9889, "127.0.0.1", resolve));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); await page.goto("http://127.0.0.1:9889");
      for (let round = 0; round < 5; round++) {
        const result = await page.evaluate(async ({ source, input, count }) => {
          const adapter = await navigator.gpu.requestAdapter(); const device = await adapter.requestDevice(); device.pushErrorScope("validation");
          const module = device.createShaderModule({ code: `${source}
var<private> frame: Frame;
var<private> group: Group;
@group(0) @binding(0) var<storage, read> input: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> output: array<vec2f>;
@compute @workgroup_size(64) fn check(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${count}u) { return; }
  let a = input[2u * id.x]; let b = input[2u * id.x + 1u];
  frame.projection[0][0] = a.x; frame.projection[1][1] = a.y; frame.projection[3][3] = b.z;
  frame.pixel = a.zw;
  output[id.x] = vec2f(min(b.x, b.y), max(b.x, b.y)) / pixelAt(-2.0);
}` });
          const data = device.createBuffer({ size: input.length * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(data, 0, new Float32Array(input));
          const output = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
          const read = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          const pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "check" } });
          const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [data, output].map((buffer, binding) => ({ binding, resource: { buffer } })) });
          const encoder = device.createCommandEncoder(); const pass = encoder.beginComputePass(); pass.setPipeline(pipeline);
          pass.setBindGroup(0, group); pass.dispatchWorkgroups(count / 64); pass.end(); encoder.copyBufferToBuffer(output, 0, read, 0, count * 8);
          device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
          const values = Array.from(new Float32Array(read.getMappedRange())); read.unmap(); const error = await device.popErrorScope();
          for (const buffer of [data, output, read]) buffer.destroy(); device.destroy();
          return { values, error: error?.message ?? null, vendor: adapter.info.vendor, architecture: adapter.info.architecture };
        }, { source: FRAME_GROUP + VIEW, input, count: cases.length });
        assert.equal(result.error, null);
        let quads = 0, points = 0;
        for (let index = 0; index < cases.length; index++) {
          const [small, large] = result.values.slice(2 * index, 2 * index + 2);
          if (cases[index].regime === "quads") { quads++; assert(Number.isFinite(small) && small > 1.25, `unsafe quad mode ${index}: ${small}`); }
          if (cases[index].regime === "points") { points++; assert(Number.isFinite(large) && large <= 1.25, `unsafe point mode ${index}: ${large}`); }
        }
        assert(quads > 200 && points > 200 && quads + points < cases.length - 400, "exercise both proofs and conservative fallbacks");
        console.log(JSON.stringify({ launch, round, cases: cases.length, quads, points, vendor: result.vendor, architecture: result.architecture }));
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.close(resolve)); }
console.log("PASS: 25 rounds of 2048 GPU pixel-radius checks; no unsafe point-only or quad-only proof");
