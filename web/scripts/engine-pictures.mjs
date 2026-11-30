/**
 * Whether the shared engine (`spec/rendering/md60.md`: the shared positions stage, the row store, shapes computed where
 * read) draws the very picture the stored-shape path draws.
 *
 * Usage: node scripts/engine-pictures.mjs [bundle.html] DOCUMENT.json [...]
 * Each document is drawn by WebGPU twice in the same browser: once as the reference (`__CAVITAS_ENGINE_ROWS__ = false`,
 * `__CAVITAS_POSITIONS_STAGE__ = false`: stored shapes, every row blending its own sites) and once with the engine. At
 * each view (fitted, turned, close, a later frame, two stills parked between frames, which a smooth run draws on its
 * curve) both pages capture the frame whole and culled; the engine's culled picture must equal its whole one and the
 * reference's whole one to the byte. A document needs 4096 culled rows or more to be culled at all (a supercell, not a
 * repeat: periodic copies keep their rows as they are). `PROJECTION=perspective`, `STYLE` merges settings, `ENGINE_SWITCHES` is
 * script put before the engine page's scene (`window.__CAVITAS_POSITIONS_STAGE__=false;` tests the row store alone). On Windows
 * name a real browser (`CAVITAS_BROWSER_CHANNEL=chrome HEADED=1`). Exits 1 when any picture differs.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const HERE = import.meta.dirname;
const args = process.argv.slice(2);
const bundlePath = args[0]?.endsWith(".html") ? args.shift() : resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html");
const bundle = readFileSync(bundlePath, "utf8");
const documents = args.map((path) => ({ name: path.replace(/.*[\\/]/, "").replace(/\.json$/, ""), document: JSON.parse(readFileSync(path, "utf8")) }));

/** The page for `document`, drawn by WebGPU, with the engine on or as the reference. */
function pageOf(document, engine) {
  const scene = { ...document, style: { ...document.style, panelOpen: false, showChrome: false, projection: process.env.PROJECTION ?? "orthographic",
    ...JSON.parse(process.env.STYLE ?? "{}") } };
  const switches = engine ? process.env.ENGINE_SWITCHES ?? "" : "window.__CAVITAS_ENGINE_ROWS__=false;window.__CAVITAS_POSITIONS_STAGE__=false;";
  const script = `<script>window.__CAVITAS_RENDERER__="webgpu";window.__CAVITAS_WARM__=false;${switches}` +
    `window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`;
  return bundle.replace("<head>", `<head>${script}`);
}

/** In the page: each view's whole and culled pictures (base64), what culling kept, and the card's bytes. */
async function picturesInPage() {
  const viewer = window.cavitas.renderer();
  const fitted = viewer.getView();
  const turned = [...fitted.slice(0, 4), 0.2, 0.3, 0.1, Math.sqrt(1 - 0.14)];
  const close = [...turned.slice(0, 3), turned[3] * 0.35, ...turned.slice(4)];
  const encoded = (picture) => {
    let text = "";
    for (let at = 0; at < picture.pixels.length; at += 32768) text += String.fromCharCode(...picture.pixels.subarray(at, at + 32768));
    return btoa(text);
  };
  const closer = [...turned.slice(0, 3), turned[3] * 0.12, ...turned.slice(4)];
  // The closest view's atoms span tens of pixels, so the culling test walks their boxes texel by texel.
  const closest = [...turned.slice(0, 3), turned[3] * 0.07, ...turned.slice(4)];
  const steps = [["fitted", fitted], ["turned", turned], ["close", close], ["closer", closer], ["closest", closest]];
  if (window.cavitas.frames > 3) {
    steps.push(["frame1", turned, () => window.cavitas.setFrame(1)], ["between", turned, () => window.cavitas.setPhase(1, 2, 0.5)],
      ["between-late", close, () => window.cavitas.setPhase(2, 3, 0.25)], ["between-closer", closer, () => window.cavitas.setPhase(3, 4, 0.6)]);
  }
  const out = {};
  for (const [label, view, move] of steps) {
    viewer.setView(view);
    if (move) { move(); await window.cavitas.settled(); }
    viewer.draw(true);
    const timed = await window.cavitas.webGpuTime(() => viewer.draw(true));
    const drawn = window.cavitas.renderedBy();
    const whole = await window.cavitas.webGpuPicture(true);
    const culled = await window.cavitas.webGpuPicture(false);
    const kept = Object.entries(timed?.rows ?? {}).map(([kind, one]) => `${kind} ${one.kept}/${one.total}`).join(", ") || "none culled";
    out[label] = { backend: drawn.backend, reason: drawn.reason, whole: encoded(whole), culled: encoded(culled), kept, passes: Object.keys(timed?.passes ?? {}).join(" ") };
  }
  out.bytes = window.cavitas.webGpuBytes();
  return out;
}

/** Bytes that differ between two base64 pictures, or -1 where their sizes differ. */
function differ(a, b) {
  const x = Buffer.from(a, "base64"), y = Buffer.from(b, "base64");
  if (x.length !== y.length) return -1;
  let count = 0;
  for (let at = 0; at < x.length; at += 1) if (x[at] !== y[at]) count += 1;
  return count;
}

/** The pixels that differ between two base64 pictures, and the largest step of a channel among them. */
function pixelsApart(a, b) {
  const x = Buffer.from(a, "base64"), y = Buffer.from(b, "base64");
  let pixels = 0, largest = 0;
  for (let at = 0; at < Math.min(x.length, y.length); at += 4) {
    const step = Math.max(Math.abs(x[at] - y[at]), Math.abs(x[at + 1] - y[at + 1]), Math.abs(x[at + 2] - y[at + 2]), Math.abs(x[at + 3] - y[at + 3]));
    if (step) { pixels += 1; largest = Math.max(largest, step); }
  }
  return { pixels, largest };
}

/** One page's pictures of `document`. */
async function picturesOf(browser, document, engine) {
  const html = pageOf(document, engine);
  const server = createServer((_, response) => { response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); response.end(html); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: 720, height: 540 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await logAdapter(page);
  await page.waitForFunction(() => window.cavitas?.renderer?.());
  await page.waitForTimeout(2500);
  // A device whose pipelines compile slowly (the engine's) may still be starting: draw until WebGPU draws.
  await page.waitForFunction(() => { window.cavitas.renderer().draw(true); return window.cavitas.renderedBy().backend === "webgpu"; }, null, { timeout: 60000, polling: 250 });
  const result = await page.evaluate(picturesInPage);
  if (errors.length) console.log(`  ${engine ? "engine" : "reference"} errors: ${errors.join(" | ").slice(0, 600)}`);
  await page.close();
  server.close();
  return result;
}

const browser = await chromium.launch(gpuLaunch());
let failed = false;
for (const { name, document } of documents) {
  const reference = await picturesOf(browser, document, false);
  const engine = await picturesOf(browser, document, true);
  for (const label of Object.keys(engine).filter((key) => key !== "bytes")) {
    const e = engine[label], r = reference[label];
    const line = { backend: e.backend, culledVsWhole: differ(e.culled, e.whole), vsReference: differ(e.whole, r.whole), culledVsReference: differ(e.culled, r.culled),
      apart: pixelsApart(e.whole, r.whole), kept: e.kept, keptReference: r.kept, passes: e.passes };
    console.log(`${name}/${label}: ${JSON.stringify(line)}`);
    if (e.backend !== "webgpu" || line.culledVsWhole !== 0 || line.vsReference !== 0) failed = true;
  }
  console.log(`${name} bytes: engine ${JSON.stringify(engine.bytes)}; reference ${JSON.stringify(reference.bytes)}`);
}
await browser.close();
process.exit(failed ? 1 : 0);
