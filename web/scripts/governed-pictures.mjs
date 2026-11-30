/**
 * Whether a frame the governor draws smaller is culled exactly (`spec/rendering/md60.md`): the culled picture of a
 * moving frame at a share under 1 and one sample equals the whole picture of the same frame to the pixel, as at full
 * share and four samples. Also writes a page screenshot taken while moving frames are drawn, to look at the stretch.
 *
 * Usage: node scripts/governed-pictures.mjs [bundle.html] [OUTDIR]
 * Every page is WebGPU with `__CAVITAS_GOVERNOR__ = SHARE` (0.5 unless set), so every moving draw is at that share. On
 * Windows name a real browser (`CAVITAS_BROWSER_CHANNEL=chrome HEADED=1`, `scripts/gpu-browser.mjs`). `DOCUMENTS`
 * adds scene documents to the contacts fixture; `PROJECTION=perspective` draws through the perspective camera; `STYLE` merges
 * settings into every case's style, and `SETTINGS` is set once the page is up (`'{"repeat":{...}}'` makes enough rows to cull).
 * Exits 1 when any culled picture differs from its whole one.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const HERE = import.meta.dirname;
const [bundlePath = resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html"), outdir] = process.argv.slice(2);
if (outdir) mkdirSync(outdir, { recursive: true });
const bundle = readFileSync(bundlePath, "utf8");
const SHARE = Number(process.env.SHARE ?? 0.5);
const CASES = [{ name: "contacts", document: JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document }];
for (const extra of process.env.DOCUMENTS?.split(",").filter(Boolean) ?? []) {
  CASES.push({ name: extra.replace(/.*\//, "").replace(/\.json$/, ""), document: JSON.parse(readFileSync(extra, "utf8")) });
}

/** The page for `document`, drawn by WebGPU with every moving frame at `SHARE`. */
function pageOf(document) {
  const scene = { ...document, style: { ...document.style, panelOpen: false, showChrome: false, projection: process.env.PROJECTION ?? "orthographic",
    ...JSON.parse(process.env.STYLE ?? "{}") } };
  const script = `<script>window.__CAVITAS_RENDERER__="webgpu";window.__CAVITAS_GOVERNOR__=${SHARE};window.__CAVITAS_WARM__=false;` +
    `window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`;
  return bundle.replace("<head>", `<head>${script}`);
}

/** In the page: for each camera, a whole frame and a moving one, each captured culled and whole; returns the counts of differing bytes. */
async function compareInPage() {
  const viewer = window.cavitas.renderer();
  const fitted = viewer.getView();
  const close = [...fitted.slice(0, 3), fitted[3] * 0.35, ...fitted.slice(4)];
  const differ = (a, b) => {
    if (!a || !b || a.width !== b.width || a.height !== b.height) return -1;
    let count = 0;
    for (let at = 0; at < a.pixels.length; at += 1) if (a.pixels[at] !== b.pixels[at]) count += 1;
    return count;
  };
  const out = {};
  for (const [label, view] of [["fitted", fitted], ["close", close]]) {
    viewer.setView(view);
    viewer.draw(true);
    const restCulled = window.cavitas.webGpuPicture(false), restWhole = window.cavitas.webGpuPicture(true);
    viewer.draw(false);
    const timing = window.cavitas.webGpuTime(() => viewer.draw(false));
    const moving = window.cavitas.renderedBy();
    const movingCulled = window.cavitas.webGpuPicture(false), movingWhole = window.cavitas.webGpuPicture(true);
    const [a, b, c, d, timed] = await Promise.all([restCulled, restWhole, movingCulled, movingWhole, timing]);
    const kept = Object.entries(timed?.rows ?? {}).map(([kind, one]) => `${kind} ${one.kept}/${one.total}`).join(", ") || "none culled";
    out[label] = { backend: moving.backend, reason: moving.reason, rest: [a?.width, a?.height, differ(a, b)], moving: [c?.width, c?.height, differ(c, d)], kept };
  }
  return out;
}

const browser = await chromium.launch(gpuLaunch());
let failed = false;
for (const { name, document } of CASES) {
  const html = pageOf(document);
  const server = createServer((_, response) => { response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); response.end(html); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: 720, height: 540 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await logAdapter(page);
  await page.waitForFunction(() => window.cavitas?.renderer?.());
  if (process.env.SETTINGS) await page.evaluate((patch) => window.cavitas.setSettings(JSON.parse(patch)), process.env.SETTINGS);
  await page.waitForTimeout(2500);
  // A device whose pipelines compile slowly may still be starting: draw until WebGPU draws.
  await page.waitForFunction(() => { window.cavitas.renderer().draw(true); return window.cavitas.renderedBy().backend === "webgpu"; }, null, { timeout: 60000, polling: 250 });
  const result = await page.evaluate(compareInPage);
  for (const [label, one] of Object.entries(result)) {
    console.log(`${name}/${label}: ${JSON.stringify(one)}`);
    if (one.backend !== "webgpu" || one.rest[2] !== 0 || one.moving[2] !== 0) failed = true;
  }
  if (outdir) {
    await page.evaluate(() => { window.__moving = setInterval(() => window.cavitas.renderer().draw(false), 30); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(outdir, `${name}-moving.png`) });
    await page.evaluate(() => clearInterval(window.__moving));
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(outdir, `${name}-rest.png`) });
  }
  const error = await page.evaluate(() => window.cavitas.renderedBy().reason);
  if (errors.length || error) console.log(`  ${name} errors: ${[...errors, error].filter(Boolean).join(" | ")}`);
  await page.close();
  server.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
