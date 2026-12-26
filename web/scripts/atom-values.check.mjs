/**
 * A layer's values on the atoms (`spec/engine/layers.md`, "Values on atoms"), drawn and timed.
 *
 * Pictures: a short run of the sample structure is drawn with each kind of channel, on a frame and between two, by WebGL and by WebGPU. The two renderers must agree as closely as they do with no channel. Given another build's page as BEFORE.html, each picture is compared with that build's, and with no channel the two must be the same to the byte.
 * POINTS=1 compares the points path with the meshes instead, both by WebGPU at one sample a pixel, on a still supercell near enough for quads and far enough for points.
 * CULLED=1 compares WebGPU's picture with hidden rows left out against its picture of every row, to the byte, on a supercell seen whole and from close by; then a moving frame drawn at half the canvas with its small atoms laid by compute against the same frame drawn by quads.
 * SITES=100000,1000000 times played steps instead: the page's own time for a drawn step, within a frame and onto the next, for each bundle in turn.
 *   node scripts/atom-values.check.mjs [BEFORE.html]   (after pnpm build; PYTHON names the interpreter, OUT keeps the pictures, ONLY picks cases, BACKENDS renderers)
 */
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch, logAdapter } from "./gpu-browser.mjs";

const root = resolve(import.meta.dirname, "../..");
const bundles = { now: readFileSync(resolve(root, "cavitas/studio/assets/cavitas-ui.html"), "utf8") };
if (process.argv[2]) bundles.before = readFileSync(process.argv[2], "utf8");
const FRAMES = 4;
const quiet = { panelOpen: false, showChrome: false, showPanelToggle: false, axes: { show: false } };

const sceneOf = (repeat, count = FRAMES) => JSON.parse(execFileSync(process.env.PYTHON ?? "python", ["-c", `
import json, sys
import numpy as np
import ase.io
import cavitas
atoms = ase.io.read("sample_data/Al_0co2-1.cif").repeat(${JSON.stringify(repeat)})
rng = np.random.default_rng(0)
frames = []
for index in range(${count}):
    frame = atoms.copy()
    frame.positions += rng.normal(0.0, 0.05, frame.positions.shape)
    frames.append(frame)
view = cavitas.View(frames[0], cavities=()) if len(frames) == 1 else cavitas.View(cavitas.Trajectory(cavitas.load_structure("sample_data/Al_0co2-1.cif", cavities=False).structure if ${repeat[0]} == 1 else frames[0], np.stack([f.positions for f in frames])), cavities=())
print(json.dumps({"scene": view.document, "sites": len(atoms)}))
`], { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 }).trim().split("\n").at(-1));

/** A supercell of `side` cells each way as the page's own script, its sites and frames in columns a document's JSON does not hold, and the process that serves the frames a page of this size fetches. */
let frames = null;
async function headOf(side) {
  const work = mkdtempSync(join(tmpdir(), "atom-values-")), file = join(work, "page.html");
  try {
    frames?.process.kill();
    const process_ = spawn(process.env.PYTHON ?? "python", ["-W", "ignore", "-c", `
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
import ase.io
import cavitas
from cavitas.studio import stream_serving
atoms = ase.io.read("sample_data/Al_0co2-1.cif").repeat((${side}, ${side}, ${side}))
frames = np.stack([atoms.positions + np.random.default_rng(index).normal(0.0, 0.05, atoms.positions.shape) for index in range(${FRAMES})])
view = cavitas.View(cavitas.Trajectory(atoms, frames), cavities=(), panel_open=False, show_chrome=False)
open(sys.argv[1], "w").write(view.page_html())
class Frames(BaseHTTPRequestHandler):
    def do_GET(self):
        stream_serving.route(self)
    def log_message(self, *_):
        pass
server = ThreadingHTTPServer(("127.0.0.1", 0), Frames)
print(server.server_address[1], len(atoms), flush=True)
server.serve_forever()
`, file], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
    const [port, sites] = await new Promise((done, fail) => {
      process_.stdout.once("data", (line) => done(String(line).trim().split(" ").map(Number)));
      process_.once("exit", (code) => fail(new Error(`the supercell's page was not made (${code})`)));
    });
    frames = { process: process_, port };
    const page = readFileSync(file, "utf8"), [, after] = bundles.now.split(/<head>(.*)/s);
    if (!page.endsWith(after)) throw new Error("the page is not the bundle with a script put in its head: run pnpm build");
    return { head: page.slice(page.indexOf("<head>") + 6, page.length - after.length), sites };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

const wave = (sites, frame, scale = 1, shift = 0) => Array.from({ length: sites }, (_, i) => shift + scale * (0.5 + 0.5 * Math.sin(1.7 * i + 0.9 * frame)));
const perFrame = (channels) => ({ engineApi: "0.1.0", periodicity: "cell", time: { mode: "perFrame", frames: Array.from({ length: FRAMES }, (_, frame) => ({ primitives: [], atomChannels: channels(frame) })) } });
const viridis = { map: "viridis", range: [0, 1], scale: "linear" };
const casesFor = (sites) => {
  const some = Array.from({ length: Math.floor(sites / 3) }, (_, i) => 3 * i);
  const sparse = (frame) => { const values = wave(sites, frame); return { sites: some, values: some.map((site) => values[site]) }; };
  return {
    none: null,
    color: perFrame((frame) => [{ target: "color", values: wave(sites, frame), mapping: viridis }]),
    logarithm: perFrame((frame) => [{ target: "color", values: wave(sites, frame).map((v) => 10 ** (4 * v - 2)), mapping: { map: "turbo", range: [0.01, 100], scale: "log", window: [0.1, 0.9] } }]),
    sparse: perFrame((frame) => (frame % 2 ? [] : [{ target: "color", ...sparse(frame), mapping: viridis }])),
    size: perFrame((frame) => [{ target: "size", values: wave(sites, frame), range: [0, 1], output: [0.4, 1.8] }]),
    opacity: perFrame((frame) => [{ target: "opacity", values: wave(sites, frame), range: [0, 1], output: [0.2, 1] }]),
    visibility: perFrame((frame) => [{ target: "visibility", values: wave(sites, frame), threshold: 0.5 }]),
    together: perFrame((frame) => [{ target: "color", values: wave(sites, frame), mapping: viridis }, { target: "size", values: wave(sites, frame, 1, 0.3), range: [0, 1.3], output: [0.6, 1.3] },
      { target: "opacity", ...sparse(frame), range: [0, 1], output: [0.3, 1] }]),
  };
};

let served = "";
const server = createServer(async (request, response) => {
  if (!request.url.startsWith("/frames/")) return response.writeHead(200, { "Content-Type": "text/html" }).end(served);
  try {
    const piece = await fetch(`http://127.0.0.1:${frames.port}${request.url}`);
    response.writeHead(piece.status, { "Content-Type": piece.headers.get("content-type") ?? "application/octet-stream" }).end(Buffer.from(await piece.arrayBuffer()));
  } catch { if (!response.headersSent) response.writeHead(502).end(); }
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const browser = await chromium.launch(gpuLaunch());
const failures = [];

/** A page of `bundle` drawing `scene` with `backend`, and `layer` on it. */
async function open(bundle, scene, backend, layer, switches = {}) {
  const document = scene.head ? undefined : { ...scene, style: { ...scene.style, ...quiet, ...JSON.parse(process.env.STYLE ?? "{}") }, ...(layer ? { layers: { values: layer } } : {}) };
  const boot = { __CAVITAS_RENDERER__: backend, __CAVITAS_WARM__: false, __CAVITAS_SCENE__: document, ...switches };
  const head = scene.head && (layer ? scene.head.replace('"version":', () => `"layers":${JSON.stringify({ values: layer })},"version":`) : scene.head);
  served = bundles[bundle].replace("<head>", () => `<head>${head ?? ""}<script>Object.assign(window,${JSON.stringify(boot).replace(/</g, "\\u003c")});</script>`);
  const context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  const because = (error) => { throw new Error(`${bundle} ${backend}: ${errors.join(" | ").slice(0, 1500)} ${error}`); };
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: process.env.SITES ? 300000 : 60000 }).catch(because);
  await page.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); });
  await page.waitForFunction((asked) => { window.cavitas.renderer().draw(true); return window.cavitas.renderedBy().backend === asked; }, backend, { timeout: 120000, polling: 250 }).catch(because);
  return { page, errors, close: () => context.close() };
}

/** In the page: the picture at a playhead between two frames, as RGBA bytes in base64 beside its PNG. */
async function pictureAt([frame, phase]) {
  if (phase) window.cavitas.setPhase(frame, frame + 1, phase); else window.cavitas.setFrame(frame);
  await window.cavitas.settled();
  window.cavitas.renderer().draw(true);
  const url = await window.cavitas.capture({ scale: 1, crop: false, margin: 0, density: 1 });
  const image = new Image();
  await new Promise((done, fail) => { image.onload = done; image.onerror = fail; image.src = url; });
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), painter = canvas.getContext("2d");
  painter.drawImage(image, 0, 0);
  const { data } = painter.getImageData(0, 0, image.width, image.height);
  let text = "";
  for (let at = 0; at < data.length; at += 32768) text += String.fromCharCode(...data.subarray(at, at + 32768));
  return { url, bytes: btoa(text) };
}

/** How far apart two pictures are: pixels that differ, those a level of 8 or more apart, the largest step, and the mean over the picture. */
function apart(a, b) {
  const x = Buffer.from(a.bytes, "base64"), y = Buffer.from(b.bytes, "base64");
  if (x.length !== y.length) return { pixels: -1, plain: -1, largest: 255, mean: 255 };
  let pixels = 0, plain = 0, largest = 0, sum = 0;
  for (let at = 0; at < x.length; at += 4) {
    const step = Math.max(...[0, 1, 2].map((axis) => Math.abs(x[at + axis] - y[at + axis])));
    if (step) pixels += 1;
    if (step >= 8) plain += 1;
    largest = Math.max(largest, step); sum += step;
  }
  return { pixels, plain, largest, mean: +(sum / (x.length / 4)).toFixed(4) };
}

const PLACES = [[0, 0], [1, 0.4], [2, 0.75]];

async function pictures() {
  const { scene, sites } = sceneOf([1, 1, 1]);
  const spread = {};
  for (const [name, layer] of Object.entries(casesFor(sites))) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
    const shots = {};
    for (const bundle of Object.keys(bundles)) for (const backend of ["webgl", "webgpu"]) {
      const { page, errors, close } = await open(bundle, scene, backend, layer);
      await logAdapter(page);
      shots[`${bundle} ${backend}`] = [];
      for (const place of PLACES) shots[`${bundle} ${backend}`].push(await page.evaluate(pictureAt, place));
      if (errors.length) { console.log(`  ${name} ${bundle} ${backend}: ${errors.join(" | ").slice(0, 900)}`); if (bundle === "now") failures.push(`${name} ${backend} page errors`); }
      await close();
    }
    if (process.env.OUT) for (const [key, taken] of Object.entries(shots)) taken.forEach(({ url }, at) => writeFileSync(resolve(process.env.OUT, `${name}-${key.replace(" ", "-")}-${at}.png`), Buffer.from(url.split(",")[1], "base64")));
    PLACES.forEach((place, at) => {
      const between = apart(shots["now webgl"][at], shots["now webgpu"][at]);
      if (name === "none") spread[at] = between;
      const line = { renderers: between };
      if (bundles.before) for (const backend of ["webgl", "webgpu"]) line[backend] = apart(shots[`now ${backend}`][at], shots[`before ${backend}`][at]);
      console.log(`${name} at ${place.join("+")}: ${JSON.stringify(line)}`);
      if (spread[at] && between.mean > spread[at].mean * 2 + 0.2) failures.push(`${name} at ${place}: the renderers disagree`);
      if (name === "none" && bundles.before && (line.webgl.pixels || line.webgpu.pixels)) failures.push(`no channel at ${place}: not the picture of the other build`);
    });
  }
}

/** In the page: the page's milliseconds for a drawn step between two frames, for the first one between a new pair, and for the slowest, over the second lap of the run. */
async function steps() {
  const within = [], onto = [], viewer = window.cavitas.renderer();
  await window.cavitas.settled();
  for (let step = 0; step < 48; step += 1) {
    const time = (step / 8) % 3, frame = Math.min(2, Math.floor(time));
    const began = performance.now();
    // The draw that moves the playhead: a second draw of the same moment finds its work done.
    window.cavitas.setPhase(frame, frame + 1, Math.min(0.999, time - frame));
    viewer.draw(true);
    const spent = performance.now() - began;
    if (step >= 24) (step % 8 === 1 ? onto : within).push(spent);
    await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)));
  }
  const median = (values) => +values.sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2);
  const slowest = +Math.max(...within, ...onto).toFixed(2);
  return { within: median(within), onto: median(onto), slowest, backend: window.cavitas.renderedBy().backend };
}

/** The points path against the meshes, on one still frame of a supercell. */
async function points() {
  const { scene, sites } = sceneOf([4, 4, 4], 1), still = (layer) => layer && { ...layer, time: { mode: "static", data: layer.time.frames[0] } }, spread = {};
  for (const [name, layer] of Object.entries(casesFor(sites))) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
    for (const zoom of [1, 0.3]) {
      const taken = [];
      for (const from of [0, false]) {
        const { page, errors, close } = await open("now", { ...scene, camera: { ...scene.camera, zoom } }, "webgpu", still(layer), { __CAVITAS_POINTS__: from, __CAVITAS_SAMPLES__: 1 });
        const drawn = await page.evaluate(() => ({ refused: window.cavitas.renderedBy().pointsRefused, moving: window.cavitas.renderedBy() }));
        if (from === 0 && drawn.refused?.length !== 0) failures.push(`${name}: not drawn as points (${drawn.refused})`);
        await page.waitForFunction(() => { window.cavitas.renderer().draw(true); return !window.cavitas.renderedBy().pointsPending; }, null, { timeout: 60000, polling: 250 });
        await page.waitForTimeout(1500);
        taken.push(await page.evaluate(pictureAt, [0, 0]));
        if (errors.length) { console.log(`  ${name} ${from}: ${errors.join(" | ").slice(0, 900)}`); failures.push(`${name} page errors`); }
        await close();
      }
      if (process.env.OUT) taken.forEach(({ url }, at) => writeFileSync(resolve(process.env.OUT, `points-${name}-${zoom}-${at ? "meshes" : "points"}.png`), Buffer.from(url.split(",")[1], "base64")));
      const between = apart(...taken);
      if (name === "none") spread[zoom] = between;
      console.log(`${name} at zoom ${zoom}: ${JSON.stringify(between)}`);
      if (spread[zoom] && between.mean > spread[zoom].mean * 2 + 0.3) failures.push(`${name} at zoom ${zoom}: the points path disagrees with the meshes`);
    }
  }
}

/** A supercell with its hidden rows left out against every row drawn, and what was left out. */
async function culled() {
  const { head, sites } = await headOf(6);
  for (const [name, layer] of Object.entries(casesFor(sites))) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
    const { page, errors, close } = await open("now", { head }, "webgpu", layer, { __CAVITAS_CULL__: "always" });
    await logAdapter(page);
    for (const zoom of [1, 3, 8]) for (const place of [[1, 0], [2, 0.4]]) {
      const seen = await page.evaluate(async ({ zoom, place: [frame, phase] }) => {
        const c = window.cavitas;
        c.setCamera({ zoom, angles: [20, 30, 0] });
        if (phase) c.setPhase(frame, frame + 1, phase); else c.setFrame(frame);
        await c.settled();
        for (let warm = 0; warm < 3; warm += 1) c.renderer().draw(true);
        const timed = await c.webGpuTime(() => c.renderer().draw(true)), whole = await c.webGpuPicture(true), kept = await c.webGpuPicture(false);
        let apart = 0;
        for (let at = 0; at < whole.pixels.length; at += 1) if (whole.pixels[at] !== kept.pixels[at]) apart += 1;
        const painted = whole.pixels.reduce((sum, value, at) => sum + (at % 4 !== 3 && value < 250 ? 1 : 0), 0);
        return { apart, painted, passes: Object.keys(timed?.passes ?? {}).join(" "), kept: Object.entries(timed?.rows ?? {}).map(([kind, one]) => `${kind} ${one.kept}/${one.total}`).join(", ") };
      }, { zoom, place });
      console.log(`${name} at zoom ${zoom}, ${place.join("+")}: ${JSON.stringify(seen)}`);
      if (seen.apart || !seen.painted) failures.push(`${name} at zoom ${zoom}, ${place}: ${seen.apart} bytes differ with hidden rows left out`);
    }
    if (errors.length) { console.log(`  ${name}: ${errors.join(" | ").slice(0, 900)}`); failures.push(`${name} page errors`); }
    await close();
    const moving = [];
    for (const splat of [4, false]) {
      const opened = await open("now", { head }, "webgpu", layer, { __CAVITAS_GOVERNOR__: 0.5, __CAVITAS_ENGINE_SPLAT__: splat });
      moving.push(await opened.page.evaluate(async () => {
        const c = window.cavitas, viewer = c.renderer();
        c.setSettings({ adaptiveResolution: true });
        c.setCamera({ zoom: 1, angles: [20, 30, 0] });
        await c.settled();
        for (let warm = 0; warm < 3; warm += 1) viewer.draw();
        // Asked for together, before the page draws the frame again at rest.
        const [timed, picture] = await Promise.all([c.webGpuTime(() => viewer.draw(false)), c.webGpuPicture(true)]);
        return { splatted: timed.splatted, pixels: Array.from(picture.pixels) };
      }));
      if (opened.errors.length) failures.push(`${name} moving: ${opened.errors[0].slice(0, 300)}`);
      await opened.close();
    }
    const [laid, quads] = moving, apartBy = laid.pixels.filter((value, at) => Math.abs(value - quads.pixels[at]) > 1).length;
    console.log(`${name}, moving: ${laid.splatted} atoms laid by compute, ${quads.splatted} without; ${apartBy} of ${laid.pixels.length} bytes over a level apart`);
    if (laid.pixels.length !== quads.pixels.length || apartBy > laid.pixels.length * 0.001) failures.push(`${name}: small atoms laid by compute differ from their quads`);
  }
}

async function speed() {
  for (const asked of process.env.SITES.split(",").map(Number)) {
    const { head, sites } = await headOf(Math.max(1, Math.round(Math.cbrt(asked / 104))));
    const cases = casesFor(sites);
    for (const name of (process.env.ONLY ?? "none,color,opacity").split(",")) for (const backend of (process.env.BACKENDS ?? "webgpu,webgl").split(",")) for (const bundle of [...Object.keys(bundles), ...Object.keys(bundles).reverse()]) {
      const { page, errors, close } = await open(bundle, { head }, backend, cases[name]);
      await logAdapter(page);
      console.log(`${sites} atoms, ${name}, ${bundle}: ${JSON.stringify(await page.evaluate(steps))}${errors.length ? ` errors: ${errors[0].slice(0, 300)}` : ""}`);
      await close();
    }
  }
}

try {
  if (process.env.SITES) await speed(); else if (process.env.POINTS) await points(); else if (process.env.CULLED) await culled(); else await pictures();
} finally {
  await browser.close();
  frames?.process.kill();
  await new Promise((closed) => server.close(closed));
}
if (failures.length) { console.error(failures.join("\n")); process.exit(1); }
console.log(process.env.SITES ? "steps timed" : "every channel draws alike in both renderers");
