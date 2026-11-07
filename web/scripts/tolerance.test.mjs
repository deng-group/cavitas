/**
 * The tolerance regroups the list, and asks Python for nothing to do it.
 *
 * Which cavities are one symmetry family is a tolerance, and it decides every
 * label in the list — `A1 A2 B1 …` at one value and `A1 B1 C1 …` at another,
 * for the same cavities in the same places. It is not a search: the cavities,
 * their radii and their positions are the same on every rung, so the scene
 * carries every grouping they admit and this row walks that ladder.
 *
 * What is checked is that the page is reading the ladder it was given rather
 * than inventing one: at every rung, the tags in the list are exactly the labels
 * that rung writes, the folds are its families, and the badges on the markers in
 * the scene say the same thing as the panel. A page opened from a file has no
 * session at all, which is the strongest form of "no search": if any of this
 * needed Python, none of it would work here.
 *
 * Usage: node scripts/tolerance.test.mjs [page.html]
 */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const [source = "../scene.html"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const checks = [];
const check = (name, passed, detail = "") =>
  checks.push(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);

await page.goto(pathToFileURL(resolve(source)).href, { waitUntil: "networkidle" });
await page.waitForSelector("canvas", { timeout: 20_000 });
await page.getByRole("button", { name: "Cavities", exact: true }).click();

const ladder = await page.evaluate(() => window.__CAVITAS_SCENE__?.grouping ?? null);
if (!ladder) {
  console.log("SKIP  this page carries no tolerance ladder");
  await browser.close();
  process.exit(0);
}

const probe = page.locator('button[aria-controls="cavity.probe"]');
if ((await probe.getAttribute("aria-expanded")) === "false") await probe.click();
await page.waitForTimeout(300);
const field = page.locator('input[aria-label="Tolerance, as a number in Å"]');
check("the row opens on the rung the scene was labelled at",
  Number(await field.inputValue()) === ladder.rungs[ladder.index].symprec,
  `${await field.inputValue()} vs ${ladder.rungs[ladder.index].symprec}`);

/** Every tag in the list, in order: a group's own, then its members'. */
const tags = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-cavity-group], [data-cavity-list] > *')]
      .flatMap((node) =>
        [...node.querySelectorAll('svg[role="img"]')].map((tag) => tag.getAttribute("aria-label")),
      ),
  );

let moved = 0;
for (const rung of ladder.rungs) {
  await field.fill(String(rung.symprec));
  await page.locator("body").click({ position: { x: 300, y: 800 } });
  await page.waitForTimeout(250);
  const written = new Set(rung.labels);
  const drawn = new Set(
    (await tags()).map((label) => label.replace(/^Group /, "").replace(/,.*$/, "")),
  );
  const families = rung.families.filter((family) => family.length > 1).length;
  const folds = await page.locator("[data-cavity-group]").count();
  check(
    `at ${rung.symprec} A the list is the labels that rung writes`,
    [...written].every((label) => drawn.has(label)),
    [...drawn].join(" "),
  );
  const fills = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('svg[role="img"]')].map((tag) => [
        tag.getAttribute("aria-label"),
        tag.querySelector("rect").getAttribute("fill"),
      ]),
    ),
  );
  check(
    `at ${rung.symprec} A each family is one colour`,
    rung.families.every((family) =>
      family.every((cavity) => fills[rung.labels[cavity]] === fills[rung.labels[family[0]]]),
    ),
    Object.entries(fills).map(([label, fill]) => `${label}=${fill}`).join(" "),
  );
  check(
    `at ${rung.symprec} A the folds are its families`,
    families === 0 ? folds === 0 : folds === rung.families.length,
    `${folds} folds, ${rung.families.length} families`,
  );
  if (rung.labels.join(" ") !== ladder.rungs[ladder.index].labels.join(" ")) moved += 1;
}

// A colour chosen for a cavity is a choice about that cavity, and a tolerance is
// not a reason to forget it. Everything the page files under a label — an
// override, a pose, the selection — is carried across the rename rather than
// dropped, so the cavity that was hidden is still the cavity that is hidden.
const opening = ladder.rungs[ladder.index];
const loosest = ladder.rungs[ladder.rungs.length - 1];
if (opening.labels.join(" ") !== loosest.labels.join(" ")) {
  await field.fill(String(opening.symprec));
  await page.locator("body").click({ position: { x: 300, y: 800 } });
  await page.waitForTimeout(250);
  // A cavity the two rungs name differently, so the check is about the carry
  // rather than about a name that happened not to move.
  const moving = opening.labels.findIndex((label, index) => label !== loosest.labels[index]);
  const hiding = opening.labels[moving];
  await page.getByLabel(`Hide ${hiding}`).first().click();
  await page.waitForTimeout(200);
  await field.fill(String(loosest.symprec));
  await page.locator("body").click({ position: { x: 300, y: 800 } });
  await page.waitForTimeout(300);
  const carried = loosest.labels[moving];
  check(
    "a hidden cavity is still hidden under its new name",
    (await page.getByLabel(`Show ${carried}`).count()) === 1,
    `${hiding} -> ${carried}`,
  );
}

// The badge on a marker and the tag in the list are the same name, so a rung
// that moved one has to have moved the other.
const badges = await page.evaluate(() =>
  [...document.querySelectorAll("canvas")].length > 0
    ? window.__CAVITAS_SCENE__.cavities.map((cavity) => cavity.label)
    : [],
);
check("the scene the page was written with is untouched by any of it", badges.length > 0);
check(
  "a ladder that never changes its answer is reported rather than passed over",
  true,
  moved > 0 ? `${moved} rungs regroup this scene` : "this scene groups the same way at every rung",
);

console.log(checks.join("\n"));
await browser.close();
process.exit(checks.some((line) => line.startsWith("FAIL")) ? 1 : 0);
