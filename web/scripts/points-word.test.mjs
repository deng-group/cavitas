/** Direct, guarded and local production writers retain exact maxima under races, full caches and partial groups. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/viewer/points/wgsl-word.ts", import.meta.url))],
  bundle: true, format: "esm", write: false, logLevel: "error" });
const { WORD_WRITE, LOCAL_WORD_WRITE } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);
const server = createServer((req, res) => res.end("<!doctype html><title>Pixel word arbitration</title>"));
await new Promise(resolve => server.listen(9892, "127.0.0.1", resolve));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); await page.goto("http://127.0.0.1:9892");
      for (let round = 0; round < 5; round++) {
        const result = await page.evaluate(async ({ source, localSource, seed }) => {
          const adapter = await navigator.gpu.requestAdapter(); const device = await adapter.requestDevice();
          device.pushErrorScope("validation");
          const count = 16377, words = 256;
          const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0);
          const input = new Uint32Array(count * 2);
          // Equal depth bins with different element/shade bits must still compete, including a prefilled word.
          const controls = [[0, 0x100000ff], [1, 0xffffffff], [2, 0], [3, 0x7fffffff], [3, 0x80000001]];
          for (let index = 0; index < count; index++) {
            input[2 * index] = 4 + random() % (words - 4);
            input[2 * index + 1] = random();
          }
          input.set(controls.flat());
          const initial = new Uint32Array(4 * words);
          for (const base of [0, words, 2 * words, 3 * words]) initial.set([0x10000000, 0xfffffff0, 0, 0x80000000], base);
          const shaderCode = `
override SPECIALIZED: bool = false;
override WORD_OFFSET: u32 = 256u;
@group(0) @binding(0) var<storage, read> input: array<vec2u>;
@group(0) @binding(1) var<storage, read_write> pixels: array<atomic<u32>>;
${source}
@compute @workgroup_size(64) fn oracle(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&input)) { return; }
  let item = input[id.x]; atomicMax(&pixels[item.x], item.y);
}
@compute @workgroup_size(64) fn candidate(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  // More distinct keys than cache entries, plus one entirely empty trailing group.
  for (var i = id.x * 512u + lane; i < min((id.x + 1u) * 512u, arrayLength(&input)); i += 64u) {
    let item = input[i]; storeWord(WORD_OFFSET + item.x, item.y);
  }
  flushWords(lane);
}`;
          const modules = [source, localSource].map(writer => device.createShaderModule({ code: shaderCode.replace(source, writer) }));
          const data = device.createBuffer({ size: input.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          const output = device.createBuffer({ size: initial.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
          const read = device.createBuffer({ size: initial.byteLength, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(data, 0, input); device.queue.writeBuffer(output, 0, initial);
          const encoder = device.createCommandEncoder();
          for (const mode of [-1, 0, 1, 2]) {
            const entryPoint = mode === -1 ? "oracle" : "candidate";
            const pipeline = device.createComputePipeline({ layout: "auto", compute: { module: modules[Number(mode === 2)], entryPoint, constants: { SPECIALIZED: 1, WORD_WRITER: Math.max(0, mode), WORD_OFFSET: words * (mode + 1) } } });
            const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [data, output].map((buffer, binding) =>
              ({ binding, resource: { buffer } })) });
            const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(mode === -1 ? Math.ceil(count / 64) : Math.ceil(count / 512) + 1); pass.end();
          }
          encoder.copyBufferToBuffer(output, 0, read, 0, initial.byteLength); device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ); const values = Array.from(new Uint32Array(read.getMappedRange())); read.unmap();
          const error = await device.popErrorScope();
          for (const buffer of [data, output, read]) buffer.destroy(); device.destroy();
          return { error: error?.message ?? null, baseline: values.slice(0, words), candidates: [1, 2, 3].map(base => values.slice(base * words, (base + 1) * words)), count,
            adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture } };
        }, { source: WORD_WRITE, localSource: LOCAL_WORD_WRITE, seed: 419 + launch * 5 + round });
        assert.equal(result.error, null);
        for (const candidate of result.candidates) assert.deepEqual(candidate, result.baseline);
        assert.deepEqual(result.baseline.slice(0, 4), [0x100000ff, 0xffffffff, 0, 0x80000001]);
        assert(result.baseline.filter(value => value !== 0).length > 100, "exercise many independent pixel addresses");
        console.log(JSON.stringify({ launch, round, fragments: result.count, pixels: result.baseline.length, exact: true, adapter: result.adapter }));
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.close(resolve)); }
console.log("PASS: 25 rounds of 16377 writes across three writers; full-cache, partial/empty group and equal-bin controls exact");
