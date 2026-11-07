/**
 * Settings travelling between every viewer a notebook holds.
 *
 * The page is what a notebook shows: the HTML Python emits for each cell, laid
 * one after another in one document — two split cells of two panes each, one
 * lone viewer, and a fourth cell whose frame stands inside a shadow root, where
 * a walk over the document's frames cannot find it (as a host that keeps its
 * outputs apart may put it). A setting moved in one pane has to reach the pane
 * beside it, the other cells, and the hidden one.
 *
 * Then the sync mode: "style" carries how things are drawn and leaves each
 * cell's picture and its Python call alone; "all" carries every setting over
 * both; "off" carries nothing.
 */
import { chromium } from "playwright";
import { pane } from "./panes.mjs";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const cells = JSON.parse(
  execFileSync(
    "python",
    [
      "-c",
      `
import json, sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name, **style):
    frames = []
    for index in range(3):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.2 * index], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name, height=360, width="900px", **style)
cells = [
    cavitas.Split(band("a0"), band("a1"), height=360, width="900px"),
    cavitas.Split(band("b0"), band("b1"), height=360, width="900px"),
    band("c", atom_scale=0.8),
    band("d"),
]
sys.stdout.write(json.dumps([cell._repr_html_() for cell in cells] + [cells[0].page_html()]))
`,
    ],
    { cwd: REPO, maxBuffer: 256 * 1024 * 1024 },
  ).toString(),
);

// The shadow cell's markup is put in by script, since a template's contents
// never reach a shadow root on their own; its scripts are the ones the first
// cell already ran, so only its frame is needed.
const shadowFrame = cells[3].slice(0, cells[3].indexOf("</iframe>") + "</iframe>".length);
const host = resolve(REPO, "sync-all.test.html");
process.on("exit", () => rmSync(host, { force: true }));
writeFileSync(
  host,
  `<!doctype html><html><body>${cells.slice(0, 3).join("")}
<div id="shadow-host"></div>
<script>document.getElementById("shadow-host").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(shadowFrame)};</script>
</body></html>`,
  "utf-8",
);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(pathToFileURL(host).href);
await page.evaluate(() => localStorage.clear());
await page.reload();

/** Every viewer on a page, named by its scene title: a lone viewer's frame, or a split's pane. */
async function viewers(target = page) {
  const found = {};
  for (const frame of target.frames()) {
    const { split, titles } = await frame
      .evaluate(() => {
        const title = (handle) => (typeof handle?.setSettings === "function" && handle.renderer() ? handle.timeline()[0].title : null);
        const split = Array.isArray(window.cavitas?.panes);
        return { split, titles: split ? window.cavitas.panes.map(title) : [title(window.cavitas)] };
      })
      .catch(() => ({ split: false, titles: [] }));
    titles.forEach((title, index) => {
      if (title) found[title] = split ? pane(frame, index) : frame;
    });
  }
  return found;
}

let panes = {};
for (let attempt = 0; attempt < 200 && Object.keys(panes).length < 6; attempt += 1) {
  await page.waitForTimeout(150);
  panes = await viewers();
}
const names = Object.keys(panes).sort();
check("all six viewers open", names.length === 6, names.join(" "));
await page.waitForTimeout(800);

const read = (name, key) => panes[name].evaluate((key) => window.cavitas.settings()[key], key);
const set = (name, patch) => panes[name].evaluate((patch) => window.cavitas.setSettings(patch), patch);

async function reached(key, value, except) {
  const started = Date.now();
  let missing = [];
  while (Date.now() - started < 4000) {
    missing = [];
    for (const name of names) {
      if (name === except) continue;
      if (JSON.stringify(await read(name, key)) !== JSON.stringify(value)) missing.push(name);
    }
    if (!missing.length) return [];
    await page.waitForTimeout(100);
  }
  return missing;
}

const title = (name) => names.find((entry) => entry.startsWith(name)) ?? name;
const [a0, a1, b0, b1, c] = ["a0", "a1", "b0", "b1", "c"].map(title);

let missing = await reached("syncSettings", "style");
check("every viewer opens sharing style", !missing.length, missing.join(" "));

await set(a0, { cavityOpacity: 0.41 });
missing = await reached("cavityOpacity", 0.41, a0);
check("a style setting moved in one pane reaches every other viewer", !missing.length, `missing: ${missing.join(" ")}`);

await set(b0, { atomScale: 0.66 });
missing = (await reached("atomScale", 0.66, b0)).filter((name) => name !== c);
check("a style setting reaches every viewer that did not name it in Python", !missing.length, `missing: ${missing.join(" ")}`);
check("and a cell that named it in Python keeps its own", (await read(c, "atomScale")) === 0.8);

await set(a0, { showPolyhedra: true });
await page.waitForTimeout(1200);
check("a figure setting stays in its own viewer while sharing style", (await read(a1, "showPolyhedra")) === false);

await set(a1, { syncSettings: "all" });
missing = await reached("syncSettings", "all", a1);
check("switching to all switches every viewer", !missing.length, `missing: ${missing.join(" ")}`);
missing = await reached("showPolyhedra", false, a0);
check("switching to all pushes the switching viewer's whole set", !missing.length && (await read(a0, "showPolyhedra")) === false, `missing: ${missing.join(" ")}`);
missing = await reached("atomScale", 0.66);
check("including over a value a cell named in Python", !missing.length, `missing: ${missing.join(" ")}`);

await set(b0, { showPolyhedra: true, spin: false, showTitle: false });
missing = await reached("showPolyhedra", true, b0);
check("while all, a figure setting moved anywhere reaches every viewer", !missing.length, `missing: ${missing.join(" ")}`);
missing = await reached("showTitle", false, b0);
check("and so does the title switch", !missing.length, `missing: ${missing.join(" ")}`);

await set(c, { panelWidth: 300 });
await page.waitForTimeout(1200);
check("the panel's own width never travels", (await read(a0, "panelWidth")) !== 300);

await set(c, { syncSettings: "style" });
missing = await reached("syncSettings", "style", c);
check("leaving all leaves it everywhere", !missing.length, `missing: ${missing.join(" ")}`);
check("and every viewer keeps the picture it shows", (await read(a0, "showPolyhedra")) === true);
await set(a0, { showPolyhedra: false });
await page.waitForTimeout(1200);
check("after which a figure setting stays in its own viewer again", (await read(b0, "showPolyhedra")) === true);

await set(a0, { syncSettings: "off" });
await page.waitForTimeout(600);
await set(a0, { cavityOpacity: 0.12 });
await page.waitForTimeout(1200);
check("with sharing off a style setting stays where it was moved", (await read(b0, "cavityOpacity")) !== 0.12);

// The header's link button is the same switch, pressed by hand.
await panes[b0].evaluate(() => window.cavitas.setPanel(true));
const button = panes[b0].locator("button.panel-sync-all");
await button.waitFor({ state: "visible" });
check("the header's button reads as off while style is shared", (await button.getAttribute("aria-pressed")) === "false");
await button.click();
missing = await reached("syncSettings", "all");
check("pressing it shares every setting in every viewer", !missing.length, `missing: ${missing.join(" ")}`);
check("and it reads as on", (await button.getAttribute("aria-pressed")) === "true");
await set(b1, { showPolyhedra: true, atomScale: 0.55 });
missing = await reached("showPolyhedra", true, b1);
check("a figure setting moved by hand then reaches every viewer", !missing.length, `missing: ${missing.join(" ")}`);

// A link is the state of the viewers open when it was made, not a switch the device keeps (user, 2026-10-29: "Linked
// panel share same setting, offlink stay as they are ... link is a switch, it should be a state instead"): a viewer
// opened afterwards opens unlinked, on what its own Python call named.
await page.waitForTimeout(800);
await page.reload();
panes = {};
for (let attempt = 0; attempt < 200 && Object.keys(panes).length < 6; attempt += 1) {
  await page.waitForTimeout(150);
  panes = await viewers();
}
await page.waitForTimeout(800);
const reopened = await Promise.all(names.map(async (name) => [name, await read(name, "syncSettings"), await read(name, "showPolyhedra"), await read(name, "atomScale")]));
check(
  "a viewer opened after a link opens unlinked, on its own Python values",
  // The live style a device remembers still opens (`atomScale`); the link and the figure keys it forced do not, and a
  // value Python named holds.
  reopened.every(([name, sync, polyhedra, scale]) => sync === "style" && polyhedra === false && (name !== "c" || scale === 0.8)),
  JSON.stringify(reopened),
);
await panes[a0].evaluate(() => window.cavitas.setPanel(true));
await panes[a0].locator("button.panel-sync-all").click();
missing = await reached("syncSettings", "all");
check("linking again links every open viewer", !missing.length, `missing: ${missing.join(" ")}`);
await panes[a0].locator("button.panel-sync-all").click();
missing = await reached("syncSettings", "style");
check("pressing it again goes back to sharing style everywhere", !missing.length, `missing: ${missing.join(" ")}`);

// A split page served on its own origin, where each pane reaches storage
// itself and nothing relays: the panes still hear each other.
const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(cells[4]);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const served = await context.newPage();
served.on("pageerror", (error) => errors.push(String(error)));
await served.goto(`http://127.0.0.1:${server.address().port}/`);
let servedPanes = [];
for (let attempt = 0; attempt < 200 && servedPanes.length < 2; attempt += 1) {
  await served.waitForTimeout(150);
  servedPanes = Object.values(await viewers(served));
}
await served.waitForTimeout(800);
await servedPanes[0].evaluate(() => window.cavitas.setSettings({ cavityOpacity: 0.33 }));
let heard = false;
for (let attempt = 0; attempt < 40 && !heard; attempt += 1) {
  await served.waitForTimeout(100);
  heard = (await servedPanes[1].evaluate(() => window.cavitas.settings().cavityOpacity)) === 0.33;
}
check("on a served split page a pane hears the pane beside it", heard);
server.close();

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
const failed = checks.filter((passed) => !passed).length;
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
