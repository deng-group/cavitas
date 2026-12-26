/**
 * The field a picture marches, made on the card (`gpu/region-bake.ts`), against the page's own cubes and walls (`field-cubes.ts`, `field-walls.ts`).
 *
 * Usage: node web/scripts/region-bake.check.mjs
 *
 * One frame's field: every cube the surface passes through holds the same eight samples, every other the same side and never a longer way than there is, and the walls' slopes and enclosures agree to a few counts of a byte. A played step, at nine places along it, and walls carried by a moving framework: no cube said to be clear has the surface in it, and no block reaches past one that has.
 */
import { build } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const at = (name) => JSON.stringify(resolve(import.meta.dirname, "../src/viewer", name));
const entry = `
import { Matrix3, Vector3, Vector4 } from "three";
import { SurfaceEngine } from ${at("gpu/surface-engine.ts")};
import { RegionBake } from ${at("gpu/region-bake.ts")};
import { fieldCubes } from ${at("field-cubes.ts")};
import { fieldWalls } from ${at("field-walls.ts")};
import { pathWeights } from ${at("glide.ts")};
Object.assign(window, { Matrix3, Vector3, Vector4, SurfaceEngine, RegionBake, fieldCubes, fieldWalls, pathWeights });
`;
const folder = resolve(import.meta.dirname, "../artifacts/region-bake");
mkdirSync(folder, { recursive: true });
writeFileSync(resolve(folder, "fixture.ts"), entry);
const bundled = await build({ configFile: false, logLevel: "error", build: { write: false, minify: false, lib: { entry: resolve(folder, "fixture.ts"), formats: ["iife"], name: "bake" } } });
const code = (Array.isArray(bundled) ? bundled[0] : bundled).output[0].code;
const server = createServer((request, response) => {
  response.setHeader("content-type", request.url === "/bake.js" ? "text/javascript" : "text/html");
  response.end(request.url === "/bake.js" ? code : "<!doctype html><script src=/bake.js></script>");
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const browser = await chromium.launch(gpuLaunch());
try {
  const page = await browser.newPage();
  page.on("console", (message) => { if (message.type() === "error") console.error(message.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await logAdapter(page);
  const report = await page.evaluate(async () => {
    const { Matrix3, Vector3, Vector4, SurfaceEngine, RegionBake, fieldCubes, fieldWalls, pathWeights } = window;
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const faults = [];
    device.addEventListener("uncapturederror", (event) => faults.push(event.error.message));
    // Everything made here is read back, which the viewer never asks for.
    const createTexture = device.createTexture.bind(device);
    const textures = new Map();
    device.createTexture = (description) => {
      const texture = createTexture({ ...description, usage: description.usage | GPUTextureUsage.COPY_SRC });
      textures.set(description.label, texture);
      return texture;
    };
    const engine = new SurfaceEngine(device);
    const bake = new RegionBake(device, engine);
    const size = [44, 40, 36], [nx, ny, nz] = size, count = nx * ny * nz, spacing = 0.25;
    const toFrac = new Matrix3().set(1 / (nz * spacing), 0, 0, 0, 1 / (ny * spacing), 0, 0, 0, 1 / (nx * spacing));
    const wrap = (index, n) => ((index % n) + n) % n;
    const indexOf = (x, y, z) => (wrap(z, nz) * ny + wrap(y, ny)) * nx + wrap(x, nx);
    // Round bodies in a repeating cell, moved along with the frame.
    const bodies = (frame) => {
      const centres = [[0.2 + 0.03 * frame, 0.25, 0.25, 4], [0.7, 0.7 - 0.02 * frame, 0.3, 8], [0.38, 0.7, 0.3 + 0.02 * frame, 3.5], [0.7, 0.25, 0.75, 7 - 0.5 * frame], [0.3, 0.7, 0.75, 5]];
      const data = new Uint8Array(4 * count);
      for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
        let highest = 0;
        for (const [cx, cy, cz, radius] of centres) {
          const away = [(x + 0.5) / nx - cx, (y + 0.5) / ny - cy, (z + 0.5) / nz - cz].map((d, axis) => (d - Math.round(d)) * size[axis]);
          highest = Math.max(highest, 0.5 + (radius - Math.hypot(...away)) / 4);
        }
        data[4 * indexOf(x, y, z)] = Math.round(255 * Math.min(1, Math.max(0, highest)));
      }
      return data;
    };
    const levelOf = (data) => ({ view: engine.field({ key: data, data, size, volume: true, version: 0, name: "check field" }).view, size });
    const read = async (label, stride) => {
      const row = Math.ceil(nx * stride / 256) * 256;
      const buffer = device.createBuffer({ size: row * ny * nz, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture: textures.get(label) }, { buffer, bytesPerRow: row, rowsPerImage: ny }, size);
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const all = new Uint8Array(buffer.getMappedRange()), bytes = new Uint8Array(stride * count);
      for (let line = 0; line < ny * nz; line += 1) bytes.set(all.subarray(line * row, line * row + nx * stride), line * nx * stride);
      buffer.unmap();
      buffer.destroy();
      return bytes;
    };
    const make = (source) => {
      bake.of(source.key ?? "one", source);
      const encoder = device.createCommandEncoder();
      bake.encode(encoder);
      device.queue.submit([encoder.finish()]);
    };
    const still = bodies(0), nothing = new Uint8Array(4);
    const noWarp = { view: engine.field({ key: nothing, data: nothing, size: [1, 1, 1], volume: true, version: 0, name: "check warp" }).view };
    const base = { kind: "one", weights: new Vector4(0, 1, 0, 0), mixing: 0, warp: noWarp.view, warpVersion: 0, moveScale: new Vector3(), toFrac, channels: true };
    const results = {};
    // What a texel says of its cube: samples, or a side and the ways out of it.
    const tops = (bytes, cube) => { let some = 0, all = 128; for (let b = 0; b < 8; b += 1) { some |= bytes[8 * cube + b] & 128; all &= bytes[8 * cube + b]; } return some && !all ? "held" : all ? "inside" : "outside"; };

    for (const channels of [true, false]) {
      const level = levelOf(still);
      make({ ...base, first: level, second: level, channels });
      const cubes = await read("surface cubes", 8), walls = new Int8Array((await read("surface walls", 4)).buffer);
      const own = new Uint8Array(fieldCubes(still, size).buffer), pageWalls = fieldWalls(still, size, toFrac, channels);
      let samples = 0, sides = 0, longer = 0, shortfall = 0, clear = 0, steepOff = 0, enclosedOff = 0, enclosedSum = 0, beside = 0;
      for (let cube = 0; cube < count; cube += 1) {
        const kind = tops(own, cube);
        if (tops(cubes, cube) !== kind) sides += 1;
        else if (kind === "held") { for (let b = 0; b < 8; b += 1) if (cubes[8 * cube + b] !== own[8 * cube + b]) samples += 1; }
        else for (let b = 0; b < 8; b += 1) {
          const card = cubes[8 * cube + b] & 127, longest = own[8 * cube + b] & 127;
          clear += 1;
          if (card > longest || card < 1) longer += 1;
          shortfall += Math.min(63, longest) - card;
        }
        if (pageWalls.bytes[4 * cube + 3] > 0) {
          beside += 1;
          const steep = 0.4 / pageWalls.steepest;
          for (let axis = 0; axis < 3; axis += 1) steepOff = Math.max(steepOff, Math.abs(walls[4 * cube + axis] * steep - pageWalls.bytes[4 * cube + axis]));
          const off = Math.abs(walls[4 * cube + 3] - pageWalls.bytes[4 * cube + 3]);
          enclosedOff = Math.max(enclosedOff, off);
          enclosedSum += off;
        }
      }
      results[channels ? "still, channels" : "still, regions"] = { samples, sides, longer, shorterBy: shortfall / clear, steepOff, enclosedOff, enclosedMean: enclosedSum / beside };
    }

    // A block of clear cubes that reaches a cube the surface is in now would let a ray through a wall.
    const reachesWall = (cubes, field) => {
      const held = new Uint8Array(count);
      for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
        let some = 0, all = 128;
        for (let b = 0; b < 8; b += 1) { const value = field[indexOf(x + (b >> 2), y + ((b >> 1) & 1), z + (b & 1))]; some |= value & 128; all &= value; }
        held[indexOf(x, y, z)] = some && !all ? 1 : 0;
      }
      let wrong = 0, missed = 0, checked = 0;
      for (let n = 0; n < 4000; n += 1) {
        const cube = Math.floor((n * 7919 + 13) % count), x = cube % nx, y = Math.floor(cube / nx) % ny, z = Math.floor(cube / (nx * ny));
        if (tops(cubes, cube) === "held") { if (!held[cube]) missed += 1; continue; }
        if (held[cube]) { wrong += 1; continue; }
        for (let b = 0; b < 8; b += 1) {
          const reach = cubes[8 * cube + b] & 127, way = [b >> 2 ? 1 : -1, (b >> 1) & 1 ? 1 : -1, b & 1 ? 1 : -1];
          checked += 1;
          search: for (let i = 0; i < reach; i += 1) for (let j = 0; j < reach; j += 1) for (let k = 0; k < reach; k += 1) if (held[indexOf(x + i * way[0], y + j * way[1], z + k * way[2])]) { wrong += 1; break search; }
        }
      }
      return { wrong, missed, checked };
    };
    const frames = [0, 1, 2, 3].map(bodies);
    const packed = new Uint8Array(4 * count);
    frames.forEach((frame, channel) => { for (let sample = 0; sample < count; sample += 1) packed[4 * sample + channel] = frame[4 * sample]; });
    const step = levelOf(packed);
    let off = 0, wrong = 0, missed = 0, checked = 0;
    for (let place = 0; place <= 8; place += 1) {
      const [a, b, c, d] = pathWeights(place / 8, new Float64Array(4));
      make({ ...base, key: "step", kind: "step", first: step, second: step, weights: new Vector4(a, b, c, d) });
      const field = await read("surface baked field", 4), now = new Uint8Array(count);
      for (let sample = 0; sample < count; sample += 1) {
        now[sample] = field[4 * sample];
        const value = Math.min(255, Math.max(0, a * packed[4 * sample] + b * packed[4 * sample + 1] + c * packed[4 * sample + 2] + d * packed[4 * sample + 3]));
        off = Math.max(off, Math.abs(now[sample] - value));
      }
      const found = reachesWall(await read("surface cubes", 8), now);
      wrong += found.wrong; missed += found.missed; checked += found.checked;
    }
    results.step = { off, wrong, missed, checked };

    // Walls carried up to two cubes, as a wave across the cell.
    const moves = new Uint8Array(4 * 8 * 8 * 8);
    for (let z = 0; z < 8; z += 1) for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) for (let axis = 0; axis < 3; axis += 1) {
      moves[4 * ((z * 8 + y) * 8 + x) + axis] = 128 + Math.round(127 * Math.sin((2 * Math.PI * (x + 2 * y + 3 * z + axis)) / 8));
    }
    const warp = engine.field({ key: moves, data: moves, size: [8, 8, 8], volume: true, version: 0, name: "check moves" });
    const level = levelOf(still);
    make({ ...base, key: "carried", first: level, second: level, warp: warp.view, warpVersion: 1, moveScale: new Vector3(2 / 127 / nz, 2 / 127 / ny, 2 / 127 / nx) });
    const field = await read("surface baked field", 4), now = new Uint8Array(count);
    let shifted = 0;
    for (let sample = 0; sample < count; sample += 1) { now[sample] = field[4 * sample]; if (Math.abs(now[sample] - still[4 * sample]) > 8) shifted += 1; }
    results.carried = { shifted, ...reachesWall(await read("surface cubes", 8), now) };
    // The same picture again makes nothing.
    make({ ...base, key: "carried", first: level, second: level, warp: warp.view, warpVersion: 1, moveScale: new Vector3(2 / 127 / nz, 2 / 127 / ny, 2 / 127 / nx) });
    results.again = bake.ran;
    bake.dispose();
    engine.dispose();
    return { results, faults };
  });
  console.log(JSON.stringify(report.results, null, 1));
  const { "still, channels": channels, "still, regions": regions, step, carried, again } = report.results;
  const failed = [...report.faults];
  for (const [name, one] of [["channels", channels], ["regions", regions]]) {
    if (one.samples || one.sides || one.longer) failed.push(`${name}: cubes are not the page's`);
    if (one.shorterBy > 1.5) failed.push(`${name}: blocks are ${one.shorterBy.toFixed(2)} cubes short`);
    if (one.steepOff > 4 || one.enclosedOff > 12 || one.enclosedMean > 2) failed.push(`${name}: walls are not the page's`);
  }
  if (step.off > 1.01) failed.push("the step's field is not the frames' on their curve");
  if (step.wrong || carried.wrong) failed.push("a clear block reaches a wall");
  if (step.missed || carried.missed) failed.push("a cube on one side holds samples");
  if (!carried.shifted) failed.push("nothing was carried");
  if (again) failed.push("the same picture was made twice");
  if (failed.length) { console.error("FAILED\n" + failed.join("\n")); process.exitCode = 1; } else console.log("region bake: all good");
} finally {
  await browser.close();
  server.close();
}
