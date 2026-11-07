/**
 * That a morph draws a real in-between, and the same one every time.
 *
 * The arithmetic invariants are settled without a renderer in
 * `morph.test.mjs`. What only the renderer can answer is whether a blended
 * vertex buffer reaches the screen at all -- every vertex of a sphere imposter
 * is its atom centre, which is the property the whole fast tier rests on, and
 * it is a property of a library this project does not own.
 *
 * Usage: node scripts/morph.pixels.test.mjs <page.html> <out-directory>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const [page, outDir] = process.argv.slice(2);
if (!page || !outDir) {
  console.error("usage: node scripts/morph.pixels.test.mjs <page.html> <out-directory>");
  process.exit(2);
}
mkdirSync(resolve(outDir), { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 900, height: 620 } })).newPage();
const problems = [];
tab.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
tab.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.evaluate(() => window.cavitas.setChrome(false));
await tab.waitForTimeout(400);

/** Let the cache warm, or every tween refuses and the test measures nothing. */
await tab.waitForTimeout(2500);

const shot = async () => (await tab.locator("canvas").screenshot()).toString("base64");
const at = async (from, to, phase) => {
  const drawn = await tab.evaluate(
    ([a, b, t]) => window.cavitas.setPhase(a, b, t),
    [from, to, phase],
  );
  return { drawn, pixels: await shot() };
};
/**
 * Put the playhead on a frame and wait for the picture to stop moving.
 *
 * A step taken by hand is a morph, and this page asks for a long one so the
 * fold below has something to name. Waiting a fixed quarter second used to be
 * enough because the morph could not run at all: the fast tier had no cached
 * buffers to blend and refused, so every step landed outright. It runs now, so
 * a fixed wait would compare a frame against the middle of the transition into
 * it. Two identical screenshots in a row is the settled picture, whatever the
 * duration is set to.
 */
const frame = async (index) => {
  await tab.evaluate((i) => window.cavitas.setFrame(i), index);
  let last = "";
  for (let tries = 0; tries < 40; tries += 1) {
    await tab.waitForTimeout(120);
    const now = await shot();
    if (now === last) return now;
    last = now;
  }
  return last;
};

check("the page carries a sequence", (await tab.evaluate(() => window.cavitas.frames)) > 2);

// The endpoints. A tween that leaves residue plays differently the second time.
const first = await frame(0);
const start = await at(0, 1, 0);
check("the fast tier can draw an in-between at all", start.drawn);
check("phase zero is the frame it left", start.pixels === first);

const second = await frame(1);
const landed = await at(0, 1, 1);
check("phase one is the frame it lands on", landed.pixels === second);

// A real in-between: different from both ends, or nothing is being drawn.
await frame(0);
const middle = await at(0, 1, 0.5);
check("halfway is not either endpoint", middle.pixels !== first && middle.pixels !== second);

// Determinism, which is what makes an exported figure reproducible.
await frame(0);
const again = await at(0, 1, 0.5);
check("the same in-between is the same picture", again.pixels === middle.pixels);

// Symmetry: a step reached from either side draws the same thing.
const backward = await at(1, 0, 0.5);
check("reached from the other side it is the same picture", backward.pixels === middle.pixels);

// Motion is progressive rather than a single jump at the end.
const seen = new Set();
for (const phase of [0, 0.25, 0.5, 0.75, 1]) seen.add((await at(0, 1, phase)).pixels);
check("every phase draws its own picture", seen.size === 5, `${seen.size} of 5 distinct`);

// A step the sequence does not contain is refused rather than invented.
const wrapped = await tab.evaluate(
  (last) => window.cavitas.setPhase(last, 0, 0.5),
  (await tab.evaluate(() => window.cavitas.frames)) - 1,
);
check("the wrap from last to first is not a step, and is refused", wrapped === false);

// The control surface. A set has steps and no playback, so the fold is its own
// rather than a section inside Playback -- and it must carry a value when shut.
await tab.evaluate(() => window.cavitas.setChrome(true));
// Onto a frame that has a step behind it, so the readout has something to say.
await tab.evaluate(() => window.cavitas.setFrame(2));
await tab.waitForTimeout(400);
await tab.locator('.panel-pane nav button:has-text("Scene")').click();
const fold = tab.locator('button[aria-controls="scene.transition"]');
check("the transition fold is on the scene tab", (await fold.count()) === 1);
check("the shut fold carries a value", /\d+ ms|cut/.test(await fold.innerText()));
if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
await tab.waitForTimeout(250);
const body = await tab.locator("text=Last step").first();
check("the step just taken is named", (await body.count()) === 1);
const said = await tab.locator("[data-step]").first().getAttribute("data-step");
check(
  "and says which rung matched it",
  said === "identical" || said === "prefix" || said === "displacement",
  String(said),
);

check("no console errors", problems.length === 0, problems.join(" | "));

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
