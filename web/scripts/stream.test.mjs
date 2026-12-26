/**
 * A sequence fetched as it plays: it lands at once, becomes exact, and stays bounded.
 *
 * Usage: node scripts/stream.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/stream.test.mjs <url> <expected.json> [--timing]
 *
 * `url` is a served page of a streamed trajectory (`cavitas.Trajectory(...,
 * stream=True)`), and `expected.json` the Python side's own placement of a few
 * frames, how many cuts the run has and how long its blocks are:
 * `{ "frames": {"300": [[x, y, z], ...]}, "count": N, "cuts": 1, "block": 64 }`.
 * The driver in `tests/test_viewer_streams.py` writes both and keeps the
 * kernel's server up while this runs.
 *
 * What is checked holds whatever else the machine is doing: which frames were
 * drawn, whether their data had arrived, and whether the playhead kept the
 * rate asked of it, read from the page's own record (`lib/probe.ts`). How many
 * milliseconds a seek, an arrival or a display frame took depends on the
 * machine as much as on the viewer, so those are checked only with
 * `--timing`, which the performance test runs with nothing beside it.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "test_a_hundred_thousand_frames_seek_play_and_stay_bounded_in_the_browser");

const [url, expectedPath, ...flags] = process.argv.slice(2);
const timing = flags.includes("--timing");
const expected = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
await page.addInitScript(() => (window.__CAVITAS_PROBE__ = true));
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url);
await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
const count = await page.evaluate(() => window.cavitas.frameStream()?.count ?? 0);
check("the page names every frame of the run", count === expected.count, `${count} of ${expected.count}`);

for (const [frame, want] of Object.entries(expected.frames)) {
  const index = Number(frame);
  const seek = await page.evaluate(async (index) => {
    const bound = window.cavitas.probe().bound;
    const before = bound.length;
    const began = performance.now();
    window.cavitas.setFrame(index);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const landed = performance.now() - began;
    const drawn = bound.slice(before).some(([, frame]) => frame === index);
    const stream = window.cavitas.frameStream();
    let exactAt = null;
    while (performance.now() - began < 5000) {
      if (stream.exact(index)) {
        exactAt = performance.now() - began;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return { landed, drawn, exactAt, points: stream.coordinates(index) };
  }, index);
  check(`frame ${index} is drawn in the animation frame after the seek`, seek.drawn, `${seek.landed.toFixed(1)} ms`);
  check(`frame ${index}'s pieces all arrive`, seek.exactAt !== null, `${seek.exactAt?.toFixed(0)} ms`);
  if (timing) {
    check(`frame ${index} is drawn within 50 ms of the seek`, seek.landed < 50, `${seek.landed.toFixed(1)} ms`);
    check(`frame ${index}'s pieces arrive within 400 ms on loopback`, seek.exactAt !== null && seek.exactAt < 400, `${seek.exactAt?.toFixed(0)} ms`);
  }
  const cavitasPoints = seek.points.slice(0, want.length);
  let worst = 0;
  for (let site = 0; site < want.length; site += 1) {
    for (let axis = 0; axis < 3; axis += 1) worst = Math.max(worst, Math.abs(cavitasPoints[site][axis] - want[site][axis]));
  }
  check(`frame ${index} stands where the kernel placed it`, worst < 2e-3, `${worst.toExponential(2)} A`);
}

// A frame whose chunks are held back is drawn from its preview, and the
// effects list says so; a still waits until the chunks land, and the line goes
// once the frame drawn is exact. Block 20, which nothing above has touched.
const PREVIEWED = expected.block * 20 + 5;
let release;
const withheld = new Promise((resolve) => (release = resolve));
await page.route(/\/(chunk|frame)\//, async (route) => {
  await withheld;
  await route.continue();
});
await page.evaluate((index) => window.cavitas.setFrame(index), PREVIEWED);
const previewSaid = await page.waitForSelector(".effects-line-preview", { state: "attached", timeout: 10_000 }).then(() => true, () => false);
const previewState = await page.evaluate((index) => window.cavitas.frameStream().exact(index), PREVIEWED);
check(`frame ${PREVIEWED}, its chunks held back, is listed as a preview`, previewSaid && !previewState, `exact ${previewState}`);
const capturing = page.evaluate(() => window.cavitas.capture({ scale: 0.25 }).then((uri) => ({ at: performance.now(), uri: uri.length })));
await page.waitForTimeout(1000);
const releasedAt = await page.evaluate(() => performance.now());
release();
const captured = await capturing;
check("a still of a preview waits until the frame is exact", captured.at > releasedAt && captured.uri > 0, `${(captured.at - releasedAt).toFixed(0)} ms after the chunks were let through`);
const exactNow = await page.evaluate((index) => window.cavitas.frameStream().exact(index), PREVIEWED);
const lineGone = await page.waitForSelector(".effects-line-preview", { state: "detached", timeout: 10_000 }).then(() => true, () => false);
check(`frame ${PREVIEWED}, exact, is no longer listed as a preview`, exactNow && lineGone);
await page.unroute(/\/(chunk|frame)\//);

// The run's one framework jump, into frame 100, is judged as its block is
// served, and breaks the rail once the playhead has been near it.
await page.evaluate(() => window.cavitas.setFrame(90));
await page.waitForTimeout(500);
const cuts = await page.evaluate(() => document.querySelectorAll('.frame-rail-gap[data-rung="none"]').length);
check("the rail breaks once, at the run's one framework jump", cuts === expected.cuts, `${cuts} cuts`);

// Played from shortly before a block ends, well into the next: the next
// block is asked for ahead of the playhead, so every frame drawn is exact,
// and the playhead keeps the rate asked of it. Block 10, which no seek above
// has touched, so nothing of it is held before the playhead asks.
const INTO = expected.block * 10;
const START = INTO - 14;
const cadence = (ms) =>
  page.evaluate(async (span) => {
    const gaps = [];
    let last = performance.now();
    const began = last;
    while (performance.now() - began < span) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }
    gaps.sort((a, b) => a - b);
    return { median: gaps[Math.floor(gaps.length / 2)], p95: gaps[Math.floor(gaps.length * 0.95)] };
  }, ms);
await page.evaluate((start) => window.cavitas.setFrame(start), START);
await page.waitForFunction((start) => window.cavitas.frameStream().exact(start), START, { timeout: 10_000 });
await page.locator("canvas").first().click({ position: { x: 500, y: 350 } });
const mark = await page.evaluate(() => ({ bound: window.cavitas.probe().bound.length, ticks: window.cavitas.probe().ticks.length }));
await page.keyboard.press("Space");
const played = await cadence(3000);
await page.keyboard.press("Space");
const record = await page.evaluate((mark) => {
  const { bound, ticks } = window.cavitas.probe();
  return { bound: bound.slice(mark.bound), ticks: ticks.slice(mark.ticks) };
}, mark);
const reached = await page.evaluate(() => Number(document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute("aria-valuenow") ?? -1));
check("played, the playhead moves on into the next block", reached > INTO, `frame ${START} to ${reached}`);
const { ticks, bound } = record;
const advanced = ticks.slice(1).reduce((sum, [, steps]) => sum + steps, 0);
const asked = ticks.length > 1 ? (ticks[0][2] * (ticks.at(-1)[0] - ticks[0][0])) / 1000 : 0;
check(
  "played, the playhead keeps the rate asked of it",
  ticks.length > 1 && Math.abs(advanced - asked) <= 2,
  `${advanced} frames in ${ticks.length > 1 ? ((ticks.at(-1)[0] - ticks[0][0]) / 1000).toFixed(2) : 0} s at ${ticks[0]?.[2] ?? "?"} a second, ${asked.toFixed(1)} asked`,
);
const partial = bound.filter(([, , exact]) => !exact).map(([, frame]) => frame);
check(
  "every frame drawn while playing had all its pieces, across the block boundary",
  bound.length > 0 && partial.length === 0 && bound.some(([, frame]) => frame >= INTO),
  `${bound.length} bound, ${partial.length} partial${partial.length ? ` (${partial.slice(0, 5).join(", ")})` : ""}`,
);
if (timing) {
  check("played, the display keeps its rate", played.median < 20, `median ${played.median.toFixed(1)} ms, p95 ${played.p95.toFixed(1)} ms`);
}

// The list of every frame is the rows in view, however many frames there are.
await page.evaluate(() => window.cavitas.setList(true));
await page.waitForTimeout(300);
await page.evaluate(() => window.cavitas.setFrame(70000));
await page.waitForTimeout(300);
const listed = await page.evaluate(() => ({
  rows: document.querySelectorAll(".strip-list li").length,
  selected: document.querySelector('.strip-list li[data-selected="true"]')?.textContent ?? null,
}));
check("the list draws the rows in view, not every frame", listed.rows > 0 && listed.rows < 300, `${listed.rows} rows`);
check("and the one playing is among them", listed.selected !== null && listed.selected.includes("70000"), String(listed.selected));

const held = await page.evaluate(() => window.cavitas.frameStream().held);
check("the frames held are bounded", held <= 256 * 1024 * 1024, `${(held / 1e6).toFixed(1)} MB`);
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(failures.length ? 1 : 0);
