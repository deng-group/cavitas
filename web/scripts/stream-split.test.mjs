/**
 * A split of two fetched runs on one playhead waits as one (`spec/split/playhead.md`): with one pane's next
 * chunk held back, both panes stand on the same frame and say they are buffering, and once it is let
 * through both play on together, every frame drawn exact.
 *
 * Usage: node scripts/stream-split.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/stream-split.test.mjs <url> <expected.json>
 *
 * `url` is a served split of two streamed runs of the same length, played at 30 frames a second;
 * `expected.json` says `{ "span": frames a chunk spans, "tokens": [left's, right's] }`. The driver in
 * `tests/test_viewer_streams.py` writes both and keeps the kernel's server up while this runs.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "test_a_split_of_two_streamed_runs");

const [url, expectedPath] = process.argv.slice(2);
const { span, tokens } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 600 } });
await page.addInitScript(() => (window.__CAVITAS_PROBE__ = true));
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(url);
await page.waitForFunction(() => (window.cavitas?.panes ?? []).filter((pane) => pane?.frameStream?.()).length >= 2, null, { timeout: 60_000 });

const start = span * 4;
const held = new RegExp(`/${tokens[1]}/chunk/${start / span + 1}/`);
let release;
const gate = new Promise((resolve) => (release = resolve));
await page.route(held, async (route) => {
  await gate;
  await route.continue().catch(() => {});
});
await page.evaluate((frame) => window.cavitas.panes.find(Boolean).setFrame(frame), start);
await page.waitForFunction(
  (frame) => window.cavitas.panes.filter(Boolean).every((pane) => [frame - 1, frame].every((at) => pane.frameStream().exact(at))),
  start,
  { timeout: 30_000 },
);
await page.waitForTimeout(300);

const probe = () => page.evaluate(() => window.cavitas.panes.find(Boolean).probe().bound.map(([, frame, exact]) => [frame, exact]));
const buffering = () =>
  page.evaluate(() => [...document.querySelectorAll("[data-pane]")].map((pane) => pane.querySelector(".buffering-badge[data-buffering]") !== null));
const mark = (await probe()).length;
await page.keyboard.press("Space");
const waited = await page
  .waitForFunction(() => document.querySelectorAll("[data-pane] .buffering-badge[data-buffering]").length >= 2, null, { timeout: 15_000 })
  .then(() => true, () => false);
const first = (await probe()).slice(mark);
await page.waitForTimeout(600);
const later = (await probe()).slice(mark);
const reached = Math.max(...later.map(([frame]) => frame));
check("one pane's chunk held back, every pane shows the buffering spinner", waited && (await buffering()).every(Boolean), JSON.stringify(await buffering()));
check(
  "and the playhead stands, short of the frames held back: nothing more is drawn",
  waited && later.length === first.length && reached > start && reached < start + span,
  `${later.length - first.length} frames written in 600 ms, none past ${reached}`,
);
release();
const resumed = await page
  .waitForFunction((past) => window.cavitas.panes.find(Boolean).probe().bound.some(([, frame]) => frame > past), start + span + 8, { timeout: 30_000 })
  .then(() => true, () => false);
const after = await buffering();
await page.keyboard.press("Space");
const bound = (await probe()).slice(mark);
const previews = bound.filter(([, exact]) => !exact).map(([frame]) => frame);
check("let through, both play on together", resumed && after.every((on) => !on), JSON.stringify(after));
check("no frame either pane drew while playing was a preview", bound.length > 0 && previews.length === 0, `${bound.length} bound, ${previews.length} previews${previews.length ? ` (${previews.slice(0, 5).join(", ")})` : ""}`);
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(failures.length ? 1 : 0);
