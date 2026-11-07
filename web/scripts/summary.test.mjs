/**
 * The Summary tab in a real browser.
 *
 * Pages are built by the Python package itself: a short run of a cell carrying
 * an energy, forces and stress on every frame, and the same cell carrying
 * nothing. Checked: the tile stands on home; the formula, the atom count and
 * the element table are the cell's; the cell's parameters, volume and density
 * are the stored lattice's; the energy and the stress tensor are the frame on
 * screen's and follow a step of the playhead; a cell with no values says how
 * to give it some; the copy carries the table.
 *
 * Usage: node scripts/summary.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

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
import json, sys
import numpy as np
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
frames = [base.copy() for _ in range(3)]
run = cavitas.View(frames, cavities=False, properties={
    "energy": [-512.25, -512.5, -511.75],
    "forces": [np.full((len(base), 3), 0.1 * (index + 1)) for index in range(3)],
    "stress": [[1.0 + index, 2.0, 3.0, 0.25, -0.5, 0.75] for index in range(3)],
})
plain = cavitas.View(base, cavities=False)
counts = {}
for site in base:
    counts[site.specie.symbol] = counts.get(site.specie.symbol, 0) + 1
sys.stdout.write(json.dumps({
    "pages": {"run": run.page_html(), "plain": plain.page_html()},
    "atoms": len(base), "counts": counts,
    "volume": base.lattice.volume, "density": float(base.density), "a": base.lattice.a,
}))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
  ).toString(),
);

const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(built.pages[request.url.slice(1)] ?? "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const errors = [];
const open = async (name) => {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name}: ${error}`));
  await page.goto(url(name));
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  return page;
};
const openSummary = async (page) => {
  await page.locator('nav[aria-label="Panel sections"] button:has-text("Summary")').click();
  await page.waitForTimeout(300);
};
const read = (page) =>
  page.evaluate(() => ({
    atoms: document.querySelector('[data-summary="atoms"]')?.textContent ?? "",
    rows: Object.fromEntries(
      [...document.querySelectorAll('[data-summary="composition"] tbody tr')].map((row) => [
        row.dataset.element,
        Number(row.querySelector("td").textContent),
      ]),
    ),
    a: document.querySelector('[data-cell="a"]')?.textContent ?? "",
    values: Object.fromEntries([...document.querySelectorAll("dd[data-summary]")].map((cell) => [cell.dataset.summary, cell.textContent])),
    stress: Object.fromEntries([...document.querySelectorAll("[data-component]")].map((cell) => [cell.dataset.component, cell.textContent])),
    text: document.querySelector(".panel-pane")?.textContent ?? "",
  }));
const number = (text) => Number((text ?? "").replace("−", "-").split(" ")[0]);

{
  const page = await open("run");
  const tiles = await page.locator('nav[aria-label="Panel sections"] button').allInnerTexts();
  check("the Summary tile stands on home", tiles.some((text) => text.includes("Summary")), tiles.join(" "));
  await openSummary(page);
  const shown = await read(page);
  check("the atom count is the cell's", shown.atoms.startsWith(`${built.atoms} atoms`), shown.atoms);
  check("the element table counts each element", JSON.stringify(shown.rows) === JSON.stringify(Object.fromEntries(Object.keys(shown.rows).map((symbol) => [symbol, built.counts[symbol]]))) && Object.keys(shown.rows).length === Object.keys(built.counts).length, JSON.stringify(shown.rows));
  check("a is the lattice's", Math.abs(Number(shown.a.replace(/^a/, "")) - built.a) < 1e-3, shown.a);
  check("the volume is the lattice's", Math.abs(number(shown.values.volume) - built.volume) < 0.01, shown.values.volume);
  check("the density is pymatgen's", Math.abs(number(shown.values.density) - built.density) < 1e-3, `${shown.values.density} vs ${built.density}`);
  check("the energy is frame 0's", number(shown.values.energy) === -512.25, shown.values.energy);
  check("the energy per atom divides by the atoms", Math.abs(number(shown.values.energyPerAtom) + 512.25 / built.atoms) < 1e-4, shown.values.energyPerAtom);
  check("the stress tensor is the Voigt components in place", shown.stress.xx === "1.000" && shown.stress.yy === "2.000" && shown.stress.zz === "3.000" && shown.stress.xy === "0.750" && shown.stress.yx === "0.750" && shown.stress.xz === "−0.500" && shown.stress.yz === "0.250", JSON.stringify(shown.stress));
  check("the pressure is minus a third of the trace", Math.abs(number(shown.values.pressure) + 2) < 1e-3, shown.values.pressure);

  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(800);
  const next = await read(page);
  check("a step of the playhead moves the energy to frame 1's", number(next.values.energy) === -512.5, next.values.energy);
  check("and the stress with it", next.stress.xx === "2.000", next.stress.xx);
  check("and says it from the first frame", number(next.values.energyRelative) === -0.25, next.values.energyRelative);

  await page.locator('button[aria-label="Copy this summary"]').first().click();
  await page.waitForTimeout(300);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check("the copy carries the formula, the table and the frame's energy", copied.startsWith("formula  ") && copied.includes("element  count") && copied.includes("energy   -512.500000 eV"), copied.split("\n")[0]);
  await page.close();
}

{
  const page = await open("plain");
  await openSummary(page);
  const shown = await read(page);
  check("a cell with no values still gives its composition and cell", Object.keys(shown.rows).length > 0 && shown.values.volume !== undefined);
  check("and says how to give it energy and stress", shown.text.includes("carries no energy") && shown.text.includes("properties="));
  check("and draws no stress", Object.keys(shown.stress).length === 0);
  await page.close();
}

check("no page errors", errors.length === 0, errors.join("; "));
await browser.close();
server.close();
if (checks.some((passed) => !passed)) process.exit(1);
