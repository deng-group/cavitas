/**
 * How big the scene draws its atoms and bonds, and who may depart from it.
 *
 * Four claims:
 *
 * 1. The scene opens on one drawing for every atom in it, and both halves say
 *    so.
 * 2. That one set of controls reaches the picture.
 * 3. A departure is its own half's business, and switching it off and on again
 *    comes back to the numbers it was left at rather than to the defaults --
 *    which is what makes the switch worth pressing twice, and pressing it twice
 *    is how the shared reading and the departed one get compared at all.
 * 4. All of it survives the window being closed and opened again. That is the
 *    part that was reported broken, so it is checked over every setting here
 *    rather than over a representative one.
 *
 * Where a claim is about the picture it is checked against the picture, and
 * only ever as "this redrew". A canvas is re-rendered continuously and two
 * readings of an unchanged scene are not bit-identical, so *sameness* is not a
 * question a screenshot can answer. What sameness there is to check is checked
 * on the panel, which is where the numbers are stated.
 *
 * Usage: node scripts/sizes.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const url = pathToFileURL(resolve(source)).href;
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });

/** Long enough for a coalesced write to have been committed. See `storage.ts`. */
const WRITTEN = 600;

const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

const page = await context.newPage();
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1800);

const openTab = async (title) => {
  await home(page);
  await page.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await page.waitForTimeout(150);
};

const openFold = async (id) => {
  const fold = page.locator(`button[aria-controls="${id}"]`);
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  await page.waitForTimeout(250);
};

/** The switch that lets one half depart, inside that half's own section. */
const departure = (half) =>
  page.locator(`button[role="switch"][aria-label="Draw the ${half} at sizes of their own"]`);

const departed = async (half) => (await departure(half).getAttribute("aria-checked")) === "true";

/** What a `Fold` prints on the right of its closed line. */
const foldValue = async (id) =>
  (await page.locator(`button[aria-controls="${id}"] span.font-mono`).innerText()).trim();

/**
 * One number field, inside the fold that owns it.
 *
 * A departure's body sits inside the section's, so a field named in both is the
 * section's first and the departure's only.
 */
const field = (id, label) =>
  page.locator(`#${id.replaceAll(".", "\\.")} input[aria-label="${label}"]`).first();

/**
 * The part of the window the picture has to itself.
 *
 * A screenshot of the canvas is not a screenshot of the scene: the canvas is
 * full-bleed and the panel floats over its right-hand end, so Playwright's
 * element shot carries the panel's own pixels -- its scroll position, its open
 * folds, the words in them. That made the reading below answer "did anything on
 * screen change", which a line of panel text is enough to move and a redrawn
 * scene is not always enough to move past it. The panel is 400px wide in a
 * 12px inset, and the structure is drawn in the middle of the window, so this
 * is the whole picture and none of the controls.
 */
const PICTURE = { x: 0, y: 0, width: 1300 - 400 - 24, height: 900 };

/**
 * Whether the picture has changed since it was last read.
 *
 * Coarse on purpose. The question a size control has to answer is whether the
 * renderer acted on it at all, and the failure this guards against -- a control
 * wired to a setting nothing reads -- shows up as no change whatever, not as a
 * small one. The compressed length of a screenshot separates those two without
 * decoding a pixel and without asking a live canvas to be bit-stable.
 */
let previous = null;
const redrew = async () => {
  const pixels = await page.screenshot({ clip: PICTURE });
  const before = previous;
  previous = pixels.length;
  return before === null || Math.abs(pixels.length - before) > 512;
};

await openTab("Structure");
await openFold("structure.atoms");

// 1. One drawing for every atom, stated on the section and on both halves.
await openFold("structure.atoms.spheres");
check(
  "the scene opens at half an atom's own radius",
  (await field("structure.atoms.spheres", "Scale, as a number").inputValue()) === "0.5",
  await field("structure.atoms.spheres", "Scale, as a number").inputValue(),
);
check(
  "the section states the two sizes it is holding",
  (await foldValue("structure.atoms")) === "0.50 · 0.12",
  await foldValue("structure.atoms"),
);
await openFold("structure.atoms.framework");
await openFold("structure.atoms.guests");
check(
  "the framework opens sharing the scene's sizes",
  !(await departed("framework")) && !(await foldValue("structure.atoms.framework")).includes("own"),
  await foldValue("structure.atoms.framework"),
);
check(
  "the guests open sharing the scene's sizes",
  !(await departed("guests")) && !(await foldValue("structure.atoms.guests")).includes("own"),
  await foldValue("structure.atoms.guests"),
);

// 2. The one set of controls reaches the picture, in both layers.
await redrew();
await field("structure.atoms.spheres", "Scale, as a number").fill("0.2");
await page.waitForTimeout(900);
check("the scene's own atom scale redraws the picture", await redrew());
await openFold("structure.atoms.sticks");
await field("structure.atoms.sticks", "Radius · Å, as a number").fill("0.3");
await page.waitForTimeout(900);
check("the scene's own bond radius redraws the picture", await redrew());
await field("structure.atoms.spheres", "Scale, as a number").fill("0.5");
await field("structure.atoms.sticks", "Radius · Å, as a number").fill("0.12");
await page.waitForTimeout(900);
await redrew();

// 3. A departure is its own half's business, and it is reversible.
await departure("guests").click();
await page.waitForTimeout(250);
check(
  "a departure opens at the sizes it is departing from",
  (await field("structure.atoms.guests", "Atoms, as a number").inputValue()) === "0.5" &&
    (await field("structure.atoms.guests", "Bonds · Å, as a number").inputValue()) === "0.12",
  `${await field("structure.atoms.guests", "Atoms, as a number").inputValue()} | ${await field("structure.atoms.guests", "Bonds · Å, as a number").inputValue()}`,
);
check(
  "and the section says so on its closed line",
  (await foldValue("structure.atoms.guests")).includes("own"),
  await foldValue("structure.atoms.guests"),
);
await field("structure.atoms.guests", "Atoms, as a number").fill("0.15");
await page.waitForTimeout(900);
check("a guest departure redraws the picture", await redrew());
check(
  "and leaves the scene's own scale where it was",
  (await field("structure.atoms.spheres", "Scale, as a number").inputValue()) === "0.5",
  await field("structure.atoms.spheres", "Scale, as a number").inputValue(),
);

await departure("guests").click();
await page.waitForTimeout(900);
check("switching the departure off redraws the picture", await redrew());
check(
  "and the half reads as sharing again",
  !(await foldValue("structure.atoms.guests")).includes("own"),
  await foldValue("structure.atoms.guests"),
);
await departure("guests").click();
await page.waitForTimeout(900);
check(
  "switching it on again comes back to the number it was left at",
  (await field("structure.atoms.guests", "Atoms, as a number").inputValue()) === "0.15",
  await field("structure.atoms.guests", "Atoms, as a number").inputValue(),
);

// The two halves are independent of each other, not two names for one setting.
await departure("framework").click();
await page.waitForTimeout(250);
await field("structure.atoms.framework", "Bonds · Å, as a number").fill("0.25");
await page.waitForTimeout(900);
check("a framework departure redraws the picture", await redrew());
check(
  "and each half keeps its own numbers",
  (await field("structure.atoms.framework", "Bonds · Å, as a number").inputValue()) === "0.25" &&
    (await field("structure.atoms.guests", "Atoms, as a number").inputValue()) === "0.15",
  `${await field("structure.atoms.framework", "Bonds · Å, as a number").inputValue()} | ${await field("structure.atoms.guests", "Atoms, as a number").inputValue()}`,
);

// 4. And every one of them comes back with the window.
await page.waitForTimeout(WRITTEN);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.waitForTimeout(1800);
await openTab("Structure");
await openFold("structure.atoms");
await openFold("structure.atoms.framework");
await openFold("structure.atoms.guests");
check(
  "a new window restores both departures",
  (await departed("framework")) && (await departed("guests")),
);
check(
  "a new window restores what each half departed to",
  (await field("structure.atoms.framework", "Bonds · Å, as a number").inputValue()) === "0.25" &&
    (await field("structure.atoms.guests", "Atoms, as a number").inputValue()) === "0.15",
  `${await field("structure.atoms.framework", "Bonds · Å, as a number").inputValue()} | ${await field("structure.atoms.guests", "Atoms, as a number").inputValue()}`,
);
check(
  "a new window restores the scene's own sizes",
  (await foldValue("structure.atoms")) === "0.50 · 0.12",
  await foldValue("structure.atoms"),
);

await browser.close();
console.log(checks.join("\n"));
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);

/** The panel's sections are reached from its home screen; inside one, Home is the way back to it. */
async function home(context) {
  const button = context.locator(".panel-home:not(.invisible)");
  if (await button.count()) await button.click();
}
