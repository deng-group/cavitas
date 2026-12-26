/**
 * A streamed run's fetched frames kept in the browser (`spec/rendering/trajectories.md`,
 * `spec/panel/cache-tab.md`): a stretch played once replays after a reload with no request to the kernel, as
 * smoothly as from memory; the Cache app lists the run and clears it; and the same holds with the store in
 * IndexedDB and in a notebook's sandboxed frame, whose window keeps the store.
 *
 * Usage: node scripts/frame-cache.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/frame-cache.test.mjs <url> <expected.json> <notebook.html> <port>
 *
 * `url` is a served page of a streamed run played at 30 frames a second; `expected.json` says
 * `{ "span": frames a chunk spans, "count": frames, "folder": the run's store folder }`; `notebook.html` is the
 * output a notebook cell is handed for the same view, served here on `port`. The driver in
 * `tests/test_viewer_frame_cache.py` writes them and keeps the kernel's servers up while this runs. One JSON
 * line of measurements goes to stdout before the checks; with `--timing`, the replay's present intervals and long
 * tasks are also checked against a replay from memory.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_frame_cache.py", "test_a_played_stretch_replays");

const [url, expectedPath, notebookPath, port, ...flags] = process.argv.slice(2);
/** Milliseconds are checked only with `--timing`, by the `performance` test that runs alone: beside other browsers they measure the machine. */
const timing = flags.includes("--timing");
const { span, count, folder } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const notebook = createServer((request, response) => {
  if (request.url !== "/") return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(readFileSync(notebookPath));
});
await new Promise((resolve) => notebook.listen(Number(port), "127.0.0.1", resolve));

const START = span * 2;
const END = Math.min(count - 2, START + 179);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });

/** A page in a context of its own, its requests to the kernel counted; `scope` is the frame the viewer is in. */
async function opened(target, init = {}) {
  const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
  await context.addInitScript((init) => {
    window.__CAVITAS_PROBE__ = true;
    if (init.store) window.__CAVITAS_FRAME_STORE__ = init.store;
    if (init.budget) window.__CAVITAS_STREAM_BUDGET__ = init.budget;
  }, init);
  const page = await context.newPage();
  const asked = [];
  const errors = [];
  page.on("request", (request) => {
    const found = /\/frames\/[0-9a-f]+\/(chunk|frame|shifts|gaps)\/(\d+)\/(\d+)/.exec(request.url());
    if (found) asked.push({ kind: found[1], first: Number(found[2]), second: Number(found[3]) });
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(target);
  const viewer = { context, page, asked, errors, scope: page };
  await ready(viewer);
  return viewer;
}

async function ready(viewer) {
  const { page } = viewer;
  await page.waitForFunction(() => document.querySelector("iframe") || window.cavitas?.frames > 0, null, { timeout: 60_000 });
  viewer.scope = page.frames().find((frame) => frame !== page.mainFrame()) ?? page;
  await viewer.scope.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
  await viewer.scope.waitForFunction(() => window.cavitas.frameStream().exact(0), null, { timeout: 60_000 });
}

/** The requests that carried frames of the stretch `[first, last]`. */
const within = (asked, first, last) =>
  asked.filter(({ kind, first: at }) => (kind === "chunk" ? at * span <= last && (at + 1) * span - 1 >= first : kind === "frame" ? at >= first && at <= last : false));

const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(share * values.length))];

/**
 * Play from `first` past `last` at the page's 30 frames a second, and measure every display frame while it does:
 * the interval between presents, the frames drawn while playback waited, and whether every frame bound was exact.
 */
async function play(viewer, first, last) {
  const { scope, page } = viewer;
  const before = viewer.asked.length;
  await scope.evaluate(() => window.cavitas.setPanel(false));
  await scope.evaluate((frame) => window.cavitas.setFrame(frame), first);
  await scope.waitForFunction((frame) => [frame - 1, frame, frame + 1].every((at) => at < 0 || window.cavitas.frameStream().exact(at)), first, { timeout: 60_000 });
  const mark = await scope.evaluate(() => ({ bound: window.cavitas.probe().bound.length, waits: window.cavitas.probe().waits.length }));
  await scope.locator("canvas").first().click({ position: { x: 320, y: 200 } });
  await page.keyboard.press("Space");
  const shown = await scope.evaluate(async (last) => {
    const head = () => Number(document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute("aria-valuenow") ?? 0) - 1;
    const times = [];
    const lines = new Set();
    const tasks = [];
    const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((entry) => entry.duration)));
    observer.observe({ type: "longtask" });
    const began = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => {
        times.push(now);
        const line = document.querySelector(".effects-line-preview")?.textContent;
        if (line) lines.add(line);
        if (head() > last || now - began > 90_000) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    observer.disconnect();
    return { times, lines: [...lines], reached: head(), tasks };
  }, last);
  await page.keyboard.press("Space");
  const { bound, waits } = await scope.evaluate((mark) => {
    const probe = window.cavitas.probe();
    return { bound: probe.bound.slice(mark.bound), waits: probe.waits.slice(mark.waits) };
  }, mark);
  const intervals = shown.times.slice(1).map((time, at) => time - shown.times[at]);
  const median = percentile(intervals, 0.5);
  const waited = [];
  for (let at = 0; at < waits.length; at += 1) if (waits[at][1]) waited.push([waits[at][0], waits[at + 1]?.[0] ?? Infinity]);
  return {
    frames: shown.reached - first,
    seconds: (shown.times.at(-1) - shown.times[0]) / 1000,
    p99: Math.round(percentile(intervals, 0.99) * 10) / 10,
    longest: Math.round(Math.max(...intervals) * 10) / 10,
    median: Math.round(median * 10) / 10,
    longTasks: shown.tasks.length,
    longestTask: Math.round(Math.max(0, ...shown.tasks)),
    waitedFrames: shown.times.filter((time) => waited.some(([from, to]) => time >= from && time <= to)).length,
    heldPastDataFrame: intervals.filter((interval) => interval > 1000 / 30 + 1).length,
    previews: bound.filter(([, , exact]) => !exact).length,
    bound: bound.length,
    lines: shown.lines,
    requests: viewer.asked.length - before,
    requestsInStretch: within(viewer.asked.slice(before), first, last).length,
  };
}

/** The Cache app's rows, read afresh: home, then the Cache tile. */
async function cacheApp(scope) {
  await scope.evaluate(() => window.cavitas.setPanel(true));
  const back = scope.locator('button[aria-label="Back to settings"]');
  if (await back.isVisible()) await back.click();
  const home = scope.locator(".panel-home");
  if (await home.isVisible()) await home.click();
  await scope.locator(".home-tile", { hasText: "Settings" }).click();
  await scope.locator('nav[aria-label="Settings pages"] button', { hasText: "Cache" }).click();
  await scope.waitForSelector('[data-cache="head"]');
  await scope.waitForTimeout(300);
  return scope.evaluate(() => ({
    total: document.querySelector('[data-cache="total"]')?.textContent ?? "",
    estimate: document.querySelector('[data-cache="estimate"]')?.textContent ?? "",
    text: document.querySelector('[data-cache="head"]')?.textContent ?? "",
    problems: [...document.querySelectorAll('[data-cache="problem"]')].map((node) => node.textContent),
    rows: [...document.querySelectorAll("tr[data-run]")].map((row) => ({
      folder: row.dataset.run,
      size: row.querySelector('[data-cache="size"]').textContent,
      frames: Number(row.querySelector('[data-cache="frames"]').firstChild.textContent.replaceAll(",", "")),
      text: row.textContent,
    })),
  }));
}

/** Wait until the store holds every frame of `[first, last]` whole, as the Cache app counts them. */
async function keptThrough(viewer, first, last) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const app = await cacheApp(viewer.scope);
    const row = app.rows.find((entry) => entry.folder === folder);
    if (row && row.frames >= last - first + 1) return app;
    await viewer.scope.waitForTimeout(500);
  }
  return cacheApp(viewer.scope);
}

const measured = {};

// The served page, its store in its own private file system.
{
  const viewer = await opened(url);
  measured.first = await play(viewer, START, END);
  measured.memory = await play(viewer, START, END);
  measured.memoryAgain = await play(viewer, START, END);
  const app = await keptThrough(viewer, START, END);
  const row = app.rows.find((entry) => entry.folder === folder);
  check(
    "the Cache app lists the run played, its size, the frames kept and its use",
    Boolean(row) && row.frames >= END - START + 1 && /MB|kB|GB/.test(row.size) && /on screen/.test(row.text) && /now/.test(row.text),
    row ? `${row.size}, ${row.frames} frames, "${row.text}"` : JSON.stringify(app.rows),
  );
  check("and the total against what the browser allows, in the page's private file system", /allows/.test(app.estimate) && /private file system/.test(app.text), `${app.total} · ${app.estimate} · ${app.text}`);
  measured.store = { size: row?.size, frames: row?.frames };

  await viewer.page.reload();
  await ready(viewer);
  measured.reloaded = await play(viewer, START, END);
  check(
    `after a reload, frames ${START} to ${END} replay with no request to the kernel for them`,
    measured.reloaded.requestsInStretch === 0 && measured.reloaded.frames >= END - START,
    `${measured.reloaded.requestsInStretch} for the stretch, ${measured.reloaded.requests} in all`,
  );
  check(
    "every frame drawn was exact, playback never waited, and the page showed nothing about the cache",
    measured.reloaded.previews === 0 && measured.reloaded.waitedFrames === 0 && measured.reloaded.lines.length === 0,
    `${measured.reloaded.bound} bound, ${measured.reloaded.previews} previews, ${measured.reloaded.waitedFrames} frames waiting, lines ${JSON.stringify(measured.reloaded.lines)}`,
  );
  const memoryP99 = Math.max(measured.memory.p99, measured.memoryAgain.p99);
  const memoryTask = Math.max(measured.memory.longestTask, measured.memoryAgain.longestTask);
  if (timing) check(
    "and it presents as steadily as a replay from memory",
    measured.reloaded.p99 <= Math.max(1.5 * memoryP99, memoryP99 + 17) && measured.reloaded.longestTask <= Math.max(1.5 * memoryTask, memoryTask + 17),
    `p99 ${measured.reloaded.p99} ms against ${memoryP99} from memory; longest task ${measured.reloaded.longestTask} ms against ${memoryTask}`,
  );
  await viewer.page.reload();
  await ready(viewer);
  measured.reloadedAgain = await play(viewer, START, END);
  check("reloaded again, it replays with no request again", measured.reloadedAgain.requestsInStretch === 0 && measured.reloadedAgain.waitedFrames === 0, `${measured.reloadedAgain.requestsInStretch} requests`);

  const cleared = await cacheApp(viewer.scope);
  await viewer.scope.locator(`tr[data-run="${folder}"] button`).click();
  const after = await cacheApp(viewer.scope);
  check("its clear button removes the run", cleared.rows.some((entry) => entry.folder === folder) && !after.rows.some((entry) => entry.folder === folder), JSON.stringify(after.rows.map((entry) => entry.folder)));
  await viewer.page.reload();
  await ready(viewer);
  const again = await play(viewer, START, START + 40);
  check("and the next replay fetches its frames again", again.requestsInStretch > 0, `${again.requestsInStretch} requests`);
  check("no page errors", viewer.errors.length === 0, viewer.errors.join(" | "));
  await viewer.context.close();
}

// With a bound the stretch does not fit in, what memory gives up on the way is in the store: played on past it,
// then sought back, the stretch's start comes from the store, not the kernel, and memory stays bounded.
{
  const budget = 12 * 1024 * 1024;
  const viewer = await opened(url, { budget });
  await play(viewer, START, END);
  await keptThrough(viewer, START, END);
  const held = await viewer.scope.evaluate((start) => {
    const stream = window.cavitas.frameStream();
    return { exact: stream.exact(start), held: stream.held, budget: stream.budget };
  }, START);
  measured.evicted = await play(viewer, START, START + 60);
  check(
    "a stretch memory gave up under a small bound replays from the store with no request for it",
    !held.exact && measured.evicted.requestsInStretch === 0 && measured.evicted.previews === 0 && measured.evicted.waitedFrames === 0,
    `frame ${START} exact in memory before: ${held.exact}; held ${(held.held / 1e6).toFixed(1)} of ${(held.budget / 1e6).toFixed(1)} MB; ${measured.evicted.requestsInStretch} requests, ${measured.evicted.previews} previews`,
  );
  await viewer.context.close();
}

// The same with the store in IndexedDB.
{
  const viewer = await opened(url, { store: "indexeddb" });
  await play(viewer, START, START + 60);
  const app = await keptThrough(viewer, START, START + 60);
  await viewer.page.reload();
  await ready(viewer);
  measured.indexeddb = await play(viewer, START, START + 60);
  measured.indexeddbMemory = await play(viewer, START, START + 60);
  check(
    "kept in IndexedDB, the stretch replays after a reload with no request for it",
    measured.indexeddb.requestsInStretch === 0 && measured.indexeddb.previews === 0 && /IndexedDB/.test(app.text),
    `${measured.indexeddb.requestsInStretch} requests, ${measured.indexeddb.previews} previews, "${app.text}"`,
  );
  check("no page errors in IndexedDB", viewer.errors.length === 0, viewer.errors.join(" | "));
  await viewer.context.close();
}

// A notebook's sandboxed frame, which has no storage of its own and keeps its frames through its window.
{
  const viewer = await opened(`http://127.0.0.1:${port}/`);
  check("the viewer runs in a sandboxed frame", viewer.scope !== viewer.page && (await viewer.scope.evaluate(() => window.origin)) === "null");
  await play(viewer, START, START + 60);
  const app = await keptThrough(viewer, START, START + 60);
  await viewer.page.reload();
  await ready(viewer);
  measured.notebook = await play(viewer, START, START + 60);
  measured.notebookMemory = await play(viewer, START, START + 60);
  check(
    "kept in the notebook's storage, the stretch replays after a reload with no request for it",
    measured.notebook.requestsInStretch === 0 && measured.notebook.previews === 0 && /notebook's storage/.test(app.text),
    `${measured.notebook.requestsInStretch} requests, ${measured.notebook.previews} previews, "${app.text}"`,
  );
  check("no page errors in the notebook", viewer.errors.length === 0, viewer.errors.join(" | "));
  await viewer.context.close();
}

// A sandboxed frame with nothing beside it to keep its frames says so, and plays from the kernel.
{
  const viewer = await opened(`http://127.0.0.1:${port}/`, { store: "none" });
  const app = await cacheApp(viewer.scope);
  check("refused, the Cache app says so by name", app.problems.some((line) => /cannot keep frames/.test(line)), JSON.stringify(app.problems));
  const played = await play(viewer, START, START + 30);
  check("and playback goes on from the kernel", played.frames >= 30 && played.requestsInStretch > 0, `${played.frames} frames, ${played.requestsInStretch} requests`);
  await viewer.context.close();
}

console.log(JSON.stringify(measured));
await browser.close();
notebook.close();
process.exit(failures.length ? 1 : 0);
