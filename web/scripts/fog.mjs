/**
 * Check that the depth fog takes the scene apart from the back, tags included.
 *
 * The claim under test is not that the fog changes something — a dimmer would
 * do that — but that it changes one end of the scene and leaves the other
 * alone. So the structure is stacked five cells deep along c and turned to an
 * isometric view, where that stack recedes across the canvas, and the picture
 * is compared column by column at no fog and at full fog. Which side of the
 * canvas is the far one is read off the comparison rather than assumed, so
 * nothing here depends on which way a camera preset happens to face.
 *
 * The tags are checked the same way. A badge is the most saturated thing on the
 * canvas, so a badge that has faded towards the background loses saturation and
 * one that has not keeps every bit of it.
 *
 * Usage: node scripts/fog.mjs <page.html> <out-directory>
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";

const [page, outDir] = process.argv.slice(2);
mkdirSync(resolve(outDir), { recursive: true });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
const tab = await context.newPage();
const problems = [];
tab.on("pageerror", (error) => problems.push(error.message));

await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForSelector("canvas", { timeout: 20_000 });
await tab.waitForTimeout(1500);

// One cell across and five deep: a rod that recedes, so depth reads as position
// on the canvas and a column of pixels is a slice of the scene's depth.
await home(tab);
await tab.locator('nav[aria-label="Panel sections"] button:has-text("Structure")').click();
await tab.waitForTimeout(300);
for (const [axis, count] of [["a", "1"], ["b", "1"], ["c", "5"]]) {
  await tab.locator(`input[aria-label="Cells along ${axis}"]`).fill(count);
}
await tab.waitForTimeout(1200);

// Name the repeated markers, so there are tags at every depth to fade. The
// Labels fold sits under the Cavities tab's markers section, with everything
// else that says how a marker is drawn.
await home(tab);
await tab.locator('nav[aria-label="Panel sections"] button:has-text("Cavities")').click();
await tab.waitForTimeout(300);
// Labels is nested inside Cavity markers, so the outer fold has to be opened
// first or the click lands on whatever section has collapsed up into that
// position.
for (const fold of ["cavities.markers", "cavities.labels"]) {
  const opener = tab.locator(`button[aria-controls="${fold}"]`).first();
  if ((await opener.getAttribute("aria-expanded")) === "false") await opener.click();
  await tab.waitForTimeout(300);
}
await tab.locator('[aria-label="Label repeated markers"]').click();
await tab.waitForTimeout(600);

// Clicking the scene has to take focus off the field that was just typed in,
// or the keypress below lands in it and the cell count reads "5i".
await tab.locator("canvas").click({ position: { x: 6, y: 6 } });
const stolen = await tab.evaluate(() => document.activeElement?.tagName === "INPUT");
await tab.keyboard.press("i");
await tab.waitForTimeout(800);

// The scene opens with the haze already most of the way forward, so the
// baseline has to be cleared rather than assumed: comparing a fogged scene
// against a fogged one would measure the last third of the setting and call it
// the whole cue.
const canvas = await tab.locator("canvas").boundingBox();
await tab.keyboard.down("Alt");
await tab.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
for (let step = 0; step < 24; step += 1) await tab.mouse.wheel(0, 120);
await tab.keyboard.up("Alt");
await tab.waitForTimeout(900);
await tab.screenshot({ path: join(resolve(outDir), "fog-off.png") });
const clear = await columns(tab);

await tab.keyboard.down("Alt");
await tab.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
for (let step = 0; step < 24; step += 1) await tab.mouse.wheel(0, -120);
await tab.keyboard.up("Alt");
await tab.waitForTimeout(900);
await tab.screenshot({ path: join(resolve(outDir), "fog-on.png") });
const fogged = await columns(tab);

// And once at a middling density, which is where the curve is the whole point.
// A wall would put the same three columns either side of one edge — everything
// behind it erased, everything in front untouched — and a curve grades them.
await tab.keyboard.down("Alt");
await tab.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
for (let step = 0; step < 24; step += 1) await tab.mouse.wheel(0, 120);
for (let step = 0; step < 10; step += 1) await tab.mouse.wheel(0, -120);
await tab.keyboard.up("Alt");
await tab.waitForTimeout(900);
await tab.screenshot({ path: join(resolve(outDir), "fog-graded.png") });
const graded = await columns(tab);

await browser.close();

console.log(stolen ? "FAIL  clicking the scene left focus in the panel" : "PASS  clicking the scene takes focus out of the panel");

// The columns that lost the most ink are the far end of the stack, whichever
// way round the isometric view put it; the same number from the other end are
// the near end. A depth cue moves one and not the other.
const lost = clear.ink.map((value, column) => value - fogged.ink[column]);
const drawn = lost.map((change, column) => ({ change, column })).filter((entry) => clear.ink[entry.column] > 0);
const ranked = [...drawn].sort((left, right) => right.change - left.change);
const slice = Math.max(1, Math.floor(ranked.length / 4));
const far = ranked.slice(0, slice);
const near = ranked.slice(-slice);
const farInk = mean(far.map((entry) => entry.change));
const nearInk = mean(near.map((entry) => entry.change));

console.log(`ink lost   far=${farInk.toFixed(2)}  near=${nearInk.toFixed(2)}`);
console.log(
  farInk > 4 && farInk > 4 * Math.max(nearInk, 0.5)
    ? "PASS  the fog fades the far end of the stack and leaves the near end alone"
    : "FAIL  the fog is a dimmer, not a depth cue",
);

// The gradation, which is the claim the exponential curve makes and the moving
// wall could not: at a middling density every third of the stack has lost some
// of itself, each more than the third in front of it, and the far third is
// veiled rather than deleted. The thirds are read off the ranking above, so
// which end of the canvas is the far one is still never assumed.
const third = Math.max(1, Math.floor(ranked.length / 3));
const bands = [ranked.slice(0, third), ranked.slice(third, 2 * third), ranked.slice(-third)];
const [farBand, midBand, nearBand] = bands.map((band) => ({
  lost: mean(band.map((entry) => clear.ink[entry.column] - graded.ink[entry.column])),
  kept: mean(band.map((entry) => graded.ink[entry.column])) /
    Math.max(mean(band.map((entry) => clear.ink[entry.column])), 1e-6),
}));
console.log(
  `graded ink lost   far=${farBand.lost.toFixed(2)}  mid=${midBand.lost.toFixed(2)}  near=${nearBand.lost.toFixed(2)}`,
);
console.log(
  farBand.lost > midBand.lost && midBand.lost > nearBand.lost
    ? "PASS  the haze thickens with depth rather than stopping at an edge"
    : "FAIL  the fog is a wall — the middle of the stack is not between the ends",
);
console.log(`far third keeps ${(farBand.kept * 100).toFixed(1)}% of its ink`);
console.log(
  farBand.kept > 0.15
    ? "PASS  the far end is veiled rather than erased, so the whole stack stays readable"
    : "FAIL  the far end has been deleted at a setting that should only have veiled it",
);

const farTags = mean(far.map((entry) => clear.saturation[entry.column] - fogged.saturation[entry.column]));
const nearTags = mean(near.map((entry) => clear.saturation[entry.column] - fogged.saturation[entry.column]));
console.log(`tag colour lost   far=${farTags.toFixed(3)}  near=${nearTags.toFixed(3)}`);
console.log(
  farTags > 0.01 && farTags > 3 * Math.max(nearTags, 0.002)
    ? "PASS  the tags fade with the markers they name"
    : "FAIL  the tags stayed at full strength in front of a faded scene",
);
console.log(problems.length ? `problems: ${problems.join(", ")}` : "problems: none");

function mean(values) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

/**
 * Per column of the canvas: how much ink it carries, and how strong its colour.
 *
 * Ink is distance from the background, so fog lightening the scene towards the
 * canvas shows up as ink lost. Saturation is measured over the strongly
 * coloured pixels alone, which on this page are the cavity badges.
 */
async function columns(tab) {
  return tab.evaluate(() => {
    const node = document.querySelector("canvas");
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    window.cavitas?.renderer?.()?.draw();
    copy.getContext("2d").drawImage(node, 0, 0);
    const { data } = copy.getContext("2d").getImageData(0, 0, copy.width, copy.height);
    const ink = new Array(copy.width).fill(0);
    const saturation = new Array(copy.width).fill(0);
    for (let index = 0; index < data.length; index += 4) {
      const [red, green, blue] = [data[index], data[index + 1], data[index + 2]];
      const column = (index / 4) % copy.width;
      const high = Math.max(red, green, blue);
      const low = Math.min(red, green, blue);
      ink[column] += (255 - (0.2126 * red + 0.7152 * green + 0.0722 * blue)) / copy.height;
      const strength = high > 0 ? (high - low) / high : 0;
      if (strength > 0.35) saturation[column] += strength / copy.height;
    }
    return { ink, saturation };
  });
}

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
