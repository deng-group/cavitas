/** Packed points stay packed through playback, seek, style rebuild, export and device recovery: five by five. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const [url] = process.argv.slice(2);
if (!url) throw new Error("Usage: node scripts/position-memory.test.mjs <streamed URL>");
const arm = process.env.POINTS_KERNEL ?? "reference";
assert(["reference", "specialized"].includes(arm));
const names = ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter"];
for (let launch = 0; launch < 5; launch += 1) {
  const browser = await chromium.launch(gpuLaunch());
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(arm => {
      Object.assign(window, { __CAVITAS_POINTS__: 1, __CAVITAS_COMPOSER__: "worker", __CAVITAS_PROBE__: true, __CAVITAS_POINTS_KERNEL__: arm });
      window.__memoryKernelModes = [];
      const compute = GPUDevice.prototype.createComputePipeline;
      GPUDevice.prototype.createComputePipeline = function (descriptor) {
        if (descriptor.compute.entryPoint === "splat") window.__memoryKernelModes.push(descriptor.compute.constants);
        return compute.call(this, descriptor);
      };
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await request.apply(this, args);
        window.__memoryDevice = device;
        window.__memoryKernelModes = [];
        return device;
      };
    }, arm);
    await page.goto(url);
    const ready = () => page.waitForFunction(() => window.cavitas?.renderedBy()?.pointsAt &&
      window.cavitas.renderedBy().played?.moving, null, { timeout: 60_000 });
    await ready();
    const audit = async () => {
      const modes = await page.evaluate(() => window.__memoryKernelModes);
      // The reference reads the moving-frame uniform; its cached constants are unused.
      assert(modes.some(mode => mode.SPECIALIZED === Number(arm === "specialized") &&
        (arm === "reference" || mode.PACKED_FRAMES === 1)));
      const sample = await page.evaluate(names => {
        let points;
        window.cavitas.renderer().subject.traverse(mesh => { if (mesh.userData.points) points = mesh; });
        if (!points) throw new Error("No points material to inspect");
        return names.map(name => {
          const texture = points.material.uniforms[name].value;
          return { bytes: texture.image.data.byteLength, packed: Boolean(texture.userData.packed),
            full: texture.image.width * texture.image.height * 16 };
        });
      }, names);
      assert(sample.some(texture => texture.packed), "a real packed frame must be bound");
      assert(sample.every(texture => texture.bytes <= 16), JSON.stringify(sample));
      return sample;
    };
    for (let round = 0; round < 5; round += 1) {
      await page.locator("canvas").first().click({ position: { x: 320, y: 240 } });
      const before = await page.evaluate(() => window.cavitas.probe().ticks.length);
      await page.keyboard.press("Space");
      await page.waitForFunction(before => window.cavitas.probe().ticks.slice(before).filter(([, steps]) => steps > 0).length >= 3,
        before, { timeout: 60_000 });
      await page.keyboard.press("Space");
      const frame = 2 + round * 2;
      await page.evaluate(frame => window.cavitas.setFrame(frame), frame);
      await page.waitForFunction(frame => window.cavitas.frameStream().exact(frame), frame, { timeout: 60_000 });
      await ready();
      await audit();
      // Atom radii recreate the scene and its Positions while retaining points eligibility.
      await page.evaluate(round => window.cavitas.setSettings({ atomRadii: round % 2 ? "covalent" : "vdw" }), round);
      await page.evaluate(() => window.cavitas.settled());
      await ready();
      const sample = await audit();
      const picture = await page.evaluate(async () => {
        const uri = await window.cavitas.capture();
        const image = new Image();
        image.src = uri;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        const rgba = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let different = 0;
        for (let at = 4; at < rgba.length; at += 4) {
          if (rgba[at] !== rgba[0] || rgba[at + 1] !== rgba[1] || rgba[at + 2] !== rgba[2]) different += 1;
        }
        return { width: canvas.width, height: canvas.height, different };
      });
      assert(picture.width > 0 && picture.height > 0 && picture.different > 100, JSON.stringify(picture));
      await audit();
      console.log(JSON.stringify({ launch: launch + 1, round: round + 1, frame, sample, picture }));
    }
    const previous = await page.evaluate(() => window.cavitas.renderedBy().drawnAt);
    await page.evaluate(async () => {
      window.__lostMemoryDevice = window.__memoryDevice;
      window.__memoryDevice.destroy();
      await window.__memoryDevice.lost;
      window.cavitas.renderer().draw();
    });
    // pointsAt records the columns' initial readiness and may remain unchanged on a synchronous re-upload.
    await page.waitForFunction(previous => window.__memoryDevice !== window.__lostMemoryDevice &&
      window.cavitas.renderedBy().drawnAt > previous && window.cavitas.renderedBy().backend === "webgpu" &&
      window.cavitas.renderedBy().pointsPending === false && window.cavitas.renderedBy().restarts >= 1 &&
      window.cavitas.renderedBy().played?.moving, previous, { timeout: 60_000 });
    await audit();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log("PASS: 25 packed playback/seek/rebuild/export rounds and 5 device recoveries");
