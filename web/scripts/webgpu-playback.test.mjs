/**
 * A fetched sequence composed in a worker and drawn by WebGPU plays on from the loop's last frame: played from
 * memory with the playhead put on the last frame, it goes round the seam and on at about the rate the presents
 * allow, binding each frame about once.
 *
 * Usage: node scripts/webgpu-playback.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/webgpu-playback.test.mjs <url> <expected.json>
 *
 * `url` is a served page of a streamed run of tens of thousands of sites playing at 30 frames a second, and
 * `expected.json` says `{ "count": frames }`. The page is told to draw with WebGPU (`__CAVITAS_RENDERER__`, with
 * `__CAVITAS_COVERAGE__` off, since WebGPU hands a frame needing the coverage pass to WebGL) and to compose in a
 * worker (`__CAVITAS_COMPOSER__`), on SwiftShader's WebGPU adapter. The driver in `tests/test_viewer_streams.py`
 * writes both and keeps the kernel's server up while this runs.
 *
 * The playhead once stood on the last frame for good:
 * the next gap's frames 0, 1 and 2 took the texture of frame 63, the one on screen, and frame 63 took one of theirs
 * back at the next present.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "test_a_run_composed_in_a_worker_and_drawn_by_webgpu");

const [url, expectedPath] = process.argv.slice(2);
const { count } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch(gpuLaunch());
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
await page.addInitScript(() => Object.assign(window, {
  __CAVITAS_PROBE__: true, __CAVITAS_COMPOSER__: "worker", __CAVITAS_RENDERER__: "webgpu", __CAVITAS_COVERAGE__: false,
}));
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url);
await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
await page.waitForFunction(() => window.cavitas.frameStream().exact(0) && window.cavitas.probe().bound.length > 0, null, { timeout: 60_000 });

// WebGPU compiles for seconds in software, and nothing is drawn until it is up.
await page.waitForFunction(() => window.cavitas.renderedBy().backend === "webgpu", null, { timeout: 60_000 }).catch(() => undefined);

const play = () => page.keyboard.press("Space");
await page.locator("canvas").first().click({ position: { x: 160, y: 100 } });
await play();
await page.waitForFunction((count) => {
  const stream = window.cavitas.frameStream();
  return stream.buffered.length === 1 && stream.buffered[0][0] === 0 && stream.buffered[0][1] === count - 1;
}, count, { timeout: 120_000, polling: 250 });
await play();
const drawnBy = await page.evaluate(() => window.cavitas.renderedBy());
check("WebGPU draws the run", drawnBy.backend === "webgpu", JSON.stringify(drawnBy));

// The last four frames drawn at rest, one after another, so the textures hold them and the last is on screen.
await page.evaluate(async (count) => {
  for (let frame = count - 4; frame < count; frame += 1) {
    window.cavitas.setFrame(frame);
    for (let present = 0; present < 4; present += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}, count);
await play();
const played = await page.evaluate(async () => {
  const probe = window.cavitas.probe();
  const marks = { bound: probe.bound.length, ticks: probe.ticks.length, waits: probe.waits.length };
  const began = performance.now();
  let presents = 0;
  while (performance.now() - began < 8000) (await new Promise((resolve) => requestAnimationFrame(resolve))), (presents += 1);
  const ended = performance.now();
  const moved = probe.ticks.slice(marks.ticks).filter(([, steps]) => steps > 0).map(([time]) => time);
  const stands = [...moved, ended].map((time, at) => time - (at ? moved[at - 1] : began));
  return {
    presents,
    seconds: (ended - began) / 1000,
    advanced: moved.length,
    first: moved.length ? moved[0] - began : null,
    longest: Math.max(...stands),
    bound: probe.bound.length - marks.bound,
    waits: probe.waits.length - marks.waits,
  };
});
await play();
const interval = (1000 * played.seconds) / played.presents;
const possible = Math.min(30, played.presents / played.seconds);
check("played from the last frame, the playhead goes round the seam within a few presents", played.first !== null && played.first < 8 * interval + 500,
  played.first === null ? `0 frames advanced over ${played.presents} presents` : `first step after ${Math.round(played.first)} ms (a present is ${Math.round(interval)} ms)`);
check("and plays on near the rate the presents allow, never standing long", played.advanced >= 0.6 * possible * played.seconds && played.longest < 8 * interval + 500,
  `${played.advanced} frames in ${played.seconds.toFixed(1)} s of ${(possible * played.seconds).toFixed(0)} possible; the longest stand ${Math.round(played.longest)} ms`);
check("each frame advanced is bound about once", played.bound <= played.advanced * 1.25 + 4, `${played.bound} bound for ${played.advanced} advanced`);
check("nothing waits", played.waits === 0, `${played.waits} waits`);
const after = await page.evaluate(() => window.cavitas.renderedBy());
check("WebGPU still draws", after.backend === "webgpu", JSON.stringify(after));
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(failures.length ? 1 : 0);
