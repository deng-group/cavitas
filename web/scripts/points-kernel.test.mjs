/** Matched generic/specialized pictures, five launches of seven camera and size-rule transitions. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const [url, movingFlag, baselineUrl = url] = process.argv.slice(2);
if (!url) throw new Error("Usage: node scripts/points-kernel.test.mjs <candidate URL> [static|moving] [baseline URL]");
const moving = movingFlag === "moving";
for (let launch = 0; launch < 5; launch += 1) {
  const browser = await chromium.launch(gpuLaunch());
  const errors = [];
  try {
    const pages = [];
    for (const writer of ["reference", "direct", "guarded", "local", "auto", "batched"]) {
      const reference = writer === "reference";
      const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(({ reference, writer }) => {
        Object.assign(window, { __CAVITAS_POINTS__: 1, __CAVITAS_COMPOSER__: "worker",
          __CAVITAS_POINTS_KERNEL__: reference ? "reference" : "specialized",
          __CAVITAS_POINTS_WORD_WRITER__: reference ? "direct" : writer === "batched" ? "auto" : writer,
          __CAVITAS_POINTS_TILE_BATCH__: writer === "batched" ? "64" : "auto" });
        window.__pictureWriter = writer;
        window.__kernelModes = [];
        window.__drawModes = [];
        const bindings = new WeakMap();
        const render = GPUDevice.prototype.createRenderPipeline;
        GPUDevice.prototype.createRenderPipeline = function (descriptor) {
          if (["stickVertex"].includes(descriptor.vertex.entryPoint)) {
            window.__drawModes.push({ vertex: descriptor.vertex.entryPoint, vertexMode: descriptor.vertex.constants,
              fragmentMode: descriptor.fragment.constants });
          }
          return render.call(this, descriptor);
        };
        const create = GPUDevice.prototype.createComputePipeline;
        GPUDevice.prototype.createComputePipeline = function (descriptor) {
          if (descriptor.compute.entryPoint === "splat") window.__kernelModes.push(descriptor.compute.constants);
          const pipeline = create.call(this, descriptor);
          if (descriptor.compute.entryPoint === "splat") bindings.set(pipeline, descriptor.compute.constants);
          return pipeline;
        };
        const set = GPUComputePassEncoder.prototype.setPipeline;
        GPUComputePassEncoder.prototype.setPipeline = function (pipeline) {
          if (bindings.has(pipeline)) window.__lastPointMode = bindings.get(pipeline);
          return set.call(this, pipeline);
        };
      }, { reference, writer });
      await page.goto(reference ? baselineUrl : url);
      await page.waitForFunction(() => window.cavitas?.renderedBy()?.pointsAt, null, { timeout: 60_000 });
      await page.evaluate(() => window.cavitas.setChrome(false));
      await page.evaluate(() => window.cavitas.settled());
      pages.push(page);
    }
    const initial = await pages[0].evaluate(() => window.cavitas.renderer().getView());
    // A non-axis-aligned view avoids exact equal-depth ties between coplanar lattice rows.
    const rotation = [0.173, 0.244, 0.077, 0.951];
    const norm = Math.hypot(...rotation);
    const view = [...initial.slice(0, 4), ...rotation.map(value => value / norm)];
    for (let round = 0; round < 8; round += 1) {
      const pictures = [];
      for (const page of pages) {
        const shot = await page.evaluate(async ({ round, moving, view }) => {
          const c = window.cavitas;
          c.setSettings({ projection: round === 5 || round % 2 === 0 ? "orthographic" : "perspective",
            cut: !moving && round === 2 ? { hkl: [1, 1, 0], distance: 0 } : null });
          if (moving) {
            c.setFrame(round + 2);
            const began = performance.now();
            while (!c.frameStream().exact(round + 2)) {
              if (performance.now() - began > 60_000) throw new Error("frame did not become exact");
              await new Promise(resolve => requestAnimationFrame(resolve));
            }
          }
          await c.settled();
          const scale = [8, 8, 12, 0.3, 20, 0.3, 20, 20][round];
          // A fitted small scene can have positive z: multiplying z then zooms IN.
          // Scale camera-to-centre depth for the small-atom probe instead. At 20 times
          // the fitted depth, these 8x8x8 fixtures fit well below the 1.25 px cutoff.
          const cameraZ = c.renderer().CAMERA_Z;
          const distance = round >= 6 ? cameraZ - Math.max(1, cameraZ - view[3]) * scale : view[3] * scale;
          c.renderer().setView([view[0] + round * 0.137, view[1] - round * 0.263, view[2], distance, ...view.slice(4)]);
          c.renderer().draw(true);
          const image = await c.webGpuPicture();
          const drawn = c.renderedBy();
          // Transfer bytes, not millions of JSON numbers. Equality remains exact for every RGBA byte.
          let binary = "";
          for (let at = 0; at < image.pixels.length; at += 32768) binary += String.fromCharCode(...image.pixels.slice(at, at + 32768));
          return { width: image.width, height: image.height, pixels: btoa(binary), drawn, modes: window.__kernelModes,
            bound: window.__lastPointMode, draws: window.__drawModes, writer: window.__pictureWriter };
        }, { round, moving, view });
        shot.pixels = Buffer.from(shot.pixels, "base64");
        assert.equal(shot.pixels.length, 4 * shot.width * shot.height);
        assert.equal(shot.drawn.backend, "webgpu");
        assert.equal(shot.drawn.pointsPending, false);
        if (moving) assert.equal(shot.drawn.played.moving, true);
        pictures.push(shot);
      }
      const [a, ...candidates] = pictures;
      let covered = false;
      for (let at = 0; at < a.pixels.length && !covered; at += 4) {
        covered = a.pixels[at] !== a.pixels[0] || a.pixels[at + 1] !== a.pixels[1] || a.pixels[at + 2] !== a.pixels[2];
      }
      assert(covered, "comparison must contain a visible structure");
      for (const b of candidates) {
        const expectedWriter = { direct: 0, guarded: 1, local: 2 }[b.writer];
        if (expectedWriter !== undefined) assert(b.modes.some(mode => mode.SPECIALIZED === 1 && mode.WORD_WRITER === expectedWriter), "forced writer must actually compile");
        assert.equal(a.bound.SPECIALIZED, 0);
        if (b.bound.SPECIALIZED === 0) assert(b.writer === "auto" && !moving && round === 2, "generic fallback is limited to the normal clipped view");
        else {
          assert.equal(b.bound.SPECIALIZED, 1);
          if (expectedWriter !== undefined) assert.equal(b.bound.WORD_WRITER, expectedWriter);
        }
        assert(a.modes.some(mode => mode.SPECIALIZED === 0), "generic kernel must actually be selected");
        assert(b.modes.some(mode => mode.SPECIALIZED !== 0 && mode.ORTHOGRAPHIC === Number(round === 5 || round % 2 === 0) &&
          mode.PACKED_FRAMES === Number(moving)), "the correct specialized pipeline must actually run");
        for (const [shot, specialized] of [[a, 0], [b, 1]]) {
          for (const vertex of ["stickVertex"]) {
            assert(shot.draws.some(draw => draw.vertex === vertex && [draw.vertexMode, draw.fragmentMode].every(mode =>
              (mode?.BOUNDED_STICKS ?? 0) === specialized)),
            `${vertex} must run the matching draw mode`);
          }
        }
        if (moving) assert(b.modes.every(mode => !mode.QUADS_ONLY || mode.ORTHOGRAPHIC === 1));
        assert(b.modes.every(mode => mode.SPLATS_ONLY || mode.TILES_PER_GROUP === 1), "mixed/quad scheduling must remain unbatched");
        assert.equal(a.width, b.width); assert.equal(a.height, b.height);
        let changed = 0, maximum = 0;
        if (!a.pixels.equals(b.pixels)) for (let at = 0; at < a.pixels.length; at += 4) {
          const difference = Math.max(Math.abs(a.pixels[at] - b.pixels[at]), Math.abs(a.pixels[at + 1] - b.pixels[at + 1]),
            Math.abs(a.pixels[at + 2] - b.pixels[at + 2]), Math.abs(a.pixels[at + 3] - b.pixels[at + 3]));
          if (difference) changed += 1;
          maximum = Math.max(maximum, difference);
        }
        console.log(JSON.stringify({ launch: launch + 1, round: round + 1, moving, writer: b.writer, changed, maximum }));
        assert.equal(changed, 0, "the equivalent float32 kernels must render the same picture");
        if (round === 6) assert(b.modes.some(mode => mode.SPLATS_ONLY === 1 && mode.PACKED_FRAMES === Number(moving)), "exercise the proved orthographic point-only pipeline");
        if (round === 6 && b.writer === "batched") assert(b.modes.some(mode => mode.SPLATS_ONLY === 1 && mode.TILES_PER_GROUP === 64), "exercise one lane per tile in the real renderer");
        if (round === 7) {
          assert.equal(b.bound.ORTHOGRAPHIC, 0);
          assert.equal(b.bound.SPLATS_ONLY, Number(!moving), "static perspective uses the depth proof; packed perspective keeps its general path");
          if (b.writer === "batched") assert.equal(b.bound.TILES_PER_GROUP, moving ? 1 : 64);
        }
        if (round === 5) assert(b.modes.some(mode => mode.QUADS_ONLY === 1 && mode.PACKED_FRAMES === Number(moving)), "exercise the proved orthographic quad-only pipeline");
      }
      if (round === 4 || round === 5) {
        const exports = [];
        for (const page of pages) exports.push(await page.evaluate(() => window.cavitas.capture({ scale: 1.3, crop: false, tileSize: 192 })));
        for (const candidate of exports.slice(1)) assert.equal(exports[0], candidate, "off-centre export tiles must match");
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log("PASS: 200 reference/writer rounds and fifty tiled exports");
