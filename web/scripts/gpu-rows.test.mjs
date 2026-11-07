/**
 * A group's rows live once when WebGPU draws (`spec/rendering/webgpu.md`, Memory): once the card holds them the page
 * lets its own copy go, and WebGL reads them back off the card whenever it has to draw them.
 *
 * Checked on one scene opened twice, by WebGPU and by WebGL: after WebGPU frames every group's row texture is empty on
 * the page; a tiled picture is WebGPU's, equal to the whole picture to the pixel, and leaves the rows on the card; a
 * frame WebGPU refuses is drawn by WebGL, from rows read back off the card, as the WebGL page draws it; WebGPU then draws again and lets the rows go again; and a device lost with the rows
 * on it alone has the scene built again, drawn by WebGL as the WebGL page draws it.
 *
 * Usage: node scripts/gpu-rows.test.mjs [bundle.html]   (SwiftShader WebGPU flags, as gpu-parity.mjs)
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const HERE = import.meta.dirname;
const bundle = readFileSync(process.argv[2] ?? resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html"), "utf8");
const scene = JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document;
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const browser = await chromium.launch(gpuLaunch());
const open = async (renderer) => {
  // The device the page asks for, kept where the check can lose it.
  const keep = "const asked = GPUAdapter.prototype.requestDevice; GPUAdapter.prototype.requestDevice = async function (...given) { return (window.__device = await asked.apply(this, given)); };";
  const html = bundle.replace("<head>", `<head><script>${keep}window.__CAVITAS_RENDERER__=${JSON.stringify(renderer)};window.__CAVITAS_SCENE__=${JSON.stringify(scene).replaceAll("</", "<\\/")};</script>`);
  const server = createServer((_, response) => { response.writeHead(200, { "Content-Type": "text/html" }); response.end(html); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: 640, height: 420 } });
  page.on("pageerror", (error) => check("no page errors", false, error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await logAdapter(page);
  await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.points().length > 0, null, { timeout: 120_000 });
  await page.evaluate(() => window.cavitas.setChrome(false));
  await page.waitForTimeout(1500);
  return { page, server };
};
/** Each group's row textures (its mesh's and its stand-in's): how many floats the page holds of each. */
const rowsHeld = (page) => page.evaluate(() => {
  const held = [];
  window.cavitas.renderer().subject.traverse((object) => {
    if (object.userData.batch || object.userData.batchOfTwin) held.push(object.material.uniforms.instanceRows.value.image.data.length);
  });
  return held;
});
/** A picture as RGBA bytes, the canvas's size: drawn whole, or in 256-pixel tiles. */
const pixels = (page, tiled) => page.evaluate(async (tiled) => {
  const viewer = window.cavitas.renderer();
  const { width, height } = viewer.getCanvas();
  const canvas = tiled ? await viewer.tiledPicture(width, height, 256) : await viewer.picture();
  return Array.from(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data);
}, tiled);
const differing = (a, b) => (a.length !== b.length ? Infinity : a.reduce((count, value, at) => count + (value !== b[at] ? 1 : 0), 0));

const gpu = await open("webgpu");
const gl = await open("webgl");
await gpu.page.evaluate(() => { const viewer = window.cavitas.renderer(); for (let k = 0; k < 3; k += 1) viewer.draw(true); });
const drawn = await gpu.page.evaluate(() => window.cavitas.renderedBy().backend);
const released = await rowsHeld(gpu.page);
check("WebGPU drew the scene", drawn === "webgpu", drawn);
check("and the page let every group's rows go", released.length > 0 && released.every((length) => length === 0), JSON.stringify(released));

const tiledGpu = await pixels(gpu.page, true);
const wholeGpu = await pixels(gpu.page, false);
const kept = await rowsHeld(gpu.page);
check("a tiled picture is WebGPU's, its tiles the whole picture's to the pixel", differing(tiledGpu, wholeGpu) === 0,
  `${differing(tiledGpu, wholeGpu)} bytes differ`);
check("and leaves the rows on the card alone", kept.every((length) => length === 0), JSON.stringify(kept));

// A frame WebGPU refuses: one group's material untagged, so WebGL draws it from rows read back off the card.
await gpu.page.evaluate(() => {
  window.cavitas.renderer().subject.traverse((object) => {
    if ((object.userData.batch ?? object.userData.batchOfTwin)?.kind === "atoms" && object.visible && !window.__untagged) {
      window.__untagged = object.material;
      window.__tag = object.material.userData.imposter;
      object.material.userData.imposter = undefined;
    }
  });
  window.cavitas.renderer().draw(true);
});
await gpu.page.waitForFunction(() => window.cavitas.renderedBy().backend === "webgl", null, { timeout: 30_000 }).catch(() => undefined);
const refused = await gpu.page.evaluate(() => window.cavitas.renderedBy());
check("a refused frame is drawn by WebGL once the rows are back", refused.backend === "webgl", refused.reason.slice(0, 80));
await gl.page.evaluate(() => {
  window.cavitas.renderer().subject.traverse((object) => {
    if ((object.userData.batch ?? object.userData.batchOfTwin)?.kind === "atoms" && object.visible && !window.__untagged) {
      window.__untagged = object.material;
      object.material.userData.imposter = undefined;
    }
  });
});
const pictureGpu = await pixels(gpu.page, false);
const pictureGl = await pixels(gl.page, false);
check("and is the WebGL page's picture to the pixel", differing(pictureGpu, pictureGl) === 0, `${differing(pictureGpu, pictureGl)} bytes differ`);

await gpu.page.evaluate(() => {
  window.__untagged.userData.imposter = window.__tag;
  const viewer = window.cavitas.renderer();
  for (let k = 0; k < 2; k += 1) viewer.draw(true);
});
const again = await gpu.page.evaluate(() => window.cavitas.renderedBy().backend);
const letAgain = await rowsHeld(gpu.page);
check("WebGPU draws again and lets the rows go again", again === "webgpu" && letAgain.every((length) => length === 0), `${again} ${JSON.stringify(letAgain)}`);
const whole = await gpu.page.evaluate(async () => (await window.cavitas.webGpuPicture(true))?.pixels.length ?? 0);
check("and its picture is still drawn", whole > 0);

// The device lost with the rows on it alone: nothing can be read back, so the scene is built again and WebGL draws it.
await gpu.page.evaluate(() => window.__device.destroy());
await gpu.page.waitForTimeout(500);
await gpu.page.evaluate(() => window.cavitas.renderer().draw(true));
await gpu.page.waitForFunction(() => {
  let held = true;
  window.cavitas.renderer().subject.traverse((object) => {
    if (object.userData.batch || object.userData.batchOfTwin) held &&= object.material.uniforms.instanceRows.value.image.data.length > 0;
  });
  return held;
}, null, { timeout: 30_000 }).catch(() => undefined);
const lost = await gpu.page.evaluate(() => window.cavitas.renderedBy());
const rebuilt = await rowsHeld(gpu.page);
check("a lost device builds the scene again, its rows on the page", rebuilt.length > 0 && rebuilt.every((length) => length > 0),
  `${lost.reason.slice(0, 60)} ${JSON.stringify(rebuilt)}`);
const pictureLost = await pixels(gpu.page, false);
const pictureWebgl = await pixels(gl.page, false);
check("and WebGL draws it as the WebGL page does", lost.backend === "webgl" && differing(pictureLost, pictureWebgl) === 0,
  `${lost.backend}, ${differing(pictureLost, pictureWebgl)} bytes differ`);

await browser.close();
gpu.server.close();
gl.server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
