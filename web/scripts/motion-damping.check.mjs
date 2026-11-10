/** Real settings-to-timeline regression: five fresh browsers, five mounts each. */
import assert from "node:assert/strict";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join, extname } from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const web = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(web, ".motion-smoother-"));
const scene = JSON.parse(readFileSync(join(web, "scripts/contacts.fixture.json"), "utf8")).document;
const count = 25;
const template = scene.cavities[0];
scene.cavities = [template];
const fractions = Array.from({ length: count }, (_, i) => [0.35 + 0.002 * i + 0.025 * Math.sin(i * 1.7), 0.5, 0.5]);
const cartesian = p => [0, 1, 2].map(axis => p.reduce((sum, value, row) => sum + value * scene.lattice.matrix[row][axis], 0));
const raw = fractions.map((fractional, i) => ({ label: template.label, fractional, cartesian: cartesian(fractional),
  radius: template.radius * (i === 12 ? 1.4 : 1 + 0.04 * Math.sin(i)), boundaryImages: [], event: "carried", source: [template.label] }));
const positions = new Float32Array(count * scene.sites.length * 3);
for (let i = 0; i < count; i++) positions.set(scene.sites.flatMap(site => site.cartesian), i * scene.sites.length * 3);
scene.frames = { count, sites: scene.sites.length, positions: Buffer.from(positions.buffer).toString("base64"),
  fps: 12, autoplay: false, movingFramework: true,
  cavityTrack: { reference: 0, labels: [template.label], homes: {}, policy: { version: 1, linkOverlap: 0.3, digest: "" },
    frames: raw.map(cavity => [cavity]) } };
writeFileSync(join(work, "index.html"), '<!doctype html><html><body style="margin:0"><div id="view" style="width:640px;height:480px"></div><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mount } from '../src/index';
  import { CavityLayer } from '../src/viewer/gl/cavity-layer';
  const original = CavityLayer.prototype.update;
  CavityLayer.prototype.update = function (...args) { window.layer = this; return original.apply(this, args); };
  window.handle = mount(document.querySelector('#view'), ${JSON.stringify(scene)}, { settings: {
    panelOpen: false, showChrome: false, showCavities: true, labelCavities: true, cavityProbeRadius: 0,
    showPeriodicCavities: false, smoothMotion: true, smoothMotionDamping: 10 } });
  window.report = () => Array.from({ length: ${count} }, (_, frame) => Array.from(window.layer.followed.frames.frame(frame)));
`);
let server;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, "src/state/composer-worker-factory.lib.ts") }] },
    build: { outDir: join(work, "out"), rollupOptions: { input: join(work, "index.html") } }, logLevel: "warn" });
  server = createServer((request, response) => {
    const file = resolve(work, "out", request.url === "/" ? "index.html" : request.url.slice(1));
    if (!file.startsWith(join(work, "out") + "/")) { response.writeHead(403).end(); return; }
    try {
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css" })[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  for (let run = 0; run < 5; run++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      for (let repeat = 0; repeat < 5; repeat++) {
        const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        try {
          await page.goto(`http://127.0.0.1:${server.address().port}/`);
          await page.evaluate(() => window.handle.ready);
          await page.waitForFunction(() => window.layer?.followed);
          const paths = [await page.evaluate(() => window.report())];
          for (const settings of [{ smoothMotionDamping: 40 }, { smoothMotion: false }]) {
            await page.evaluate(settings => {
              window.previous = window.layer.followed.frames;
              window.handle.set({ settings });
            }, settings);
            await page.waitForFunction(() => window.layer.followed.frames !== window.previous);
            paths.push(await page.evaluate(() => window.report()));
          }
          for (const at of [0, 3, 6]) assert.ok(paths[0].some((p, i) => Math.abs(p[at] - paths[1][i][at]) > 1e-5));
          raw.forEach((cavity, i) => {
            for (let axis = 0; axis < 3; axis++) {
              assert.ok(Math.abs(paths[2][i][axis] - cavity.cartesian[axis]) < 2e-6);
              assert.ok(Math.abs(paths[2][i][axis + 6] - cavity.cartesian[axis]) < 2e-6);
            }
            assert.ok(Math.abs(paths[2][i][3] - cavity.radius) < 2e-6);
          });
          if (process.env.OUTDIR && run === 0 && repeat === 0) {
            mkdirSync(process.env.OUTDIR, { recursive: true });
            await page.evaluate(() => window.handle.seek(12));
            await page.waitForTimeout(500);
            await page.screenshot({ path: join(process.env.OUTDIR, "motion-off.png") });
            await page.evaluate(() => window.handle.set({ settings: { smoothMotion: true, smoothMotionDamping: 40 } }));
            await page.waitForTimeout(500);
            await page.screenshot({ path: join(process.env.OUTDIR, "motion-damped.png") });
          }
          assert.deepEqual(errors, []);
          console.log(`PASS settings update marker/radius/label paths, off restores raw: ${run + 1}/${repeat + 1}`);
        } finally { await page.evaluate(() => window.handle?.dispose()).catch(() => {}); await page.close(); }
      }
    } finally { await browser.close(); }
  }
} finally {
  if (server) await new Promise(done => server.close(done));
  rmSync(work, { recursive: true, force: true });
}
