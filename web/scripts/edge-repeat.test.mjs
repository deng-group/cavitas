/**
 * Dragging a cell edge in a real page (`spec/panel/edge-repeat.md`): the neighbouring cells open opaque, the pointer
 * turns into an arrow on the box's outer edge and not inside it, a press there and a drag out adds a cell along the
 * axis pulled and turns nothing while the arrow points the way the cell grows, a drag back in takes it away, a small drag changes nothing, and the switch in
 * Settings › Interaction turns it off.
 *
 * Usage: node scripts/edge-repeat.test.mjs [scene.html]  (after `pnpm run prepare:scene`)
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
for (let i = 0; i < 100 && !(await page.evaluate(() => window.cavitas?.points?.().length > 0)); i += 1) await page.waitForTimeout(100);
await page.waitForTimeout(800);

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};
const settings = () => page.evaluate(() => window.cavitas.settings());
const cursor = () => page.evaluate(() => getComputedStyle(document.querySelector("canvas")).cursor);
const isArrow = (value) => value.startsWith("url(");
const arrowDegrees = (value) => Number(decodeURIComponent(value).match(/rotate\((-?\d+)/)?.[1]);
const counts = async () => {
  const { repeat } = await settings();
  return [repeat.a.count, repeat.b.count, repeat.c.count];
};

const opening = await settings();
check("neighbouring cells open opaque", opening.periodicOpacity === 1 && opening.periodicGuestOpacity === 1,
  JSON.stringify({ periodicOpacity: opening.periodicOpacity, periodicGuestOpacity: opening.periodicGuestOpacity }));
check("dragging cell edges is on by default", opening.dragCellEdges === true);

const canvas = await page.locator("canvas").first().boundingBox();
const cell = await page.evaluate(() => window.cavitas.cellBox());
const y = canvas.y + (cell.top + cell.bottom) / 2;
let edgeX = null;
for (let x = canvas.x + cell.right + 10; x > canvas.x + cell.left; x -= 1) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(20);
  if (isArrow(await cursor())) {
    edgeX = x;
    break;
  }
}
check("the pointer turns into an arrow on the box's outer edge", edgeX !== null, `at x=${edgeX}`);
await page.mouse.move(canvas.x + (cell.left + cell.right) / 2, y);
await page.waitForTimeout(40);
check("and not in the middle of the box", !isArrow(await cursor()), await cursor());

const viewBefore = await page.evaluate(() => window.cavitas.renderer().getView());
await page.mouse.move(edgeX, y);
await page.waitForTimeout(40);
await page.mouse.down();
check("a press on the edge keeps the arrow", isArrow(await cursor()), await cursor());
await page.mouse.move(edgeX + 12, y, { steps: 4 });
await page.waitForTimeout(100);
check("a drag inside the friction changes nothing", JSON.stringify(await counts()) === "[1,1,1]", JSON.stringify(await counts()));
const width = cell.right - cell.left;
await page.mouse.move(edgeX + 24 + width * 0.8, y, { steps: 12 });
await page.waitForTimeout(300);
const grown = await counts();
check("a drag out adds a cell along one axis", grown.reduce((a, b) => a + b, 0) === 4 && Math.max(...grown) === 2, JSON.stringify(grown));
const viewDuring = await page.evaluate(() => window.cavitas.renderer().getView());
check("and does not turn the scene", JSON.stringify(viewBefore) === JSON.stringify(viewDuring));
const heldDegrees = arrowDegrees(await cursor());
check("the arrow points out along the drag, towards the added cell", Math.abs(heldDegrees) < 60, `at ${heldDegrees} degrees`);
await page.mouse.move(edgeX, y, { steps: 12 });
await page.waitForTimeout(300);
check("going back in takes it away again", JSON.stringify(await counts()) === "[1,1,1]", JSON.stringify(await counts()));
await page.mouse.move(edgeX - 24 - width * 0.8, y, { steps: 12 });
await page.waitForTimeout(300);
check("at one cell, pushing in changes nothing", JSON.stringify(await counts()) === "[1,1,1]", JSON.stringify(await counts()));
await page.mouse.move(edgeX + 24 + width * 0.8, y, { steps: 12 });
await page.mouse.up();
await page.waitForTimeout(400);
check("let go out, the added cell stays", JSON.stringify(await counts()) !== "[1,1,1]", JSON.stringify(await counts()));

await page.evaluate(() => window.postMessage({ cavitas: "settings", n: 1, patch: { dragCellEdges: false, repeat: { a: { count: 1, mode: "both" }, b: { count: 1, mode: "both" }, c: { count: 1, mode: "both" } } } }, "*"));
await page.waitForTimeout(500);
await page.mouse.move(edgeX - 3, y);
let anyGrab = false;
for (let x = edgeX - 3; x <= edgeX + 3; x += 1) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(20);
  if (isArrow(await cursor())) anyGrab = true;
}
check("switched off, the edge shows no arrow", !anyGrab);
check("no page errors", errors.length === 0, errors.join("; "));

await browser.close();
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
