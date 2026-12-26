/**
 * The Properties tab in a real browser.
 *
 * Pages are built by the Python package itself: a band carrying an energy and
 * a reaction coordinate, one structure carrying energy, forces and stress, one
 * carrying nothing, and a split of two bands. Checked: the tile stands only
 * where there is something to show; the curve is drawn; its marker follows a
 * frame chosen elsewhere and rides between frames while the band plays; a
 * click and a drag on the curve choose a frame; one structure is a table; the
 * ink follows the background; and a drag on one pane's curve moves every pane.
 *
 * Usage: node scripts/properties.test.mjs
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { loadedPanes, shellOf } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const pages = JSON.parse(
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
def band(count, title):
    frames = []
    for index in range(count):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.6 * index / count], frac_coords=False)
        frames.append(frame)
    energy = [-500 + 0.8 * np.sin(np.pi * index / (count - 1)) for index in range(count)]
    x = [0.3 * index + 0.05 * index * index for index in range(count)]
    return cavitas.View(frames, title=title, properties={"energy": energy, "x": x, "x_label": "Reaction coordinate"})
one = cavitas.View(base, cavities=False, properties={
    "energy": [-512.25], "forces": [np.full((len(base), 3), 0.1)], "stress": [[1.0, 2.0, 3.0, 0.0, 0.0, 0.5]],
})
plain = cavitas.View(base, cavities=False)
split = cavitas.Split(band(7, "left"), band(7, "right"))
sys.stdout.write(json.dumps({
    "band": band(7, "band").page_html(), "one": one.page_html(),
    "plain": plain.page_html(), "split": split.page_html(),
    "notebook": "<!doctype html><html><body style='margin:0'>" + split._repr_html_() + "</body></html>",
}))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
  ).toString(),
);

const server = createServer((request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(pages[request.url.slice(1)] ?? "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;

const browser = await chromium.launch({ args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const errors = [];
const open = async (name, width = 1360) => {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  page.on("pageerror", (error) => errors.push(`${name}: ${error}`));
  await page.goto(url(name));
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(1500);
  return page;
};
const tiles = (frame) => frame.locator('nav[aria-label="Panel sections"] button').allInnerTexts();
const openTab = async (frame, title) => {
  const home = frame.locator(".panel-home");
  if (await home.isVisible()) await home.click();
  await frame.locator(`nav[aria-label="Panel sections"] button:has-text("${title}")`).click();
  await frame.waitForTimeout(300);
};

// Where the marker stands and where each frame's knot is, in the plot's pixels.
const plotState = (frame) =>
  frame.evaluate(() => {
    const svg = document.querySelector(".property-plot");
    if (!svg) return null;
    const marker = svg.querySelector('circle[r="4.5"]');
    const [x, y] = (marker.getAttribute("transform") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [NaN, NaN];
    const knots = [...svg.querySelectorAll('circle[r="2"]')].map((knot) => [Number(knot.getAttribute("cx")), Number(knot.getAttribute("cy"))]);
    const box = svg.getBoundingClientRect();
    const rail = document.querySelector(".frame-rail");
    return {
      marker: [x, y],
      knots,
      box: { left: box.left, top: box.top },
      path: svg.querySelector("path")?.getAttribute("d") ?? "",
      stroke: getComputedStyle(svg.querySelector("path")).stroke,
      frame: rail ? Number(rail.getAttribute("aria-valuenow")) - 1 : null,
    };
  });
const near = (a, b, tolerance = 0.75) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;

{
  const plain = await open("plain");
  check("a scene that carries no properties still has the Properties tile", (await tiles(plain)).some((text) => text.includes("Properties")));
  await openTab(plain, "Properties");
  const says = await plain.evaluate(() => document.querySelector(".panel-body, [data-panel]")?.textContent ?? document.body.textContent);
  check("and its page says what it reads and how to give it values", says.includes("carry no energy") && says.includes("properties="));
  await plain.close();
}

{
  const one = await open("one");
  check("a scene that carries properties has the tile", (await tiles(one)).some((text) => text.includes("Properties")));
  await openTab(one, "Properties");
  const table = await one.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll("dd[data-property]")].map((cell) => [cell.dataset.property, cell.textContent])),
  );
  check(
    "one structure is a table of its values",
    !(await one.locator(".property-plot").count()) && table.energy?.startsWith("-512.2500") && table.fmax?.startsWith("0.173") &&
      table.pressure?.startsWith("-2.000") && table["stress.xy"]?.startsWith("0.500"),
    JSON.stringify(table),
  );
  await one.close();
}

{
  const band = await open("band");
  await openTab(band, "Properties");
  let state = await plotState(band);
  check("the band's curve is drawn through its seven frames", state && state.knots.length === 7 && /C/.test(state.path), state?.path.slice(0, 60));
  check("the marker opens on the first frame", state && near(state.marker, state.knots[0]), JSON.stringify(state?.marker));

  await band.evaluate(() => window.cavitas.setFrame(4));
  await band.waitForTimeout(1000);
  state = await plotState(band);
  check("a frame chosen elsewhere moves the marker onto its knot", near(state.marker, state.knots[4]), JSON.stringify([state.marker, state.knots[4]]));

  await band.evaluate(() => window.cavitas.setFrame(0));
  await band.waitForTimeout(1000);
  await band.evaluate(() => window.cavitas.setSettings({ transitionDuration: 1500 }));
  await band.mouse.click(700, 400);
  await band.keyboard.press(" ");
  const samples = [];
  for (let sample = 0; sample < 12; sample += 1) {
    await band.waitForTimeout(90);
    samples.push((await plotState(band)).marker);
  }
  await band.keyboard.press(" ");
  const between = samples.filter((point) => !state.knots.some((knot) => near(point, knot, 1.5)));
  const moved = new Set(samples.map((point) => point[0].toFixed(1))).size;
  check("while the band plays the marker rides between knots", moved > 4 && between.length > 2, `${moved} positions, ${between.length} between knots`);
  await band.evaluate(() => window.cavitas.setSettings({ transitionDuration: 600 }));
  await band.evaluate(() => window.cavitas.setFrame(0));
  await band.waitForTimeout(1000);

  state = await plotState(band);
  const at = (knot) => [state.box.left + state.knots[knot][0], state.box.top + state.knots[knot][1]];
  await band.mouse.click(at(3)[0] + 2, at(3)[1]);
  await band.waitForTimeout(1000);
  let after = await plotState(band);
  check("a click on the curve seeks to the nearest frame", after.frame === 3 && near(after.marker, after.knots[3]), JSON.stringify({ frame: after.frame, marker: after.marker }));

  await band.mouse.move(...at(1));
  await band.mouse.down();
  const middle = [(at(4)[0] * 0.7 + at(5)[0] * 0.3), at(4)[1]];
  for (let step = 1; step <= 8; step += 1) {
    await band.mouse.move(at(1)[0] + ((middle[0] - at(1)[0]) * step) / 8, middle[1]);
  }
  await band.waitForTimeout(100);
  const held = await plotState(band);
  await band.mouse.up();
  await band.waitForTimeout(1200);
  after = await plotState(band);
  check(
    "a drag holds the marker under the hand, and letting go settles on the nearest frame",
    Math.abs(held.box.left + held.marker[0] - middle[0]) < 1.5 && after.frame === 4 && near(after.marker, after.knots[4]),
    JSON.stringify({ held: held.marker, frame: after.frame }),
  );

  const light = (await plotState(band)).stroke;
  await band.evaluate(() => window.cavitas.setSettings({ background: "#181818" }));
  await band.waitForTimeout(300);
  const dark = (await plotState(band)).stroke;
  const level = (rgb) => (rgb.match(/\d+/g) ?? []).slice(0, 3).map(Number).reduce((sum, value) => sum + value, 0);
  check("the curve's ink follows the background", level(light) < 200 && level(dark) > 500, `${light} -> ${dark}`);
  await band.close();
}

{
  // Wide enough that each pane's panel is a card, the same width in both (`spec/panel/card-or-cover.md`).
  const split = await open("split", 1900);
  let panes = [];
  for (let attempt = 0; attempt < 100 && panes.length < 2; attempt += 1) {
    await split.waitForTimeout(100);
    panes = await loadedPanes(split);
  }
  await split.waitForTimeout(1500);
  const [left, right] = panes;
  for (const pane of [left, right]) await pane.evaluate(() => window.cavitas.setPanel(true));
  await split.waitForTimeout(300);
  await openTab(left, "Properties");
  await openTab(right, "Properties");
  const state = await plotState(left);
  const point = (knot) => [state.box.left + state.knots[knot][0], state.box.top + state.knots[knot][1]];
  await split.mouse.move(...point(1));
  await split.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await split.mouse.move(point(1)[0] + ((point(5)[0] - point(1)[0]) * step) / 6, point(5)[1]);
  }
  const heldLeft = await plotState(left);
  const heldRight = await plotState(right);
  await split.mouse.up();
  await split.waitForTimeout(1200);
  const [endLeft, endRight] = [await plotState(left), await plotState(right)];
  const pageFrame = await split.evaluate(() => Number(document.querySelector(".frame-rail")?.getAttribute("aria-valuenow")) - 1);
  check(
    "a drag on one pane's curve moves every pane, and both settle on the frame under the hand",
    near(heldLeft.marker, heldRight.marker, 1) && pageFrame === 5 && near(endLeft.marker, endLeft.knots[5]) && near(endRight.marker, endRight.knots[5]),
    JSON.stringify({ held: [heldLeft.marker, heldRight.marker], pageFrame }),
  );
  await split.close();
}

// In a notebook each pane's plot is its own, as on a served page: its marker
// is drawn by the pane, and a hand on it moves the page's playhead.
{
  const page = await browser.newPage({ viewport: { width: 1900, height: 800 } });
  page.on("pageerror", (error) => errors.push(`notebook: ${error}`));
  await page.goto(url("notebook"));
  let shell = null;
  let panes = [];
  for (let attempt = 0; attempt < 200 && panes.length < 2; attempt += 1) {
    await page.waitForTimeout(150);
    shell = await shellOf(page);
    panes = await loadedPanes(shell);
  }
  await page.waitForTimeout(2000);
  for (const pane of panes) await pane.evaluate(() => window.cavitas.setPanel(true));
  await page.waitForTimeout(300);
  for (const pane of panes) await openTab(pane, "Properties");
  await page.waitForTimeout(900);
  const shown = await Promise.all(
    panes.map((pane) =>
      pane.evaluate(() => {
        const marker = document.querySelector('.property-plot circle[r="4.5"]');
        return Boolean(marker) && marker.getAttribute("opacity") !== "0";
      }),
    ),
  );
  check("in a notebook each pane draws its own plot marker", shown.every(Boolean), JSON.stringify(shown));

  const shellBox = (await (await shell.frameElement()).boundingBox()) ?? { x: 0, y: 0 };
  const state = await plotState(panes[0]);
  const point = (knot) => [shellBox.x + state.box.left + state.knots[knot][0], shellBox.y + state.box.top + state.knots[knot][1]];
  const markers = async () => [(await plotState(panes[0])).marker, (await plotState(panes[1])).marker];
  await page.mouse.move(...point(1));
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(point(1)[0] + ((point(5)[0] - point(1)[0]) * step) / 6, point(5)[1]);
  }
  const held = await markers();
  const underHand = point(5)[0] - shellBox.x - state.box.left;
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const landed = await shell.evaluate(() => Number(document.querySelector(".frame-rail")?.getAttribute("aria-valuenow")) - 1);
  const settled = await markers();
  check(
    "a drag on a notebook pane's plot moves the page's playhead, both markers under the hand, and both settle on the frame under it",
    Math.abs(held[0][0] - underHand) < 2 && Math.abs(held[0][0] - held[1][0]) < 1 && landed === 5 &&
      Math.abs(settled[0][0] - state.knots[5][0]) < 1.5,
    JSON.stringify({ held, underHand, landed, settled, knot: state.knots[5] }),
  );

  await panes[0].evaluate(() => window.cavitas.setPanel(false));
  await page.waitForTimeout(600);
  const stray = await panes[0].evaluate(() => {
    const plot = document.querySelector(".property-plot");
    if (!plot) return false;
    const box = plot.querySelector('circle[r="4.5"]').getBoundingClientRect();
    const seen = window.document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return plot.contains(seen) || [plot, ...plot.querySelectorAll("*")].some((part) => getComputedStyle(part).visibility !== "hidden");
  });
  check("a pane whose panel is closed shows nothing of its plot, over itself or the pane beside it", !stray);
  await page.close();
}

check("no page raised an error", errors.length === 0, errors.join(" | "));
await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
