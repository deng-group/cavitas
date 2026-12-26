/**
 * One frame's cavities carried through a run nobody searched frame by frame, beside each frame's own search.
 *
 * Usage: node web/scripts/framework-ride.pictures.mjs <moving.json> <out-dir> [<frame>=<that frame's own scene.json> ...]
 * Env: BUNDLES ("new=<html>,old=<html>"; this checkout's page by default), BACKENDS (webgl,webgpu), MODES (channels,regions,spheres)
 *
 * Prints, for every mode, how far each bundle's picture of a frame is from the picture of that frame's own search, and the milliseconds the page spends on a display frame while the run plays.
 */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const [input, out, ...own] = process.argv.slice(2);
const asset = path.resolve(import.meta.dirname, "../../cavitas/studio/assets/cavitas-ui.html");
const bundles = Object.fromEntries((process.env.BUNDLES ?? `new=${asset}`).split(",").map((entry) => entry.split("=")));
const scenes = { moving: JSON.parse(fs.readFileSync(input, "utf8")) };
for (const entry of own) {
  const [frame, file] = entry.split("=");
  scenes[frame] = JSON.parse(fs.readFileSync(file, "utf8"));
}
fs.mkdirSync(out, { recursive: true });
const server = http.createServer((request, response) => {
  const [, bundle, scene, mode] = request.url.split("/");
  if (!bundles[bundle]) { response.statusCode = 404; response.end(); return; }
  const document = { ...scenes[scene], style: { ...scenes[scene].style, cavityMode: mode, showCavities: true, panelOpen: false, showChrome: false, labelCavities: false, regionOutline: "none" } };
  response.setHeader("content-type", "text/html");
  response.end(fs.readFileSync(bundles[bundle], "utf8").replace("<head>", () => `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(document).replace(/</g, "\\u003c")};</script>`));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const browser = await chromium.launch(gpuLaunch());
const pixels = async (page, one, other) => page.evaluate(async ([one, other]) => {
  const read = async (data) => {
    const bitmap = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  };
  const a = await read(one), b = await read(other);
  let sum = 0;
  for (let at = 0; at < a.length; at += 4) sum += Math.abs(a[at] - b[at]) + Math.abs(a[at + 1] - b[at + 1]) + Math.abs(a[at + 2] - b[at + 2]);
  return sum / (a.length / 4) / 3;
}, [one.toString("base64"), other.toString("base64")]);
try {
  for (const backend of (process.env.BACKENDS ?? "webgl,webgpu").split(",")) for (const mode of (process.env.MODES ?? "channels,regions,spheres").split(",")) {
    const shot = async (bundle, scene, frames) => {
      const page = await browser.newPage({ viewport: { width: 480, height: 480 } });
      const problems = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
      await page.addInitScript((renderer) => { window.__CAVITAS_RENDERER__ = renderer; window.IntersectionObserver = undefined; }, backend);
      await page.goto(`http://127.0.0.1:${server.address().port}/${bundle}/${scene}/${mode}`);
      await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 120000 });
      await page.evaluate(async () => { window.cavitas.setCamera({ angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 }); await window.cavitas.settled(); });
      await page.waitForTimeout(700);
      const taken = {};
      for (const frame of frames) {
        if (scene === "moving") await page.evaluate(async (frame) => {
          window.cavitas.setPhase(frame, frame, 0); window.cavitas.renderer().draw(true);
          await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
        }, frame);
        taken[frame] = await page.screenshot({ path: path.join(out, `${backend}-${mode}-${bundle}-${scene}-${frame}.png`) });
      }
      let spent = null, renderer = null;
      if (scene === "moving") {
        renderer = await page.evaluate(() => window.cavitas.renderer().kind ?? window.cavitas.renderer().constructor.name);
        spent = await page.evaluate(() => {
          const last = window.cavitas.frames - 1, began = performance.now();
          let steps = 0;
          for (let first = 0; first < last; first += 1) for (const phase of [0, 0.25, 0.5, 0.75]) { window.cavitas.setPhase(first, first + 1, phase); steps += 1; }
          return (performance.now() - began) / steps;
        });
      }
      return { page, taken, spent, renderer, problems };
    };
    const frames = Object.keys(scenes).filter((name) => name !== "moving").map(Number);
    const truth = {};
    for (const frame of frames) { const { page, taken } = await shot(Object.keys(bundles)[0], String(frame), [frame]); truth[frame] = taken[frame]; await page.close(); }
    const first = {};
    for (const bundle of Object.keys(bundles)) {
      const { page, taken, spent, renderer, problems } = await shot(bundle, "moving", [0, ...frames]);
      first[bundle] = taken[0];
      const far = [];
      for (const frame of frames) far.push(`frame ${frame}: ${(await pixels(page, taken[frame], truth[frame])).toFixed(3)}`);
      const still = await pixels(page, taken[0], first[Object.keys(bundles)[0]]);
      console.log(`${backend} ${mode} ${bundle} (${renderer}): from its own search ${far.join(", ")}; frame 0 from the first bundle's ${still.toFixed(3)}; ${spent.toFixed(2)} ms a step${problems.length ? "; ERRORS " + problems.slice(0, 3).join(" | ") : ""}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
