/**
 * A fetched sequence whose frames are composed in a worker (`state/stream-composer.ts`), played from memory: the
 * page's own thread walks no frame's sites, a present uploads at most one frame, the picture moves on at every
 * present but where a data frame is late, and a seek is drawn exact once its frame comes back.
 *
 * Usage: node scripts/stream-composer.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/stream-composer.test.mjs <url> <expected.json>
 *
 * `url` is a served page of a streamed run of tens of thousands of sites playing at 30 frames a second, and
 * `expected.json` says `{ "count": frames }`. The page is told to compose in a worker
 * (`window.__CAVITAS_COMPOSER__`), as a run of a million sites does by its size. The driver in
 * `tests/test_viewer_streams.py` writes both and keeps the kernel's server up while this runs. What is checked is
 * read from the page's own record (`lib/probe.ts`): `mainLoops` counts each walk over a frame's sites on the page's
 * thread, by what for.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "test_a_run_composed_in_a_worker_plays_from_memory");

const [url, expectedPath] = process.argv.slice(2);
const { count } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
await page.addInitScript(() => ((window.__CAVITAS_PROBE__ = true), (window.__CAVITAS_COMPOSER__ = "worker")));
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url);
await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
await page.waitForFunction(() => window.cavitas.frameStream().exact(0) && window.cavitas.probe().bound.length > 0, null, { timeout: 60_000 });
// One composes; the other fetches the run's pieces (`state/piece-fetch.worker.ts`, `spec/rendering/md60.md`).
check("the worker composes the frames: it runs beside the page, and the one that fetches", page.workers().length === 2, `${page.workers().length} workers`);

const loops = () => page.evaluate(() => ({ ...window.cavitas.probe().mainLoops }));
const opened = await loops();
check("no piece is read on the page's thread as the run arrives", !opened.decode, JSON.stringify(opened));

// Played until every frame is held and the loop has come round once, so what follows plays from memory.
await page.locator("canvas").first().click({ position: { x: 320, y: 200 } });
await page.keyboard.press("Space");
await page.waitForFunction((count) => {
  const stream = window.cavitas.frameStream();
  const seams = window.cavitas.probe().ticks.length;
  return stream.buffered.length === 1 && stream.buffered[0][0] === 0 && stream.buffered[0][1] === count - 1 && seams > count;
}, count, { timeout: 120_000, polling: 250 });

const played = await page.evaluate(async () => {
  const probe = window.cavitas.probe();
  const before = { ...probe.mainLoops };
  const marks = { bound: probe.bound.length, shown: probe.shown.length, waits: probe.waits.length, ticks: probe.ticks.length, stages: probe.stages.length };
  const presents = [];
  let spinner = 0;
  const began = performance.now();
  while (performance.now() - began < 5000) {
    presents.push(await new Promise((resolve) => requestAnimationFrame(resolve)));
    if (document.querySelector("[data-buffering]")) spinner += 1;
  }
  const bound = probe.bound.slice(marks.bound);
  let most = 0;
  for (let at = 0; at + 1 < presents.length; at += 1) {
    most = Math.max(most, bound.filter(([time]) => time >= presents[at] && time < presents[at + 1]).length);
  }
  const loops = Object.fromEntries(Object.entries(probe.mainLoops).map(([kind, times]) => [kind, times - (before[kind] ?? 0)]));
  const shown = probe.shown.slice(marks.shown);
  const ticks = probe.ticks.slice(marks.ticks);
  return {
    loops,
    presents: presents.length,
    most,
    bound: bound.length,
    previews: bound.filter(([, , exact]) => !exact).length,
    waits: probe.waits.length - marks.waits,
    spinner,
    curve: shown.filter(([, how]) => how === "curve").length,
    advanced: ticks.reduce((sum, [, steps]) => sum + steps, 0),
    seconds: (presents.at(-1) - presents[0]) / 1000,
    composed: probe.stages.length - marks.stages,
    fromFloats: probe.stages.slice(marks.stages).filter((stage) => !stage.fused).length,
  };
});
check("played from memory, the page's thread walks no frame's sites", Object.values(played.loops).every((times) => times === 0), JSON.stringify(played.loops));
check("a present uploads at most one frame", played.most <= 1 && played.bound > 0, `${played.bound} bound over ${played.presents} presents, at most ${played.most} in one`);
check("every frame bound is exact, and nothing waits or says so", played.previews === 0 && played.waits === 0 && played.spinner === 0,
  `${played.previews} previews, ${played.waits} waits, ${played.spinner} presents with the spinner`);
check("the curve is drawn as it plays on", played.curve > played.presents / 2 && played.advanced > 0,
  `${played.curve} of ${played.presents} presents on the curve, ${played.advanced} frames in ${played.seconds.toFixed(1)} s`);
check("every frame composed while it plays is packed as its chunks hold it, none composed as floats first", played.composed > 0 && played.fromFloats === 0,
  `${played.fromFloats} of ${played.composed} composed from floats`);
await page.keyboard.press("Space");

// A seek at rest: the frame comes back from the worker and is drawn, exact, a few presents later.
const sought = Math.floor(count / 2) + 3;
const seek = await page.evaluate(async (sought) => {
  const probe = window.cavitas.probe();
  const before = probe.bound.length;
  window.cavitas.setFrame(sought);
  for (let present = 1; present <= 30; present += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const drawn = probe.bound.slice(before).find(([, frame]) => frame === sought);
    if (drawn) return { present, exact: drawn[2] };
  }
  return null;
}, sought);
check(`frame ${sought}, sought at rest, is drawn exact once composed`, seek !== null && seek.exact, seek ? `${seek.present} presents after the seek` : "never drawn");
const coordinates = await page.evaluate((sought) => window.cavitas.frameStream().coordinates(sought).slice(0, 2), sought);
check("and a reader on the CPU gets that frame's sites", coordinates.every((point) => point.every(Number.isFinite)), JSON.stringify(coordinates));

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(failures.length ? 1 : 0);
