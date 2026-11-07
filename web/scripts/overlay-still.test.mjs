/**
 * Opening or shutting a surface leaves every pane's picture where it was.
 *
 * The page's list down the left and a pane's panel on the right are overlays:
 * they stand over the scene and never move it. Only the rail, which is always
 * there, is taken out of a pane's free band. A pane that re-centred into the
 * room an open list left slid its structure right every time the list opened.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { pane as paneAt } from "./panes.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const html = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(3):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.2 * index], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name)
sys.stdout.write(cavitas.Split(band("left"), band("right")).page_html())
`,
  ],
  { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
).toString();

const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(html);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.cavitas?.panes?.every((pane) => pane?.renderer()), null, { timeout: 30_000 });
await page.waitForTimeout(1500);

const panes = [paneAt(page, 0), paneAt(page, 1)];
const views = () => Promise.all(panes.map((pane) => pane.evaluate(() => window.cavitas.renderer().getView())));
const listOpen = () => page.evaluate(() => Boolean(document.querySelector(".strip-frame-open")));
const moved = (a, b) => a.some((view, index) => view.some((value, k) => Math.abs(value - b[index][k]) > 1e-6));

const setList = async (open) => {
  if ((await listOpen()) !== open) await page.locator(".strip-toggle").click();
  await page.waitForTimeout(800);
};

await setList(false);
const shut = await views();
await setList(true);
check("opening the list moves no pane", !moved(shut, await views()));
await setList(false);
check("shutting the list moves no pane", !moved(shut, await views()));

await panes[0].evaluate(() => window.cavitas.setPanel(true));
await page.waitForTimeout(800);
check("opening a pane's panel moves no pane", !moved(shut, await views()));
await panes[0].evaluate(() => window.cavitas.setPanel(false));
await page.waitForTimeout(800);
check("shutting a pane's panel moves no pane", !moved(shut, await views()));

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
