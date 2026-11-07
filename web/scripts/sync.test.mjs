/**
 * Three panes of one band, played: every pane stands where the others do in
 * every frame.
 *
 * Each pane reads the page's motion on its own animation frames. On a served
 * page it reads the page's own frame time, which is one number for every pane,
 * so the three stand exactly together. A notebook's sandboxed pane cannot read
 * the page and reads its own clock, which each document coarsens from its own
 * origin; there the panes stand within a small fraction of a step's motion,
 * and this says how far.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { loadedPanes, shellOf } from "./panes.mjs";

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
from pymatgen.core import Structure
import cavitas
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def band(name):
    frames = []
    for index in range(8):
        frame = base.copy()
        frame.translate_sites(range(len(frame)), [0, 0, 0.5 * index / 8], frac_coords=False)
        frames.append((frame, {"locator": f"{index:02d}", "image": index}))
    return cavitas.View(frames, query=f"{name} band", sort="image", title=name)
def split():
    return cavitas.Split(band("a"), band("b"), band("c"))
json.dump({"served": split().page_html(), "notebook": split()._repr_html_()}, sys.stdout)
`,
    ],
    { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
  ).toString(),
);

const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(built.served);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const notebook = join(mkdtempSync(join(tmpdir(), "cavitas-sync-")), "notebook.html");
writeFileSync(notebook, `<!doctype html><html><head><meta charset="utf-8"></head><body>${built.notebook}</body></html>`);

const browser = await chromium.launch();

/** How far apart the panes stand in the frames all three drew, while the page plays for four seconds. */
async function played(url) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await page.goto(url);
  await page.waitForTimeout(3000);
  const shell = await shellOf(page);
  const panes = await loadedPanes(shell);
  // Read after every animation frame's callbacks have run, so each sample is
  // the picture that frame drew; keyed by the frame's time on the shared clock.
  for (const frame of panes) {
    await frame.evaluate(() => {
      window.__stood = [];
      const tick = (time) => {
        const at = performance.timeOrigin + time;
        setTimeout(() => {
          const points = window.cavitas.points();
          if (points.length) window.__stood.push([at, points[0][2]]);
        }, 0);
        if (window.__stood.length < 400) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  await shell.locator(".strip-toggle").focus();
  await page.keyboard.press(" ");
  await page.waitForTimeout(4000);
  await page.keyboard.press(" ");
  const records = await Promise.all(panes.map((frame) => frame.evaluate(() => window.__stood)));
  await page.close();
  let common = 0;
  let apart = 0;
  let worst = 0;
  for (const [time, height] of records[0] ?? []) {
    const others = records.slice(1).map((record) => record.find(([at]) => Math.abs(at - time) < 2));
    if (others.some((other) => !other)) continue;
    common += 1;
    const distance = Math.max(...others.map((other) => Math.abs(other[1] - height)));
    if (distance > 1e-6) apart += 1;
    worst = Math.max(worst, distance);
  }
  return { panes: panes.length, common, apart, worst };
}

const served = await played(`http://127.0.0.1:${server.address().port}/`);
check(
  "served, three panes of one band stand together in every frame while it plays",
  served.panes === 3 && served.common > 20 && served.apart === 0,
  `${served.apart} of ${served.common} frames apart`,
);
const sandboxed = await played(pathToFileURL(notebook).href);
check(
  "in a notebook's sandbox they stand within a thousandth of an angstrom",
  sandboxed.panes === 3 && sandboxed.common > 20 && sandboxed.worst < 1e-3,
  `${sandboxed.apart} of ${sandboxed.common} frames apart, worst ${sandboxed.worst.toFixed(5)} A of a 0.0625 A step`,
);

await browser.close();
server.close();
process.exit(checks.every(Boolean) ? 0 : 1);
