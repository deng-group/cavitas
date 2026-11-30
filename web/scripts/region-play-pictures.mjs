/**
 * Pictures of a played run at fixed in-betweens, for comparing two builds pixel by pixel.
 *
 * Usage: node web/scripts/region-play-pictures.mjs <document.json> <bundle.html> <out-dir>
 * Env: MODES (regions,channels), BACKEND (webgpu), POSES ("5,6,0;5,6,0.4;20,21,0.7"), STYLE (JSON settings laid over the document's)
 */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const [input, bundlePath, out] = process.argv.slice(2);
const document = JSON.parse(fs.readFileSync(input, "utf8"));
const bundle = fs.readFileSync(bundlePath, "utf8");
const modes = (process.env.MODES ?? "regions,channels").split(",");
const poses = (process.env.POSES ?? "5,6,0;5,6,0.4;20,21,0.7").split(";").map((pose) => pose.split(",").map(Number));
const style = JSON.parse(process.env.STYLE ?? "{}");
fs.mkdirSync(out, { recursive: true });
const server = http.createServer((request, response) => {
  const mode = request.url.slice(1).replace(/\.html$/, "");
  const scene = { ...document, style: { ...document.style, cavityMode: mode, showCavities: true, panelOpen: false, showChrome: false, ...style } };
  response.setHeader("content-type", "text/html");
  response.end(bundle.replace("<head>", `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const browser = await chromium.launch(gpuLaunch());
try {
  for (const mode of modes) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.addInitScript((backend) => { window.__CAVITAS_RENDERER__ = backend; }, process.env.BACKEND ?? "webgpu");
    await page.goto(`http://127.0.0.1:${server.address().port}/${mode}.html`);
    await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 1, null, { timeout: 120000 });
    await page.evaluate(async () => { window.cavitas.setCamera({ angles: [20, 30, 0], offset: [0, 0, 0], zoom: 1.2 }); await window.cavitas.settled(); });
    for (const [from, to, phase] of poses) {
      // Walk up to the pose as playback does, so every field and step the pose reads was made the way playing makes it.
      await page.evaluate(async ({ from, to, phase }) => {
        for (let frame = Math.max(0, from - 3); frame < from; frame += 1) {
          window.cavitas.setPhase(frame, frame + 1, 0.5);
          window.cavitas.renderer().draw(true);
          await new Promise((ready) => requestAnimationFrame(ready));
        }
        window.cavitas.setPhase(from, to, phase);
        window.cavitas.renderer().draw(true);
        await new Promise((ready) => setTimeout(ready, 400));
        window.cavitas.setPhase(from, to, phase);
        window.cavitas.renderer().draw(true);
        await new Promise((ready) => requestAnimationFrame(ready));
      }, { from, to, phase });
      await page.screenshot({ path: path.join(out, `${mode}-${from}-${to}-${phase}.png`) });
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
