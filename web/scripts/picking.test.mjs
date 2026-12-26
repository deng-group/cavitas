/**
 * The Selection tab in a real browser: clicking atoms, what they measure, and
 * the Find box.
 *
 * Pages are built by the Python package itself: a water and two neon atoms
 * either side of a face of a 12 Å cell, the same as a run of three frames that
 * pulls the neon apart, and a split of two. Checked: a click with the tab shut
 * picks nothing; with it open a click picks, shift-click adds and takes back,
 * an empty click clears, and no click turns the scene while a drag still does;
 * three atoms measure the angle numpy measures; two neon read 9.5 Å as drawn
 * and 2.5 Å through the nearest image; the reading follows the frame; a pane
 * of a split keeps its own selection; and the Find box finds and says what it
 * could not read.
 *
 * Usage: node scripts/picking.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { loadedPanes } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const built = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys, warnings
import numpy as np
from pymatgen.core import Lattice, Structure
import cavitas
warnings.simplefilter("ignore")
species = ["O", "H", "H", "Ne", "Ne"]
coords = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6], [1.25, 3, 9], [10.75, 3, 9]]
water = Structure(Lattice.cubic(12), species, coords, coords_are_cartesian=True)
def moved(shift):
    frame = water.copy()
    frame.translate_sites([3], [-shift, 0, 0], frac_coords=False, to_unit_cell=False)
    return frame
p = np.array(coords)
legs = p[1] - p[0], p[2] - p[0]
angle = float(np.degrees(np.arccos(np.dot(*legs) / np.linalg.norm(legs[0]) / np.linalg.norm(legs[1]))))
sys.stdout.write(json.dumps({
    "angle": angle,
    "pages": {
        "water": cavitas.View(water, cavities=False).page_html(),
        "run": cavitas.View([moved(0), moved(0.25), moved(0.5)], cavities=False).page_html(),
        # Opened with its panels, as Python names them: a split opens on its scenes alone, and a panel opened
        # after the framing stands over the right of the scene, where site 4 is drawn.
        "split": cavitas.Split(*(cavitas.View(water, cavities=False, panel_open=True) for _ in range(2))).page_html(),
    },
}))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  ).toString(),
);
const { pages } = built;
const SITES = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6], [1.25, 3, 9], [10.75, 3, 9]];

const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(pages[request.url.slice(1)] ?? "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const errors = [];
const open = async (name, width = 1360) => {
  const context = await browser.newContext({ viewport: { width, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name}: ${error}`));
  await page.goto(url(name));
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  return page;
};
const openTab = async (frame, title) => {
  const home = frame.locator(".panel-home");
  if (await home.isVisible()) await home.click();
  await frame.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await frame.waitForTimeout(300);
};

/** Where a site is drawn, in the page's own pixels. */
const screenOf = (frame, site) =>
  frame.evaluate((point) => {
    const host = document.querySelector(".viewer-host").getBoundingClientRect();
    const at = window.cavitas.renderer().project(point);
    return [host.left + at.x, host.top + at.y];
  }, SITES[site]);
const view = (frame) => frame.evaluate(() => window.cavitas.renderer().getView());
const picked = (frame) =>
  frame.evaluate(() => ({
    sites: [...document.querySelectorAll("ol [data-site]")].map((row) => Number(row.getAttribute("data-site"))),
    rings: document.querySelectorAll(".pick-marks [data-ring]").length,
    measure: document.querySelector("[data-measure]")?.textContent ?? "",
    kind: document.querySelector("[data-measure]")?.getAttribute("data-measure") ?? "",
    nearest: document.querySelector("[data-nearest]")?.textContent ?? "",
  }));
const click = async (page, frame, site, modifiers = []) => {
  const [x, y] = await screenOf(frame, site);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(x, y);
  for (const key of modifiers) await page.keyboard.up(key);
  await page.waitForTimeout(150);
};
const same = (a, b) => a.every((value, index) => Math.abs(value - b[index]) < 1e-12);

{
  const page = await open("water");
  await click(page, page, 1);
  check("with the tab shut a click picks nothing", (await page.locator(".pick-marks").count()) === 0);

  await openTab(page, "Selection");
  check("the tab opens on a note saying how to pick", (await page.locator("text=Click an atom to pick it").count()) === 1);

  const before = await view(page);
  await click(page, page, 1);
  await click(page, page, 0, ["Shift"]);
  await click(page, page, 2, ["Shift"]);
  const three = await picked(page);
  check(
    "a click and two shift-clicks pick three atoms in order, each with a ring",
    JSON.stringify(three.sites) === "[1,0,2]" && three.rings === 3,
    JSON.stringify(three),
  );
  const measured = Number.parseFloat(three.measure);
  check(
    "three atoms measure the angle at the middle one, as numpy does",
    three.kind === "angle" && Math.abs(measured - built.angle) < 0.01,
    `${three.measure} against ${built.angle.toFixed(3)}`,
  );
  check("no click turned the scene", same(before, await view(page)));

  await page.getByRole("button", { name: /^Copy these atoms/ }).click();
  await page.waitForTimeout(200);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const lines = copied.split(/\r?\n/);
  check(
    "Copy writes each atom by index, element, kind and bonds, what they measure, and the indices",
    // The page has no title, so none is named; Python reads this water as part of the structure.
    lines[0] === "3 atoms selected, in the order picked." &&
      lines[3] === "#1 H (framework) at 6.960 6.000 6.200, fractional 0.5800 0.5000 0.5167; bonded to #0 O" &&
      lines[4] === "#0 O (framework) at 6.000 6.000 6.000, fractional 0.5000 0.5000 0.5000; bonded to #1 H, #2 H" &&
      copied.includes(`Angle #1–#0–#2: ${three.measure}`) &&
      copied.endsWith("sites = [1, 0, 2]"),
    JSON.stringify(copied),
  );
  check("the indices stand under the count, to select with one click", (await page.locator("[data-indices]").textContent()) === "sites = [1, 0, 2]");
  check(
    "the tab offers no way to move, delete or edit an atom",
    (await page.locator(".panel-pane button").allInnerTexts()).every((text) => !/move|delete|edit|remove/i.test(text)),
  );

  await click(page, page, 0, ["Shift"]);
  const two = await picked(page);
  check("a shift-click on a picked atom takes it back", JSON.stringify(two.sites) === "[1,2]" && two.kind === "distance", JSON.stringify(two));

  const [x, y] = await screenOf(page, 0);
  await page.mouse.move(x - 200, y + 150);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(x - 200 + step * 5, y + 150);
  await page.mouse.up();
  await page.waitForTimeout(150);
  check("a drag still turns the scene, and keeps what is picked", !same(before, await view(page)) && (await picked(page)).sites.length === 2);

  await page.mouse.click(600, 770);
  await page.waitForTimeout(150);
  const cleared = await picked(page);
  check("a click on empty space clears", cleared.sites.length === 0 && cleared.rings === 0, JSON.stringify(cleared));

  await click(page, page, 3);
  await click(page, page, 4, ["Shift"]);
  const neon = await picked(page);
  check(
    "two atoms either side of a face read as drawn, and through the nearest image",
    neon.measure === "9.500 Å" && neon.nearest.includes("2.500 Å"),
    JSON.stringify(neon),
  );

  const field = page.getByLabel("Find atoms");
  await field.fill("H");
  await field.press("Enter");
  await page.waitForTimeout(150);
  const found = await picked(page);
  const said = await page.locator("[data-found]").textContent();
  check("Find replaces the selection with what matches", JSON.stringify(found.sites) === "[1,2]" && said === "2 atoms", `${said} ${JSON.stringify(found)}`);
  await field.fill("within 3 of 4");
  await field.press("Enter");
  await page.waitForTimeout(150);
  check("Find measures within through the nearest image", JSON.stringify((await picked(page)).sites) === "[3,4]");
  await field.fill("Xx");
  await field.press("Enter");
  await page.waitForTimeout(150);
  const error = await page.locator("[data-found][role=alert]").textContent();
  check("Find names a word it does not know", error === '"Xx" is not an element or a word I know', error ?? "");

  await page.locator(".panel-home").click();
  await page.waitForTimeout(150);
  check("the rings go with the tab", (await page.locator(".pick-marks").count()) === 0);
  await page.close();
}

{
  const page = await open("run");
  await openTab(page, "Selection");
  await click(page, page, 3);
  await click(page, page, 4, ["Shift"]);
  const first = await picked(page);
  await page.evaluate(() => window.cavitas.setFrame(2));
  await page.waitForTimeout(1500);
  const last = await picked(page);
  check(
    "the reading follows the frame, and does not move the playhead itself",
    first.measure === "9.500 Å" && last.measure === "10.000 Å" && last.nearest.includes("2.000 Å"),
    JSON.stringify({ first, last }),
  );
  await page.close();
}

{
  // Wide enough that each pane's panel is a card beside its scene, not over all of it (`spec/panel/card-or-cover.md`).
  const page = await open("split", 1900);
  let panes = [];
  for (let attempt = 0; attempt < 100 && panes.length < 2; attempt += 1) {
    await page.waitForTimeout(100);
    panes = await loadedPanes(page);
  }
  await page.waitForTimeout(1500);
  const [left, right] = panes;
  for (const pane of [left, right]) await pane.evaluate(() => window.cavitas.setPanel(true));
  await page.waitForTimeout(300);
  await openTab(left, "Selection");
  await openTab(right, "Selection");
  await click(page, left, 3);
  await click(page, left, 4, ["Shift"]);
  const [mine, theirs] = [await picked(left), await picked(right)];
  check(
    "a pane of a split picks in its own scene, and the pane beside it keeps its own",
    JSON.stringify(mine.sites) === "[3,4]" && mine.rings === 2 && theirs.sites.length === 0 && theirs.rings === 0,
    JSON.stringify({ mine, theirs }),
  );
  await page.close();
}

check("no page raised an error", errors.length === 0, errors.join("; "));
await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
