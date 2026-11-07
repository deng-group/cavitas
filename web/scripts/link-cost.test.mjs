/**
 * What a linked turn costs in a split, measured the same way on any build.
 *
 * Usage: node scripts/link-cost.test.mjs [label]
 *
 * REAL=<page.html> REAL_PANES=<n> adds a split of your own (a notebook cell's
 * `_repr_html_()`, whose first pane has a Properties tab): a drag, the rail and
 * the plot are measured on it as on the built cases.
 *
 * Every document on the page logs, at the WebGL call, each pane it draws and
 * the rotation that pane is drawn at (the rotation part of the first
 * `modelViewMatrix` it uploads for the pane: the scene's own turn, since the
 * camera looks straight down the axis), and the dragged pane logs each pointer
 * move with the view it produced. Matched up, those say for every step of a
 * drag:
 *
 * - how many animation frames apart the panes take the new rotation (the rule
 *   is none: every linked scene changes at once);
 * - how long from the pointer to the picture, in the dragged pane and in the
 *   slowest one;
 * - how long each frame's animation callbacks and message handlers take;
 * - how many bytes travel to the split per pane per frame.
 *
 * Then, on a scene past its budget, how many pixels the first frame of a turn
 * step leaves different from the settled picture: the view-dependent work
 * done in the pane (which rows are drawn, where labels stand) catching up.
 *
 * Only "frames apart" is a rule; the rest is reported, for comparing builds.
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { loadedPanes } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const label = process.argv[2] ?? "this build";

const built = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys
from pymatgen.core import Structure
import cavitas
small = Structure.from_file("tests/data/Al_0co2_empty.cif")
big = small.copy()
big.make_supercell([3, 3, 3])
view = lambda structure, name: cavitas.View(structure, title=name, height=400, width="900px")
split = lambda n, structure=small: cavitas.Split(*[view(structure, f"p{i}") for i in range(n)], height=400, width="900px")
def band(name, frames=24, **extra):
    made = []
    for index in range(frames):
        frame = small.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.05 * index], frac_coords=False)
        made.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(made, query=f"{name} band", sort="image", title=name, height=400, width="900px", **extra)
bands = lambda n, width: cavitas.Split(*[band(f"b{i}") for i in range(n)], height=800 if n > 6 else 400, width=width)
energies = {"energy": [-500 + 0.01 * index * (23 - index) for index in range(24)]}
plotted = cavitas.Split(*[band(f"b{i}", properties=energies) for i in range(2)], height=600, width="1400px")
two, six, twenty, heavy = split(2), split(6), split(20), split(2, big)
twenty = cavitas.Split(*[view(small, f"p{i}") for i in range(20)], height=800, width="1800px")
sys.stdout.write(json.dumps({
    "notebook-2": two._repr_html_(), "notebook-6": six._repr_html_(), "notebook-heavy": heavy._repr_html_(),
    "notebook-20": twenty._repr_html_(),
    "rail-lone": band("lone")._repr_html_(), "rail-notebook-2": bands(2, "900px")._repr_html_(),
    "rail-notebook-6": bands(6, "900px")._repr_html_(), "rail-notebook-20": bands(20, "1800px")._repr_html_(),
    "plot-notebook-2": plotted._repr_html_(),
    "served-2": two.page_html(), "served-6": six.page_html(), "served-20": twenty.page_html(),
    "lone": view(small, "lone")._repr_html_(),
    "lone-big": cavitas.View(small, title="lone", height=800, width="1800px")._repr_html_(),
}))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
  ).toString(),
);

if (process.env.REAL) built.real = readFileSync(process.env.REAL, "utf-8");

const host = resolve(REPO, "link-cost.test.html");
process.on("exit", () => rmSync(host, { force: true }));
let served = "";
const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(served);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1800, height: 800 } });
await context.addInitScript(() => {
  const at = () => performance.timeOrigin + performance.now();
  window.__drawn = [];
  window.__busy = [];
  // Every pointer move, in whichever document the browser gave it to: a pane,
  // or the split's own input over the panes.
  window.__inputs = [];
  // And when the page could first act on it: a move made while a frame is
  // being drawn is answered by the next frame, not by the rest of that one.
  window.__handled = [];
  window.addEventListener(
    "pointermove",
    (event) => {
      window.__inputs.push(performance.timeOrigin + event.timeStamp);
      window.__handled.push(performance.timeOrigin + performance.now());
    },
    true,
  );
  let rect = "own";
  let logged = "";
  const gl = WebGL2RenderingContext.prototype;
  const locate = gl.getUniformLocation;
  gl.getUniformLocation = function (program, name) {
    const found = locate.call(this, program, name);
    if (found) found.__name = name;
    return found;
  };
  const viewport = gl.viewport;
  gl.viewport = function (x, y, width, height) {
    rect = `${x}`;
    return viewport.call(this, x, y, width, height);
  };
  // three skips an upload whose value its program already holds, so the
  // rotation is kept per program and read at each draw call.
  const held = new WeakMap();
  let program = null;
  const use = gl.useProgram;
  gl.useProgram = function (next) {
    program = next;
    return use.call(this, next);
  };
  const matrix = gl.uniformMatrix4fv;
  gl.uniformMatrix4fv = function (location, transpose, data, ...rest) {
    if (location?.__name === "modelViewMatrix" && program) {
      const e = data;
      held.set(program, [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]);
    }
    return matrix.call(this, location, transpose, data, ...rest);
  };
  const log = () => {
    const rotation = program && held.get(program);
    if (!rotation) return;
    const key = `${rect}|${rotation.map((value) => value.toFixed(4)).join(",")}`;
    if (key === logged) return;
    logged = key;
    window.__drawn.push([at(), rect, rotation, window.__frame ?? -1]);
  };
  window.__uploads = [];
  // A step inside one gap moves no texture, only the phase the shader blends
  // the two bound frames at: that is a pane taking the step too. Read at the
  // draw, as the phase the pane is drawn with: panes share compiled programs,
  // and three sets a uniform only where the program does not already hold it,
  // so the second pane drawn at the first one's phase makes no call at all.
  const phases = new WeakMap();
  const drawnPhase = new Map();
  const scalar = gl.uniform1f;
  gl.uniform1f = function (location, value) {
    if (location?.__name === "phase" && program) phases.set(program, value);
    return scalar.call(this, location, value);
  };
  const phaseAtDraw = () => {
    if (!program || !phases.has(program)) return;
    const value = phases.get(program);
    if (drawnPhase.get(rect) === value) return;
    drawnPhase.set(rect, value);
    window.__uploads.push([at(), rect, window.__frame ?? -1]);
  };
  for (const name of ["texImage2D", "texSubImage2D"]) {
    const call = gl[name];
    gl[name] = function (...args) {
      if (args.includes(0x1406)) window.__uploads.push([at(), rect, window.__frame ?? -1]);
      return call.apply(this, args);
    };
  }
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
    const call = gl[name];
    gl[name] = function (...args) {
      log();
      phaseAtDraw();
      return call.apply(this, args);
    };
  }
  const frame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) =>
    frame((time) => {
      // Every callback of one animation frame is handed that frame's time:
      // what is drawn in it is known to be of that frame, however long it runs.
      window.__frame = performance.timeOrigin + time;
      const began = performance.now();
      try {
        callback(time);
      } finally {
        window.__frame = -1;
        window.__busy.push([performance.timeOrigin + began, performance.now() - began]);
      }
    });
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (type !== "message" || this !== window || typeof listener !== "function") return listen.call(this, type, listener, options);
    return listen.call(
      this,
      type,
      function (event) {
        const began = performance.now();
        const data = event.data;
        const what = data?.cavitas ? data.kind : null;
        if (what && (window.__messages ??= []).length < 200000) window.__messages.push([performance.timeOrigin + began, what]);
        try {
          return listener.call(this, event);
        } finally {
          window.__busy.push([performance.timeOrigin + began, performance.now() - began]);
        }
      },
      options,
    );
  };
});

/** The rotation matrix of a quaternion, in the order `__drawn` logs it. */
function rotationOf([x, y, z, w]) {
  const [x2, y2, z2] = [x + x, y + y, z + z];
  const [xx, xy, xz, yy, yz, zz, wx, wy, wz] = [x * x2, x * y2, x * z2, y * y2, y * z2, z * z2, w * x2, w * y2, w * z2];
  return [1 - (yy + zz), xy + wz, xz - wy, xy - wz, 1 - (xx + zz), yz + wx, xz + wy, yz - wx, 1 - (xx + yy)];
}
const apart = (a, b) => Math.max(...a.map((value, index) => Math.abs(value - b[index])));
const median = (values) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : NaN);

async function open(name) {
  const page = await context.newPage();
  if (name.startsWith("served")) {
    served = built[name];
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
  } else {
    writeFileSync(host, `<!doctype html><html><body style="margin:0">${built[name]}</body></html>`, "utf-8");
    await page.goto(pathToFileURL(host).href);
  }
  const wanted = name === "real" ? Number(process.env.REAL_PANES ?? 2) : name.includes("lone") ? 1 : Number(name.split("-").at(-1)) || 2;
  // A lone viewer's frame, or a split's panes and the frame that holds them.
  let viewers = [];
  let split = null;
  for (let attempt = 0; attempt < 300 && viewers.length < wanted; attempt += 1) {
    await page.waitForTimeout(150);
    viewers = [];
    split = null;
    for (const frame of page.frames()) {
      const kind = await frame
        .evaluate(() => (Array.isArray(window.cavitas?.panes) ? "split" : typeof window.cavitas?.renderer?.()?.getView === "function" ? "lone" : null))
        .catch(() => null);
      if (kind === "lone") viewers.push(frame);
      if (kind !== "split") continue;
      split = frame;
      for (const pane of await loadedPanes(frame)) if (await pane.evaluate(() => typeof window.cavitas.renderer()?.getView === "function")) viewers.push(pane);
    }
  }
  await page.waitForTimeout(2000);
  return { page, viewers, split };
}

async function drag(name) {
  const { page, viewers, split } = await open(name);
  const dragged = viewers[0];
  for (const frame of page.frames()) await frame.evaluate(() => ((window.__drawn = []), (window.__busy = []), (window.__inputs = []), (window.__handled = []))).catch(() => {});
  await page.evaluate(() => {
    window.__ticks = [];
    const tick = (time) => {
      window.__ticks.push(performance.timeOrigin + time);
      window.__tick = requestAnimationFrame(tick);
    };
    window.__tick = requestAnimationFrame(tick);
  });
  const traffic = { bytes: 0 };
  const splitFrame = split;
  if (splitFrame && splitFrame !== page.mainFrame()) {
    await splitFrame.evaluate(() => {
      window.__bytes = 0;
      const size = (value) => {
        if (value === null || value === undefined) return 0;
        if (ArrayBuffer.isView(value)) return value.byteLength;
        if (value instanceof ImageData) return value.data.byteLength;
        if (typeof value === "string") return value.length;
        if (typeof value !== "object") return 8;
        let total = 0;
        for (const item of Object.values(value)) total += size(item);
        return total;
      };
      addEventListener("message", (event) => (window.__bytes += size(event.data)));
    });
  }
  // A panel left open by an earlier case (the setting is remembered) would take the drag.
  for (const viewer of viewers) await viewer.evaluate(() => window.cavitas.setPanel?.(false)).catch(() => {});
  await page.waitForTimeout(300);
  const box = await (await dragged.frameElement()).boundingBox();
  const [x, y] = [box.x + box.width * 0.5, box.y + box.height * 0.45];
  await page.mouse.move(x, y);
  await page.mouse.down();
  const STEPS = 60;
  // Moves on a clock of their own, as a hand's are, never waiting on the
  // browser: a move sent a fixed time after the last was acknowledged lands
  // wherever the page's frames happen to end, so a page that finishes its
  // frames sooner measured slower. 23 ms apart sweeps every phase of a frame.
  const client = await page.context().newCDPSession(page);
  const sent = [];
  const start = Date.now();
  for (let step = 0; step < STEPS; step += 1) {
    while (Date.now() < start + step * 23) await new Promise((done) => setTimeout(done, 1));
    sent.push(client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 120 * Math.sin(step / 7), y: y + 40 * Math.cos(step / 10), button: "left", buttons: 1 }));
  }
  await Promise.all(sent);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const ticks = await page.evaluate(() => (cancelAnimationFrame(window.__tick), window.__ticks));
  const inputs = [];
  const handled = new Map();
  // Every document's draws, keyed by document and by the pane's rectangle in it.
  const draws = [];
  const busy = [];
  let documentIndex = 0;
  for (const frame of page.frames()) {
    const log = await frame.evaluate(() => ({ drawn: window.__drawn ?? [], busy: window.__busy ?? [] })).catch(() => null);
    if (!log) continue;
    for (const [at, rect, rotation, frame] of log.drawn) draws.push({ at, pane: `${documentIndex}:${rect}`, rotation, frame });
    const heard = await frame.evaluate(() => [window.__inputs ?? [], window.__handled ?? []]).catch(() => [[], []]);
    inputs.push(...heard[0]);
    heard[0].forEach((made, at) => handled.set(made, heard[1][at] ?? made));
    busy.push(...log.busy);
    documentIndex += 1;
  }
  if (splitFrame && splitFrame !== page.mainFrame()) traffic.bytes = await splitFrame.evaluate(() => window.__bytes);
  const panes = [...new Set(draws.map((draw) => draw.pane))];
  const frameOf = (time) => ticks.filter((tick) => tick <= time).length;
  const spreads = [];
  const toDragged = [];
  const toSlowest = [];
  // Each pointer move, answered in each pane by the first draw after it at a
  // rotation other than the one that pane stood at before it.
  const moves = [...new Set(inputs)].sort((a, b) => a - b);
  for (const at of moves.slice(5)) {
    const heard = handled.get(at) ?? at;
    const firsts = panes.map((pane) => {
      const before = draws.filter((draw) => draw.pane === pane && draw.at < heard).at(-1);
      return draws.find((draw) => draw.pane === pane && draw.at >= heard && (!before || apart(draw.rotation, before.rotation) > 1e-6));
    });
    if (firsts.some((first) => !first)) continue;
    // The frame each pane took the move in: the animation frame its draw ran
    // in, not the frame whose start its draw's clock time falls after, since a
    // long frame runs on past the next one's start.
    const frames = firsts.map((first) => (first.frame >= 0 ? ticks.filter((tick) => tick <= first.frame + 0.5).length : frameOf(first.at)));
    spreads.push(Math.max(...frames) - Math.min(...frames));
    const times = firsts.map((first) => first.at - at);
    toSlowest.push(Math.max(...times));
    toDragged.push(Math.min(...times));
  }
  const span = ticks.length ? ticks.at(-1) - ticks[0] : 1;
  const framesDrawn = Math.max(1, ticks.length);
  const busyMs = busy.filter(([at]) => at >= ticks[0] && at <= ticks.at(-1)).reduce((sum, [, ms]) => sum + ms, 0);
  await page.close();
  return {
    name,
    panes: panes.length,
    steps: spreads.length,
    together: spreads.filter((spread) => spread === 0).length,
    worstApart: spreads.length ? Math.max(...spreads) : NaN,
    toDragged: median(toDragged),
    toSlowest: median(toSlowest),
    busyPerFrame: busyMs / framesDrawn,
    bytesPerPaneFrame: panes.length ? traffic.bytes / panes.length / framesDrawn : 0,
    fps: (1000 * framesDrawn) / span,
  };
}

/** Pixels the first frame of each turn step leaves different from the settled picture, on a scene past its budget. */
async function catchUp() {
  const { page, viewers, split } = await open("notebook-heavy");
  const own = split === null || split === page.mainFrame();
  const canvasShared = !own && (await split.evaluate(() => Boolean(document.querySelector("canvas.shell-canvas")?.getContext("webgl2"))).catch(() => false));
  for (const viewer of viewers) {
    await viewer.evaluate(() => {
      window.cavitas.setChrome(false);
      window.cavitas.renderer().pinBudget(537.3);
    });
  }
  const box = await (await viewers[0].frameElement()).boundingBox();
  const [x, y] = [box.x + box.width * 0.5, box.y + box.height * 0.45];
  const clip = { x: box.x + 40, y: box.y + 40, width: box.width - 80, height: box.height - 120 };
  const stale = [];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(x + 14 * step, y + 5 * step);
    const first = await page.screenshot({ clip });
    await page.waitForTimeout(700);
    const settled = await page.screenshot({ clip });
    stale.push(await page.evaluate(
      async ([a, b]) => {
        const read = async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const board = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
          const painter = board.getContext("2d");
          painter.drawImage(image, 0, 0);
          return painter.getImageData(0, 0, image.width, image.height).data;
        };
        const [p, q] = [await read(a), await read(b)];
        let differ = 0;
        for (let at = 0; at < p.length; at += 4) if (p[at] !== q[at] || p[at + 1] !== q[at + 1] || p[at + 2] !== q[at + 2]) differ += 1;
        return differ;
      },
      [first.toString("base64"), settled.toString("base64")],
    ));
  }
  await page.mouse.up();
  await page.close();
  return { canvasShared, stale };
}

/** Scrub the page's rail: every pane must land on the new frame in the same frame of the page. */
async function scrub(name, handle = null) {
  const { page, viewers } = await open(name);
  let shell = null;
  let rail = null;
  for (const frame of page.frames()) {
    for (const found of await frame.$$(".frame-rail").catch(() => [])) {
      if (await found.isVisible().catch(() => false)) [shell, rail] = [frame, found];
    }
  }
  if (!rail) return { name, steps: 0, together: 0, worstApart: NaN, toFirst: NaN, toSlowest: NaN, panes: 0, trace: {} };
  const grip = handle ? await handle(page, viewers, shell) : null;
  for (const frame of page.frames()) await frame.evaluate(() => ((window.__uploads = []), (window.__messages = []), (window.__inputs = []), (window.__handled = []))).catch(() => {});
  await shell.evaluate(() => {
    window.__scrubs = [];
    window.__scrubsHandled = [];
    addEventListener(
      "pointermove",
      (event) => {
        window.__scrubs.push(performance.timeOrigin + event.timeStamp);
        window.__scrubsHandled.push(performance.timeOrigin + performance.now());
      },
      true,
    );
  });
  await page.evaluate(() => {
    window.__ticks = [];
    const tick = (time) => {
      window.__ticks.push(performance.timeOrigin + time);
      window.__tick = requestAnimationFrame(tick);
    };
    window.__tick = requestAnimationFrame(tick);
  });
  const box = await rail.boundingBox();
  const x = box.x + box.width / 2;
  const along = grip ?? ((step) => [x, box.y + 4 + ((box.height - 8) * step) / 40]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const taskSeconds = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration").value;
  await page.mouse.move(...along(0));
  const busyFrom = await taskSeconds();
  const scrubFrom = Date.now();
  await page.mouse.down();
  for (let step = 1; step <= 40; step += 1) {
    await page.mouse.move(...along(step));
    await page.waitForTimeout(33);
  }
  await page.mouse.up();
  const busyShare = (await taskSeconds() - busyFrom) * 1000 / (Date.now() - scrubFrom);
  await page.waitForTimeout(500);
  const ticks = await page.evaluate(() => (cancelAnimationFrame(window.__tick), window.__ticks));
  const during = ticks.filter((tick) => tick >= scrubFrom && tick <= scrubFrom + 40 * 60);
  const gaps = during.slice(1).map((tick, at) => tick - during[at]).sort((a, b) => a - b);
  const longFrames = gaps.filter((gap) => gap > 25).length;
  const frameP95 = gaps[Math.floor(gaps.length * 0.95)] ?? NaN;
  // Every move the hand makes, as the document it lands in hears it.
  const scrubs = [];
  const heardAt = new Map();
  for (const frame of page.frames()) {
    const [made, heard] = await frame
      .evaluate(() => (window.__scrubs ? [window.__scrubs, window.__scrubsHandled] : [window.__inputs ?? [], window.__handled ?? []]))
      .catch(() => [[], []]);
    scrubs.push(...made);
    made.forEach((time, at) => heardAt.set(time, heard[at] ?? time));
  }
  scrubs.sort((a, b) => a - b);
  const uploads = [];
  const messages = [];
  let documentIndex = 0;
  for (const frame of page.frames()) {
    const log = await frame.evaluate(() => ({ uploads: window.__uploads ?? [], messages: window.__messages ?? [] })).catch(() => null);
    if (!log) continue;
    for (const [at, rect, frame] of log.uploads) uploads.push({ at, pane: `${documentIndex}:${rect}`, frame });
    for (const [at, what] of log.messages) messages.push({ at, what, document: documentIndex });
    documentIndex += 1;
  }
  // From each hand move, when the last pane heard the motion, when the page
  // had the last pane's frame, and when it had the last pane's word that it
  // had drawn it: where the time between the hand and the picture goes.
  const lastOf = (what, at, next) => {
    const found = messages.filter((message) => message.what === what && message.at >= at && message.at < next);
    return found.length ? Math.max(...found.map((message) => message.at)) - at : NaN;
  };
  const trace = { motion: [], frame: [], moved: [] };
  const panes = [...new Set(uploads.map((upload) => upload.pane))];
  const frameOf = (time) => ticks.filter((tick) => tick <= time).length;
  const spreads = [];
  const toFirst = [];
  const toSlowest = [];
  scrubs.forEach((at, index) => {
    const next = scrubs[index + 1] ?? Infinity;
    for (const what of Object.keys(trace)) trace[what].push(lastOf(what, at, Math.min(next, at + 200)));
    const heard = heardAt.get(at) ?? at;
    const firsts = panes.map((pane) => uploads.find((upload) => upload.pane === pane && upload.at >= heard && upload.at < next + 100));
    if (firsts.some((first) => !first)) return;
    const frames = firsts.map((first) => (first.frame >= 0 ? ticks.filter((tick) => tick <= first.frame + 0.5).length : frameOf(first.at)));
    spreads.push(Math.max(...frames) - Math.min(...frames));
    const times = firsts.map((first) => first.at - at);
    toFirst.push(Math.min(...times));
    toSlowest.push(Math.max(...times));
  });
  await page.close();
  return {
    name,
    panes: panes.length,
    steps: spreads.length,
    together: spreads.filter((spread) => spread === 0).length,
    worstApart: spreads.length ? Math.max(...spreads) : NaN,
    toFirst: median(toFirst),
    toSlowest: median(toSlowest),
    busyShare,
    longFrames,
    frameP95,
    trace: Object.fromEntries(Object.entries(trace).map(([what, times]) => [what, median(times.filter((time) => !Number.isNaN(time)))])),
  };
}

/** Grip the first pane's Properties plot and drag along its curve, as a hand would. */
async function onPlot(page, viewers, shell) {
  const pane = viewers[0];
  await pane.evaluate(() => window.cavitas.setPanel(true));
  await page.waitForTimeout(300);
  const home = pane.locator(".panel-home");
  if (await home.isVisible()) await home.click();
  await pane.locator('nav[aria-label="Panel sections"] button:has-text("Properties")').click();
  await page.waitForTimeout(500);
  // Where the document holding the plot stands on the page.
  const origin = shell === page.mainFrame() ? { x: 0, y: 0 } : await (await shell.frameElement()).boundingBox();
  const knots = await pane.evaluate(() => {
    const svg = document.querySelector(".property-plot");
    const box = svg.getBoundingClientRect();
    return [...svg.querySelectorAll('circle[r="2"]')].map((knot) => [box.left + Number(knot.getAttribute("cx")), box.top + Number(knot.getAttribute("cy"))]);
  });
  const [first, last] = [knots[0], knots.at(-1)];
  return (step) => [origin.x + first[0] + ((last[0] - first[0]) * step) / 40, origin.y + first[1] + ((last[1] - first[1]) * step) / 40];
}

/** The rail, scrubbed with every pane's Properties tab open, as a band is read in a notebook. */
async function withProperties(page, viewers) {
  for (const pane of viewers) {
    await pane.evaluate(() => window.cavitas.setPanel(true));
    await page.waitForTimeout(300);
    const home = pane.locator(".panel-home");
    if (await home.isVisible()) await home.click();
    await pane.locator('nav[aria-label="Panel sections"] button:has-text("Properties")').click();
  }
  await page.waitForTimeout(500);
  return null;
}

/** The rail, scrubbed with every pane's panel open on its home screen: what the open panel costs by itself. */
async function withPanel(page, viewers) {
  for (const pane of viewers) await pane.evaluate(() => window.cavitas.setPanel(true));
  await page.waitForTimeout(800);
  return null;
}

// ONLY=rail (or drag, heavy) runs one part.
const only = process.env.ONLY ?? "drag,heavy,rail,plot";
const rows = [];
if (only.includes("drag")) for (const name of ["lone", "lone-big", "notebook-2", "notebook-6", "notebook-20", "served-2", "served-6", "served-20"]) rows.push(await drag(name));
const heavy = only.includes("heavy") ? await catchUp() : { stale: [] };
const scrubbed = [];
if (only.includes("rail")) for (const name of ["rail-lone", "rail-notebook-2", "rail-notebook-6", "rail-notebook-20"]) scrubbed.push(await scrub(name));
if (only.includes("plot")) scrubbed.push(await scrub("plot-notebook-2", onPlot));
if (built.real) {
  rows.push(await drag("real"));
  scrubbed.push({ ...(await scrub("real")), name: "real rail" });
  scrubbed.push({ ...(await scrub("real", withPanel)), name: "real rail+panel" });
  scrubbed.push({ ...(await scrub("real", withProperties)), name: "real rail+props" });
  scrubbed.push({ ...(await scrub("real", onPlot)), name: "real plot" });
}
await browser.close();
server.close();

console.log(`\nlink cost — ${label}`);
console.log("case          panes  steps  same-frame  worst-apart  ptr→dragged  ptr→slowest  busy/frame  bytes/pane/frame   fps");
for (const row of rows) {
  console.log(
    [
      row.name.padEnd(13),
      String(row.panes).padStart(5),
      String(row.steps).padStart(6),
      `${row.together}/${row.steps}`.padStart(11),
      String(row.worstApart).padStart(12),
      `${row.toDragged.toFixed(1)} ms`.padStart(12),
      `${row.toSlowest.toFixed(1)} ms`.padStart(12),
      `${row.busyPerFrame.toFixed(2)} ms`.padStart(11),
      String(Math.round(row.bytesPerPaneFrame)).padStart(17),
      row.fps.toFixed(0).padStart(5),
    ].join(" "),
  );
}
console.log("rail              panes  steps  same-frame  worst-apart  rail→first  rail→slowest  →last motion  →last frame  →last moved  main busy");
const ms = (value) => (Number.isNaN(value) ? "—" : `${value.toFixed(1)} ms`);
for (const row of scrubbed) {
  console.log(
    [
      row.name.padEnd(17),
      String(row.panes).padStart(5),
      String(row.steps).padStart(6),
      `${row.together}/${row.steps}`.padStart(11),
      String(row.worstApart).padStart(12),
      ms(row.toFirst).padStart(11),
      ms(row.toSlowest).padStart(13),
      ms(row.trace.motion).padStart(13),
      ms(row.trace.frame).padStart(12),
      ms(row.trace.moved).padStart(12),
      `${Math.round(100 * row.busyShare)}%`.padStart(10),
      `p95 ${row.frameP95?.toFixed(1)} ms, ${row.longFrames} >25ms`,
    ].join(" "),
  );
}
console.log(`heavy scene, first frame of a turn step vs settled (pixels differing, 8 steps): ${heavy.stale.join(" ")}`);
const broken = [...rows, ...scrubbed].filter((row) => !row.name.startsWith("lone") && row.worstApart !== 0);
console.log(broken.length ? `RULE BROKEN: ${broken.map((row) => row.name).join(", ")} move panes in different frames` : "rule holds: every linked pane moves in the same frame");
process.exit(broken.length ? 1 : 0);
