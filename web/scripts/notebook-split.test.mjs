/**
 * A notebook split is one object: its panes are drawn by the split, in one
 * context and one animation frame.
 *
 * Every pane runs in the split's own document and draws into its one canvas
 * (`viewer/gl/shared.ts`), in a notebook's frame as on a served page. What that
 * has to keep: one context for the split and none for its panes; the picture a
 * pane gives an export, which must be the served split's picture pixel for
 * pixel; a drag, whose turn reaches every linked pane in the same frame of the
 * split; and a scene past its budget, drawn whole once the split is quiet.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { loadedPanes, shellOf } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const [notebookCell, servedPage] = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(3):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.2 * index], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name, height=400, width="900px")
split = cavitas.Split(band("left"), band("right"), height=400, width="900px")
sys.stdout.write(json.dumps([split._repr_html_(), split.page_html()]))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
  ).toString(),
);

const host = resolve(REPO, "notebook-split.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(host, `<!doctype html><html><body style="margin:0">${notebookCell}</body></html>`, "utf-8");
const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(servedPage);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
await context.addInitScript(() => {
  window.__CAVITAS_RENDERER__ = "webgl";
  window.__drawn = [];
  window.__ticks = [];
  const gl = WebGL2RenderingContext.prototype;
  const locate = gl.getUniformLocation;
  gl.getUniformLocation = function (program, name) {
    const found = locate.call(this, program, name);
    if (found) found.__name = name;
    return found;
  };
  let rect = "";
  let program = null;
  let logged = "";
  const held = new WeakMap();
  const viewport = gl.viewport;
  gl.viewport = function (x, ...rest) {
    rect = String(x);
    return viewport.call(this, x, ...rest);
  };
  const use = gl.useProgram;
  gl.useProgram = function (next) {
    program = next;
    return use.call(this, next);
  };
  const matrix = gl.uniformMatrix4fv;
  gl.uniformMatrix4fv = function (location, transpose, data, ...rest) {
    if (location?.__name === "modelViewMatrix" && program) held.set(program, Array.from(data).slice(0, 11).map((value) => value.toFixed(4)).join(","));
    return matrix.call(this, location, transpose, data, ...rest);
  };
  for (const name of ["drawArrays", "drawElements"]) {
    const call = gl[name];
    gl[name] = function (...args) {
      const rotation = program && held.get(program);
      if (rotation && `${rect}|${rotation}` !== logged) {
        logged = `${rect}|${rotation}`;
        window.__drawn.push([window.__ticks.length, rect, rotation]);
      }
      return call.apply(this, args);
    };
  }
  window.__contexts = 0;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const made = getContext.call(this, kind, ...rest);
    if (made && /webgl/.test(kind) && !this.__counted) {
      this.__counted = true;
      window.__contexts += 1;
    }
    return made;
  };
});
const errors = [];

/** A page's panes by index, once each has drawn, and the split's own document. */
async function open(url, viewport) {
  const page = await context.newPage();
  if (viewport) await page.setViewportSize(viewport);
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(url);
  let split = null;
  let panes = [];
  for (let attempt = 0; attempt < 200 && panes.length < 2; attempt += 1) {
    await page.waitForTimeout(150);
    split = await shellOf(page);
    panes = [];
    for (const pane of await loadedPanes(split)) if (await pane.evaluate(() => Boolean(window.cavitas.renderer()))) panes.push(pane);
  }
  await page.waitForTimeout(1500);
  return { page, panes, split };
}

const notebook = await open(pathToFileURL(host).href);
// The served split fills its window, which is given the notebook cell's size.
const served = await open(`http://127.0.0.1:${server.address().port}/`, { width: 900, height: 400 });
check("both splits open", notebook.panes.filter(Boolean).length === 2 && served.panes.filter(Boolean).length === 2);

let contexts = 0;
for (const frame of notebook.page.frames()) contexts += await frame.evaluate(() => window.__contexts).catch(() => 0);
check("the notebook split draws with one context, and its panes hold none of their own", contexts === 1, `${contexts}`);

/** The pixels of a PNG data URI, decoded in the given page. */
const pixels = (page, uri) =>
  page.evaluate(async (uri) => {
    const image = new Image();
    image.src = uri;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const painter = canvas.getContext("2d");
    painter.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: Array.from(painter.getImageData(0, 0, image.width, image.height).data) };
  }, uri);

for (const index of [0, 1]) {
  const picture = (pane) => pane.evaluate(() => window.cavitas.renderer().pngURI());
  const mine = await pixels(notebook.page, await picture(notebook.panes[index]));
  const theirs = await pixels(notebook.page, await picture(served.panes[index]));
  let moved = 0;
  let most = 0;
  if (mine.width === theirs.width && mine.height === theirs.height) {
    for (let at = 0; at < mine.data.length; at += 4) {
      const change = Math.max(...[0, 1, 2, 3].map((channel) => Math.abs(mine.data[at + channel] - theirs.data[at + channel])));
      if (change) moved += 1;
      most = Math.max(most, change);
    }
  }
  check(
    `pane ${index}'s exported picture is the served split's, pixel for pixel`,
    mine.width === theirs.width && mine.height === theirs.height && moved === 0,
    `${mine.width}x${mine.height} vs ${theirs.width}x${theirs.height}, ${moved} pixels differ, by up to ${most}`,
  );
}

// A drag in the left pane: the split must draw both panes at each turn in
// the same frame of its own. Read at the WebGL call in the split, where the
// pictures are made: the rotation each pane's rectangle is drawn at (three
// skips an upload its program already holds, so it is kept per program).
const { page, panes, split } = notebook;
await split.evaluate(() => {
  window.__drawn = [];
  window.__ticks = [];
  const tick = () => {
    window.__ticks.push(0);
    window.__tick = requestAnimationFrame(tick);
  };
  window.__tick = requestAnimationFrame(tick);
});
await page.mouse.move(220, 200);
await page.mouse.down();
for (let step = 0; step < 60; step += 1) {
  await page.mouse.move(220 + 150 * Math.sin(step / 8), 200 + 50 * Math.cos(step / 11));
  await page.waitForTimeout(16);
}
await page.mouse.up();
await page.waitForTimeout(500);
const drawn = await split.evaluate(() => (cancelAnimationFrame(window.__tick), window.__drawn));
const rects = [...new Set(drawn.map(([, rect]) => rect))];
const firstFrame = new Map();
for (const [frame, rect, rotation] of drawn) {
  const seen = firstFrame.get(rotation) ?? new Map();
  if (!seen.has(rect)) seen.set(rect, frame);
  firstFrame.set(rotation, seen);
}
let matched = 0;
let apart = 0;
for (const seen of firstFrame.values()) {
  if (seen.size < rects.length) continue;
  matched += 1;
  const frames = [...seen.values()];
  if (Math.max(...frames) !== Math.min(...frames)) apart += 1;
}
check("the split draws both panes at every turn", rects.length === 2 && matched >= 50, `${matched} turns in ${rects.length} rectangles`);
check("and draws each turn of both in the same frame", apart === 0, `${apart} of ${matched} a frame or more apart`);

// Refinement: a scene past its budget is drawn within it while it moves and
// whole once the split is quiet, by the split, into the pane's rectangle.
const bigCell = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
cell = Structure.from_file("tests/data/Al_0co2_empty.cif")
cell.make_supercell([3, 3, 3])
view = lambda: cavitas.View(cell, background_color="#000000", height=400, width="900px")
sys.stdout.write(cavitas.Split(view(), view(), height=400, width="900px")._repr_html_())
`,
  ],
  { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
).toString();
writeFileSync(host, `<!doctype html><html><body style="margin:0">${bigCell}</body></html>`, "utf-8");
const big = await open(pathToFileURL(host).href);
await big.panes[0].evaluate(async () => {
  window.cavitas.setChrome(false);
  const viewer = window.cavitas.renderer();
  viewer.pinBudget(537.3);
  const view = viewer.getView();
  viewer.setView([view[0], view[1], view[2], view[3] * 0.45 + 0.55 * 150, view[4], view[5], view[6], view[7]]);
  viewer.draw();
});
// The pane's middle, clear of the other pane and of what chrome is left.
const middle = { x: 60, y: 60, width: 320, height: 260 };
await big.page.waitForTimeout(2500);
const refined = await big.page.screenshot({ clip: middle });
await big.panes[0].evaluate(() => window.cavitas.renderer().draw(true));
await big.page.waitForTimeout(400);
const exact = await big.page.screenshot({ clip: middle });
const [a, b] = await Promise.all([refined, exact].map((png) => pixels(big.page, `data:image/png;base64,${png.toString("base64")}`)));
let refinedMoved = 0;
for (let at = 0; at < a.data.length; at += 4) {
  if (a.data[at] !== b.data[at] || a.data[at + 1] !== b.data[at + 1] || a.data[at + 2] !== b.data[at + 2]) refinedMoved += 1;
}
check("a pane past its budget is, at rest, the exact picture", refinedMoved === 0, `${refinedMoved} pixels differ`);

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
server.close();
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
