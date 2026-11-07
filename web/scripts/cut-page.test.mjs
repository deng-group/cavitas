/**
 * The Cut plane page in a real page (`spec/rendering/cut-plane.md`): the
 * Structure tab's Cut button opens it with (0 0 1) at 0 Å; every atom the page
 * draws then stands on the kept side of the plane, and every atom it drew
 * before that stands there still; a left drag turns the plane and not the
 * camera; Flip hides the other side; Face the screen turns the normal at the
 * camera; a patch from Python sets the plane; a cut never fades, a box move
 * with a cut on does; Remove draws everything again;
 * Esc goes back to Structure. Counted from `window.cavitas.points()`.
 *
 * Usage: node scripts/cut-page.test.mjs [scene.html]  (after `pnpm run prepare:scene`)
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
const settled = () => page.evaluate(() => window.cavitas.settled());
const cut = () => page.evaluate(() => window.cavitas.settings().cut);
const view = () => page.evaluate(() => window.cavitas.renderer().getView());
const points = () => page.evaluate(() => window.cavitas.points().map((point) => [...point]));
const plane = () => page.evaluate(() => window.cavitas.cutPlane());
const told = async (patch) => {
  await page.evaluate((patch) => window.postMessage({ cavitas: "settings", n: 1, patch }, "*"), patch);
  await page.waitForTimeout(200);
  await settled();
};
const side = (at, point) => (point[0] - at.point[0]) * at.normal[0] + (point[1] - at.point[1]) * at.normal[1] + (point[2] - at.point[2]) * at.normal[2];
const key = (point) => point.map((value) => value.toFixed(4)).join(",");
/** Every point the plane keeps among `whole`, against the points drawn now. */
const cutAgainst = async (whole) => {
  const at = await plane();
  const drawn = await points();
  const past = drawn.filter((point) => side(at, point) > 1e-6);
  const expected = whole.filter((point) => side(at, point) <= 1e-6).map(key).sort();
  return { past: past.length, drawn: drawn.length, expected: expected.length, same: JSON.stringify(drawn.map(key).sort()) === JSON.stringify(expected) };
};

await page.evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(300);
const tile = page.locator('nav[aria-label="Panel sections"] button:has-text("Structure")');
if (await tile.count()) await tile.click();
await page.waitForTimeout(200);
const fold = page.locator('button[aria-controls="structure.repeat"]');
if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
const whole = await points();
check("the Structure tab says Off before a cut", (await page.locator("text=Off").count()) > 0);
await page.locator('button:has-text("Cut")').first().click();
await page.waitForTimeout(300);
await settled();
check("Cut opens the Cut plane page", (await page.locator('h2:has-text("Cut plane")').count()) === 1);
check("with (0 0 1) at 0 Å", JSON.stringify(await cut()) === JSON.stringify({ hkl: [0, 0, 1], distance: 0 }), JSON.stringify(await cut()));
let counted = await cutAgainst(whole);
check("every atom drawn stands on the kept side, and every one there is drawn", counted.past === 0 && counted.same && counted.drawn < whole.length && counted.drawn > 0,
  JSON.stringify({ whole: whole.length, ...counted }));

const before = await view();
const canvas = await page.locator("canvas").first().boundingBox();
const cx = canvas.x + canvas.width / 3;
const cy = canvas.y + canvas.height / 2;
await page.mouse.move(cx, cy);
await page.mouse.down();
for (let step = 1; step <= 20; step += 1) {
  await page.mouse.move(cx + step * 6, cy + step * 2);
  await page.waitForTimeout(25);
}
await page.mouse.up();
await page.waitForTimeout(300);
await settled();
const dragged = await cut();
check("a left drag turns the plane", JSON.stringify(dragged.hkl) !== JSON.stringify([0, 0, 1]), JSON.stringify(dragged));
const after = await view();
check("the camera did not turn", before.every((value, index) => Math.abs(value - after[index]) < 1e-9));
counted = await cutAgainst(whole);
check("and the atoms are cut by the turned plane", counted.past === 0 && counted.same, JSON.stringify(counted));

const front = (await points()).length;
await page.locator('button:has-text("Flip")').click();
await page.waitForTimeout(200);
await settled();
const back = (await points()).length;
counted = await cutAgainst(whole);
check("Flip hides the other side, by the same plane", counted.past === 0 && counted.same && front + back >= whole.length && front + back <= whole.length + 4,
  JSON.stringify({ front, back, whole: whole.length }));

await page.locator('button:has-text("Face the screen")').click();
await page.waitForTimeout(200);
await settled();
const toward = await page.evaluate(() => {
  const [x, y, z, w] = window.cavitas.renderer().getView().slice(4, 8).map((part, index) => (index < 3 ? -part : part));
  const v = [0, 0, 1];
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
});
const facing = await plane();
const along = facing.normal.reduce((sum, value, index) => sum + value * toward[index], 0);
check("Face the screen turns the normal at the camera", along > 0.999, JSON.stringify({ along, hkl: (await cut()).hkl }));

await told({ cut: { hkl: [1, 1, 0], distance: 1.5 } });
check("a patch from Python sets the plane", JSON.stringify(await cut()) === JSON.stringify({ hkl: [1, 1, 0], distance: 1.5 }));
counted = await cutAgainst(whole);
check("and cuts by it", counted.past === 0 && counted.same, JSON.stringify(counted));

/** The most atoms fading at once over the next half second after `change`. */
const fadingAfter = async (change) => {
  await change();
  let most = 0;
  for (let i = 0; i < 30; i += 1) {
    const now = await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(window.cavitas.fading()))));
    most = Math.max(most, now.arriving + now.leaving);
    await page.waitForTimeout(15);
  }
  await settled();
  return most;
};
const post = (patch) => page.evaluate((patch) => window.postMessage({ cavitas: "settings", n: 1, patch }, "*"), patch);
const flipFades = await fadingAfter(() => page.locator('button:has-text("Flip")').click());
const patchFades = await fadingAfter(() => post({ cut: { hkl: [0, 1, 0], distance: -0.5 } }));
check("a cut never fades: atoms go and come at once", flipFades === 0 && patchFades === 0, JSON.stringify({ flipFades, patchFades }));
await told({ background: "#1b2330" });
const boxFades = await fadingAfter(() => post({ window: { origin: [0, 0, 0], offset: [0.4, 0.15, 0], tolerance: 1 } }));
const kept = await page.evaluate(() => ({ cut: window.cavitas.settings().cut, background: window.cavitas.settings().background }));
check("a patch from Python changes only what it names", JSON.stringify(kept) === JSON.stringify({ cut: { hkl: [0, 1, 0], distance: -0.5 }, background: "#1b2330" }), JSON.stringify(kept));
check("while a box move with a cut on still fades", boxFades > 0, JSON.stringify({ boxFades }));
counted = await cutAgainst(await page.evaluate(() => window.cavitas.points().map((point) => [...point])));
check("and the moved box is cut too", counted.past === 0, JSON.stringify(counted));

await page.locator('button:has-text("Remove")').click();
await page.waitForTimeout(200);
await settled();
check("Remove takes the cut away", (await cut()) === null);
await told({ window: { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1 } });
check("and every atom is drawn again", (await points()).length === whole.length, JSON.stringify({ drawn: (await points()).length, whole: whole.length }));

await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check("Esc leaves the page for the Structure tab", (await page.locator('h2:has-text("Cut plane")').count()) === 0);

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
