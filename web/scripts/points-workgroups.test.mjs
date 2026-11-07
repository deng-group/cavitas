/** Production indirect dispatch and lane partitions visit every logical tile/atom exactly once. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "../node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const bundled = await build({ entryPoints: [fileURLToPath(new URL("../src/viewer/points/wgsl-workgroups.ts", import.meta.url))], bundle: true,
  format: "esm", write: false, logLevel: "error" });
const { TILE_WORK } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);
const server = createServer((req, res) => res.end("<!doctype html><title>Tile visitation</title>"));
await new Promise(resolve => server.listen(9893, "127.0.0.1", resolve));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      const page = await browser.newPage(); await page.goto("http://127.0.0.1:9893");
      for (let round = 0; round < 5; round++) {
        const result = await page.evaluate(async ({ source, n }) => {
          const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice();
          device.pushErrorScope("validation");
          const table = new Uint32Array(Math.max(2, n * 2)); let slots = 0;
          for (let tile = 0; tile < n; tile++) {
            const count = tile % 31 === 0 ? 257 : tile % 13;
            table.set([slots, count], 2 * tile); slots += count;
          }
          const code = `${source}
@group(0) @binding(0) var<storage, read_write> config: array<u32>;
@group(0) @binding(1) var<storage, read> tiles: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> visits: array<atomic<u32>>;
@compute @workgroup_size(1) fn args() {
  let shape = tileDispatch(config[0]); config[1] = shape.x; config[2] = shape.y; config[3] = shape.z;
}
@compute @workgroup_size(64) fn visit(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) groups: vec3u,
    @builtin(local_invocation_index) lane: u32) {
  let work = tileWork(wg, groups, lane);
  if (work.x >= config[0]) { return; }
  if (work.y == 0u) { atomicAdd(&visits[config[4] + work.x], 1u); }
  let tile = tiles[work.x];
  for (var at = work.y; at < tile.y; at += work.z) { atomicAdd(&visits[tile.x + at], 1u); }
}`;
          const module = device.createShaderModule({ code });
          const entries = ["storage", "read-only-storage", "storage"].map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } }));
          const layout = device.createBindGroupLayout({ entries }), pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
          const tileBuffer = device.createBuffer({ size: table.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(tileBuffer, 0, table);
          let checked = 0;
          for (const batch of [1, 2, 4, 8, 16, 32, 64]) {
            const config = device.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
            device.queue.writeBuffer(config, 0, new Uint32Array([n, 0, 0, 0, slots]));
            const count = Math.max(1, slots + n), outputBytes = count * 4;
            const output = device.createBuffer({ size: outputBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
            const indirect = device.createBuffer({ size: 12, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST });
            const read = device.createBuffer({ size: outputBytes + 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
            const group = device.createBindGroup({ layout, entries: [config, tileBuffer, output].map((buffer, binding) => ({ binding, resource: { buffer } })) });
            const pipelines = ["args", "visit"].map(entryPoint => device.createComputePipeline({ layout: pipelineLayout,
              compute: { module, entryPoint, constants: { TILES_PER_GROUP: batch } } }));
            const encoder = device.createCommandEncoder();
            let pass = encoder.beginComputePass(); pass.setPipeline(pipelines[0]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(1); pass.end();
            encoder.copyBufferToBuffer(config, 4, indirect, 0, 12);
            pass = encoder.beginComputePass(); pass.setPipeline(pipelines[1]); pass.setBindGroup(0, group); pass.dispatchWorkgroupsIndirect(indirect, 0); pass.end();
            encoder.copyBufferToBuffer(output, 0, read, 0, outputBytes); encoder.copyBufferToBuffer(config, 0, read, outputBytes, 32);
            device.queue.submit([encoder.finish()]); await read.mapAsync(GPUMapMode.READ);
            const mapped = read.getMappedRange();
            const values = new Uint32Array(mapped, 0, count), shape = new Uint32Array(mapped, outputBytes + 4, 3);
            for (let at = 0; at < slots + n; at++) if (values[at] !== 1) throw new Error(`batch${batch}: visit${at} was${values[at]}`);
            if (n === 0 && values[0] !== 0) throw new Error("empty dispatch wrote a slot");
            if (shape[0] > 65535 || shape[1] > 65535 || shape[2] !== 1 || shape[0] * shape[1] * batch < n) throw new Error("invalid dispatch extent");
            if (batch === 1 && (shape[0] !== Math.min(n, 65535) || shape[1] !== Math.ceil(n / 65535))) throw new Error("unbatched grid changed");
            checked += slots + n; read.unmap();
            for (const buffer of [config, output, indirect, read]) buffer.destroy();
          }
          const error = await device.popErrorScope(); tileBuffer.destroy(); device.destroy();
          return { n, slots, checked, error: error?.message ?? null, adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture } };
        }, { source: TILE_WORK, n: [0, 1, 129, 65536, 70001][round] });
        assert.equal(result.error, null); console.log(JSON.stringify({ launch, round, ...result }));
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.close(resolve)); }
console.log("PASS: five launches x five rounds, seven batch widths; empty/partial/long tiles and 2D dispatch exact");
