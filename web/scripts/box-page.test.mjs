/**
 * The Lattice box page in a real page: the Structure tab's Move box button opens
 * it, a left drag in the viewer moves the box (and not the camera), a slider
 * moves it, a patch from Python moves it, and Esc goes back to Structure. A move
 * by hand turns periodic context off and leaving the page turns it back on; a
 * tolerance alone, a move from Python, or a move that sets it, does not, and
 * periodic context set while the page is open stays as it was set.
 * The atoms a move adds and drops fade in and out over a quarter of a second,
 * and while it moves the atoms around the box are shown, less fogged the nearer.
 * Both are fog, not transparency: the fading atoms are drawn opaque, veiled towards
 * the background colour the scene has now.
 *
 * Usage: node scripts/box-page.test.mjs [scene.html]  (after `pnpm run prepare:scene`)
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
const box = () => page.evaluate(() => window.cavitas.settings().window);
const view = () => page.evaluate(() => window.cavitas.renderer().getView());
const settled = () => page.evaluate(() => window.cavitas.settled());
const context = () => page.evaluate(() => window.cavitas.settings().showPeriodicContext);
const told = async (patch) => {
  await page.evaluate((patch) => window.postMessage({ cavitas: "settings", n: 1, patch }, "*"), patch);
  await page.waitForTimeout(200);
  await settled();
};

await page.evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(300);
const tile = page.locator('nav[aria-label="Panel sections"] button:has-text("Structure")');
if (await tile.count()) await tile.click();
await page.waitForTimeout(200);
const fold = page.locator('button[aria-controls="structure.repeat"]');
if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
await page.locator('button:has-text("Move box")').click();
await page.waitForTimeout(300);
check("Move box opens the Lattice box page", (await page.locator('h2:has-text("Lattice box")').count()) === 1);

await told({ showPeriodicContext: true });
const before = await view();
const canvas = await page.locator("canvas").first().boundingBox();
const cx = canvas.x + canvas.width / 3;
const cy = canvas.y + canvas.height / 2;
await page.mouse.move(cx, cy);
const faces = () => page.evaluate(() => window.cavitas.fading());
await page.mouse.down();
await page.mouse.move(cx + 4, cy);
const starting = await faces();
for (let step = 1; step <= 20; step += 1) {
  await page.mouse.move(cx + step * 4, cy);
  await page.waitForTimeout(25);
}
const held = await faces();
await page.mouse.up();
check("the box's surroundings ease in as a move starts", starting.around < 1 && starting.aroundAtoms > 0, JSON.stringify(starting));
check("and are shown while it moves", held.around === 1, JSON.stringify(held));
const shell = (sample) => sample.looks.filter((looks) => looks.kind === "around");
check("in fog, not see-through: opaque and in the opaque pass",
  shell(held).length > 0 && shell(held).every((looks) => looks.shown && !looks.blended && looks.opacity === 1 && looks.veil === 0),
  JSON.stringify(shell(held)[0]));
check("and none stands in front of the box, past a face turned to the camera", held.aroundInFront === 0 && held.aroundAtoms > 0,
  JSON.stringify({ aroundAtoms: held.aroundAtoms, aroundInFront: held.aroundInFront }));
check("coming in from the background colour as the move starts", shell(starting).every((looks) => looks.veil > 0 && !looks.blended),
  JSON.stringify(shell(starting).map((looks) => looks.veil)));
await page.waitForTimeout(600);
await settled();
check("and gone once it rests", (await faces()).around === 0, JSON.stringify(await faces()));
check("left out of the picture at rest, not drawn in the background colour", shell(await faces()).every((looks) => !looks.shown));
const dragged = await box();
const after = await view();
check("a left drag moves the box", dragged.offset.some((value) => Math.abs(value) > 1e-3), JSON.stringify(dragged.offset));
check("and leaves the camera where it was", before.every((value, index) => Math.abs(value - after[index]) < 1e-9));
check("and turns periodic context off", (await context()) === false);

const drawn = await page.evaluate(() => window.cavitas.points().length);
await told({ window: { origin: [0, 0, 0], offset: [0.25, 0, 0], tolerance: 1 } });
const moved = await box();
check("a patch from Python moves the box", Math.abs(moved.offset[0] - 0.25) < 1e-9, JSON.stringify(moved));
check("and still draws every atom once", (await page.evaluate(() => window.cavitas.points().length)) === drawn);

const ground = "#1b2330";
await page.evaluate((background) => window.postMessage({ cavitas: "settings", n: 1, patch: { background, window: { origin: [0, 0, 0], offset: [0.5, 0.2, 0], tolerance: 1 } } }, "*"), ground);
let fading = { arriving: 0, leaving: 0, looks: [] };
for (let i = 0; i < 50 && !(fading.arriving > 0 && fading.leaving > 0); i += 1) {
  // As drawn: the fog's colour is handed to every layer before each draw.
  fading = await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(window.cavitas.fading())))));
  await page.waitForTimeout(10);
}
const { looks, ...counts } = fading;
check("a move fades atoms in and out", fading.arriving > 0 && fading.leaving > 0, JSON.stringify(counts));
const timed = looks.filter((entry) => entry.kind !== "around");
const channels = [1, 3, 5].map((at) => parseInt(ground.slice(at, at + 2), 16) / 255);
check("by fog: opaque, in the opaque pass, veiled part way",
  timed.length > 0 && timed.every((entry) => !entry.blended && entry.opacity === 1 && entry.veil >= 0 && entry.veil <= 1)
    && timed.some((entry) => entry.veil > 0 && entry.veil < 1),
  JSON.stringify(timed.map((entry) => [entry.kind, Number(entry.veil.toFixed(3))])));
check("towards the background the scene has now",
  timed.every((entry) => entry.fog.every((value, index) => Math.abs(value - channels[index]) < 1e-6)), JSON.stringify(timed[0]?.fog));
await page.waitForTimeout(400);
const landed = await page.evaluate(() => window.cavitas.fading());
check("and nothing is fading a quarter second later", landed.arriving === 0 && landed.leaving === 0, JSON.stringify(landed));
check("with every atom drawn once", (await page.evaluate(() => window.cavitas.points().length)) === drawn);

await told({ showPeriodicContext: true });
await told({ window: { ...(await box()), tolerance: 0.5 } });
check("a tolerance alone leaves periodic context on", (await context()) === true);
await told({ window: { ...moved, offset: [0.3, 0, 0] }, showPeriodicContext: true });
check("a move that sets periodic context keeps it", (await context()) === true);

await told({ window: { ...moved, offset: [0.35, 0, 0] } });
check("a move from Python leaves periodic context on", (await context()) === true);

const drag = async () => {
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(cx + step * 4, cy);
  await page.mouse.up();
  await page.waitForTimeout(300);
  await settled();
};
await drag();
check("a drag turns it off again", (await context()) === false);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check("Esc leaves the page for the Structure tab", (await page.locator('h2:has-text("Lattice box")').count()) === 0);
check("and turns periodic context back on", (await context()) === true);

await page.locator('button:has-text("Move box")').click();
await page.waitForTimeout(300);
await drag();
await told({ showPeriodicContext: false });
await page.locator('button[aria-label="Back to structure (Esc)"]').click();
await page.waitForTimeout(200);
check("periodic context set on the page stays as set when it is left", (await context()) === false);

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
