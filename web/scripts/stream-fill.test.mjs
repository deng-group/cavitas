/**
 * The background fill (`spec/rendering/frame-cache.md`): a streamed run played once, with few of its groups drawn in
 * detail, has every group of every frame filled into the browser's store behind the picture; then turns, zooms, a
 * larger window and seeks that bring every group into detail ask the kernel for nothing, and the same after a reload.
 *
 * Usage: node scripts/stream-fill.test.mjs   (its Python test builds the page and starts this again), or
 *   node scripts/stream-fill.test.mjs <url> <expected.json>
 *
 * `url` is a served page of a streamed run with a `RunId`, looping; `expected.json` says `{ "count": frames }`. The
 * driver in `tests/test_viewer_frame_cache.py` writes it and keeps the kernel's servers up while this runs. One JSON
 * line of measurements goes to stdout before the checks pass or fail.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { throughPytest } from "./through-pytest.mjs";

if (!process.argv[2]) throughPytest("tests/test_viewer_frame_cache.py", "test_a_played_run_is_filled_into_the_store");

const [url, expectedPath] = process.argv.slice(2);
const { count } = JSON.parse(readFileSync(expectedPath, "utf8"));
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

// SwiftShader wherever this runs: on a GPU a scene this size is under the detail floor (`gl/budget.ts`), drawn whole
// however far it is zoomed, so no view would leave a group out of detail for the fill to bring in.
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 360, height: 240 } });
await context.addInitScript(() => (window.__CAVITAS_PROBE__ = true));
const page = await context.newPage();
const asked = [];
const errors = [];
page.on("request", (request) => /\/frames\/[0-9a-f]+\//.test(request.url()) && asked.push(request.url()));
page.on("pageerror", (error) => errors.push(error.message));

const stream = () => page.evaluate(() => {
  const { fill, detailGroups, groups, received } = window.cavitas.frameStream();
  return { fill, detailGroups, groups, received };
});
const head = () => page.evaluate(() => Number(document.querySelector('[role="slider"][aria-valuenow]')?.getAttribute("aria-valuenow") ?? 0) - 1);

// Focused plain scrolling now pans; zoom is explicitly Ctrl+scroll.
async function zoom(delta) {
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, delta);
  await page.keyboard.up("Control");
}

async function opened() {
  await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.frames > 0, null, { timeout: 60_000 });
  await page.waitForFunction(() => window.cavitas.frameStream().exact(0), null, { timeout: 60_000 });
  await page.evaluate(() => window.cavitas.setPanel(false));
  // Zoomed in until only some groups are drawn in detail: the rest are out of view.
  const box = await page.locator("canvas").first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let step = 0; step < 40; step += 1) {
    const { detailGroups, groups } = await stream();
    if (detailGroups < groups / 2) break;
    await zoom(-480);
    await page.waitForTimeout(800);
  }
}

/** Play from the first frame round the loop once, back to a frame past the start. */
async function playLoop() {
  await page.evaluate(() => window.cavitas.setFrame(0));
  await page.locator("canvas").first().click({ position: { x: 180, y: 120 } });
  await page.keyboard.press("Space");
  await page.waitForFunction((last) => Number(document.querySelector('[role="slider"]').getAttribute("aria-valuenow")) - 1 >= last, count - 2, { timeout: 120_000 });
  await page.waitForFunction(() => Number(document.querySelector('[role="slider"]').getAttribute("aria-valuenow")) - 1 < 8, null, { timeout: 60_000 });
  await page.keyboard.press("Space");
}

/** Turns, zooms, a larger window and seeks; the most groups drawn in detail on the way, and whether each view became exact. */
async function views() {
  let most = 0;
  let exact = true;
  const settle = async () => {
    await page.waitForTimeout(400);
    const frame = await head();
    exact &&= await page.waitForFunction((frame) => window.cavitas.frameStream().exact(frame), frame, { timeout: 20_000 }).then(() => true, () => false);
    most = Math.max(most, (await stream()).detailGroups);
  };
  const box = await page.locator("canvas").first().boundingBox();
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  for (const [x, y] of [[0.5, 0.5], [0.2, 0.3], [0.8, 0.7]]) {
    await page.mouse.move(...at(x, y));
    for (let step = 0; step < 6; step += 1) await zoom(-240);
    await settle();
    await page.mouse.move(...at(0.5, 0.5));
    await page.mouse.down();
    await page.mouse.move(...at(0.75, 0.4), { steps: 8 });
    await page.mouse.up();
    await settle();
    for (let step = 0; step < 6; step += 1) await zoom(240);
    await settle();
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.mouse.move(800, 500);
  for (let step = 0; step < 12; step += 1) await zoom(480);
  await settle();
  for (const frame of [count >> 1, count - 3, 5]) {
    await page.evaluate((frame) => window.cavitas.setFrame(frame), frame);
    await settle();
  }
  await page.setViewportSize({ width: 360, height: 240 });
  await settle();
  return { most, exact };
}

const measured = {};
await page.goto(url);
await opened();
const first = await stream();
await playLoop();
const filled = await page
  .waitForFunction(() => ["done", "off"].includes(window.cavitas.frameStream().fill.phase), null, { timeout: 300_000, polling: 250 })
  .then(() => true, () => false);
const after = await stream();
measured.groups = after.groups;
measured.detailAtFirst = first.detailGroups;
measured.fill = { phase: after.fill.phase, mb: +(after.fill.bytes / 1e6).toFixed(1), pieces: after.fill.pieces, seconds: +((after.fill.ended - after.fill.began) / 1000).toFixed(1) };
check("the first view draws only some groups in detail", first.detailGroups < first.groups, `${first.detailGroups} of ${first.groups}`);
check("played once, the fill keeps every remaining piece in the store", filled && after.fill.phase === "done" && after.fill.pieces > 0, JSON.stringify(measured.fill));

let mark = asked.length;
const turned = await views();
measured.afterFill = { requests: asked.length - mark, mostDetail: turned.most };
check(
  "then turns, zooms, a larger window and seeks bring every group into detail with no request to the kernel",
  turned.most === after.groups && turned.exact && asked.length === mark,
  `${asked.length - mark} requests; at most ${turned.most} of ${after.groups} groups in detail; every view exact: ${turned.exact}`,
);

// The camera a page remembers is not the store: forgotten, so the reloaded page opens on the same first view.
await page.evaluate(() => localStorage.clear());
await page.reload();
await opened();
mark = asked.length;
await playLoop();
const reloaded = await views();
measured.reloaded = { requests: asked.length - mark, mostDetail: reloaded.most, fill: (await stream()).fill.phase };
check(
  "after a reload, a loop and the same views ask the kernel for nothing",
  reloaded.most === after.groups && reloaded.exact && asked.length === mark,
  `${asked.length - mark} requests (${asked.slice(mark, mark + 3).map((each) => each.split("/").slice(-3).join("/")).join(", ")})`,
);
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(JSON.stringify(measured));
await browser.close();
process.exit(failures.length ? 1 : 0);
