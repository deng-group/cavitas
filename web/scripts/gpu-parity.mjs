/**
 * Whether the WebGPU backend draws what the WebGL one draws (`spec/rendering/webgpu.md`).
 *
 * Usage: node scripts/gpu-parity.mjs [bundle.html] [OUTDIR]
 *
 * Each case is drawn twice by the same bundle in the same browser, at the same
 * size and camera: once with `__CAVITAS_RENDERER__ = "webgl"`, read back with
 * `readPixels`, and once with `"webgpu"`, read back through
 * `window.cavitas.webGpuPicture()` after checking `renderedBy()` says WebGPU
 * drew it (a fixture WebGPU refuses would otherwise compare WebGL with itself).
 * The WebGPU picture is drawn whole, every row, and compared with WebGL; it is
 * then drawn culled and must equal the whole one to the pixel (a difference
 * fails the run), and its coverage may differ from WebGL's on at most `COVERAGE`
 * of the picture (more fails the run). Reported per view: pixels that differ and by how much, and how
 * many went from background to drawn and back, which is coverage rather than shading.
 * A case that carries a sequence adds two views: frame 1, and a still parked
 * halfway between frames 1 and 2 (`setPhase`). `PROJECTION=perspective` draws
 * every case through the perspective camera; `STYLE` merges settings into every
 * case's style (`'{"showGuestEdge":true}'`). Two
 * rasterizers never agree to the pixel; a systematic coverage loss or a colour
 * bias is what this is for. `DOCUMENTS` adds scene documents as cases; with
 * OUTDIR both pictures of every view are written as raw RGBA rows. `NO_CAVITIES=1`
 * takes cavity markers and badges out of every case. `BOND_PRIMITIVE`
 * sets `__CAVITAS_BOND_PRIMITIVE__` on both pages; `quad` matches WebGPU's sticks.
 * Chromium is started with `--enable-unsafe-webgpu` and, unless `CHROME_ARGS`
 * replaces them, the flags that let SwiftShader present WebGPU; `CHROME_PATH`
 * picks the browser and `HEADED=1` draws headed, for a machine with a GPU.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const HERE = import.meta.dirname;
const [bundlePath = resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html"), outdir] = process.argv.slice(2);
if (outdir) mkdirSync(outdir, { recursive: true });
const bundle = readFileSync(bundlePath, "utf8");

const contacts = JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document;
const CASES = [{ name: "contacts", document: contacts }];
for (const extra of process.env.DOCUMENTS?.split(",").filter(Boolean) ?? []) {
  CASES.push({ name: extra.replace(/.*\//, "").replace(/\.json$/, ""), document: JSON.parse(readFileSync(extra, "utf8")) });
}

/** Without these, Chromium's software GPU cannot present a WebGPU canvas and loses every context on the first frame. */

function pageOf(document, backend) {
  const scene = { ...document, ...(process.env.NO_CAVITIES ? { cavities: [] } : {}),
    style: { ...document.style, panelOpen: false, showChrome: false, projection: process.env.PROJECTION ?? "orthographic", ...JSON.parse(process.env.STYLE ?? "{}") } };
  const primitive = process.env.BOND_PRIMITIVE ? `window.__CAVITAS_BOND_PRIMITIVE__=${JSON.stringify(process.env.BOND_PRIMITIVE)};` : "";
  const script = `<script>${primitive}window.__CAVITAS_RENDERER__=${JSON.stringify(backend)};window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`;
  return bundle.replace("<head>", `<head>${script}`);
}

async function pictures(browser, document, backend) {
  const html = pageOf(document, backend);
  const server = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: 720, height: 540 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && console.log(`  ${backend} console: ${message.text()}`));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await logAdapter(page);
  await page.waitForFunction(() => window.cavitas?.renderer?.());
  await page.evaluate(() => window.cavitas.setChrome(false));
  await page.waitForTimeout(2500);
  // A device whose pipelines compile slowly may still be starting: draw until WebGPU draws (or WebGL, on its page).
  if (backend === "webgpu") await page.waitForFunction(() => { window.cavitas.renderer().draw(true); return window.cavitas.renderedBy().backend === "webgpu"; }, null, { timeout: 60000, polling: 250 }).catch(() => {});
  const shots = await page.evaluate(async (backend) => {
    const viewer = window.cavitas.renderer();
    const fitted = viewer.getView();
    const turn = (view, [ax, ay, az], degrees) => {
      const half = (degrees * Math.PI) / 360;
      const [x, y, z, w] = view.slice(4);
      const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
      return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x, bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
    };
    const turned = turn(turn(fitted, [1, 0, 0], 40), [0, 1, 0], 30);
    const close = [...turned.slice(0, 3), turned[3] * 0.35, ...turned.slice(4)];
    const out = {};
    const steps = [["fitted", fitted], ["turned", turned], ["close", close]];
    // A sequence also moves its atoms: a later frame, and a still parked halfway between two.
    if (window.cavitas.frames > 2) steps.push(["frame1", fitted, () => window.cavitas.setFrame(1)], ["between", fitted, () => window.cavitas.setPhase(1, 2, 0.5)]);
    for (const [label, view, move] of steps) {
      viewer.setView(view);
      if (move) {
        move();
        await window.cavitas.settled();
      }
      viewer.draw(true);
      const drawn = window.cavitas.renderedBy();
      if (backend === "webgpu") {
        if (drawn.backend !== "webgpu") { out[label] = { refused: drawn.reason }; continue; }
        const encoded = (picture) => {
          let text = "";
          for (let at = 0; at < picture.pixels.length; at += 32768) text += String.fromCharCode(...picture.pixels.subarray(at, at + 32768));
          return { width: picture.width, height: picture.height, pixels: btoa(text), flipped: false };
        };
        const whole = encoded(await window.cavitas.webGpuPicture(true));
        out[label] = { ...whole, culled: encoded(await window.cavitas.webGpuPicture(false)) };
      } else {
        const canvas = viewer.getCanvas();
        const gl = canvas.getContext("webgl2");
        const pixels = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let text = "";
        for (let at = 0; at < pixels.length; at += 32768) text += String.fromCharCode(...pixels.subarray(at, at + 32768));
        out[label] = { width: canvas.width, height: canvas.height, pixels: btoa(text), flipped: true };
      }
    }
    return out;
  }, backend);
  await page.close();
  server.close();
  if (errors.length) console.log(`  ${backend} page errors: ${errors.join(" | ")}`);
  return shots;
}

/** Rows top first, whichever way the backend reads them. */
function rowsOf(shot) {
  const bytes = Buffer.from(shot.pixels, "base64");
  if (!shot.flipped) return bytes;
  const row = shot.width * 4;
  const out = Buffer.alloc(bytes.length);
  for (let y = 0; y < shot.height; y += 1) bytes.copy(out, y * row, (shot.height - 1 - y) * row, (shot.height - y) * row);
  return out;
}

/** Raw RGBA rows, top first, named with their size: `<name>-<width>x<height>.rgba`. */
function save(path, shot, rows) {
  writeFileSync(`${path}-${shot.width}x${shot.height}.rgba`, rows);
}

const browser = await chromium.launch(gpuLaunch());
let refused = false;
/**
 * The share of a picture whose coverage may differ from WebGL: two rasterizers' noise stays near 0.4 % at most on these
 * cases; a misdrawn mesh (a hull read with the wrong vertex stride) moved 7 to 60 %.
 */
const COVERAGE = 0.01;
let exact = true;
for (const { name, document } of CASES) {
  console.log(`${name}: ${(document.sites?.length ?? document.sites?.count) || "packed"} sites`);
  const gl = await pictures(browser, document, "webgl");
  const gpu = await pictures(browser, document, "webgpu");
  for (const label of Object.keys(gl)) {
    if (gpu[label].refused) {
      refused = true;
      console.log(`${name}/${label}: WebGPU did not draw it (${gpu[label].refused})`);
      continue;
    }
    const a = rowsOf(gl[label]);
    const b = rowsOf(gpu[label]);
    if (gl[label].width !== gpu[label].width || gl[label].height !== gpu[label].height) {
      console.log(`${name}/${label}: sizes differ, ${gl[label].width}x${gl[label].height} against ${gpu[label].width}x${gpu[label].height}`);
      continue;
    }
    const bg = [a[0], a[1], a[2]];
    let differ = 0, worst = 0, gained = 0, lost = 0;
    for (let at = 0; at < a.length; at += 4) {
      const step = Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2]));
      if (!step) continue;
      differ += 1;
      worst = Math.max(worst, step);
      const aBg = a[at] === bg[0] && a[at + 1] === bg[1] && a[at + 2] === bg[2];
      const bBg = b[at] === bg[0] && b[at + 1] === bg[1] && b[at + 2] === bg[2];
      if (aBg && !bBg) gained += 1;
      if (!aBg && bBg) lost += 1;
    }
    console.log(`${name}/${label}: ${differ} of ${a.length / 4} pixels differ, by at most ${worst}; WebGPU drew ${gained} pixels WebGL left as background and left ${lost} it drew`);
    if (gained + lost > (a.length / 4) * COVERAGE) {
      console.log(`${name}/${label}: coverage differs from WebGL in more than ${COVERAGE * 100} % of the picture`);
      exact = false;
    }
    const culled = rowsOf(gpu[label].culled);
    let moved = 0;
    for (let at = 0; at < b.length; at += 4) if (b[at] !== culled[at] || b[at + 1] !== culled[at + 1] || b[at + 2] !== culled[at + 2]) moved += 1;
    console.log(`${name}/${label}: culled WebGPU against whole WebGPU, ${moved} pixels differ`);
    if (moved) exact = false;
    if (outdir) save(resolve(outdir, `${name}-${label}-culled`), gpu[label].culled, culled);
    if (outdir) {
      save(resolve(outdir, `${name}-${label}-webgl`), gl[label], a);
      save(resolve(outdir, `${name}-${label}-webgpu`), gpu[label], b);
    }
  }
}
await browser.close();
if (refused || !exact) process.exitCode = 1;
