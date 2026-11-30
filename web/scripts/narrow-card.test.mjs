/**
 * A viewer narrower than 40rem opens its panel, and its list, as the whole viewer, wherever it is drawn
 * (`viewer/narrow.ts`): here an exported page, whose viewer stands in a shadow root, in a 470 px frame of a wide page,
 * beside the same export in a 900 px frame, whose panel stays a floating card.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const folder = mkdtempSync(join(tmpdir(), "cavitas-narrow-"));
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};
execFileSync("python", ["-c", `
import sys
from pathlib import Path
from pymatgen.core import Structure
import cavitas
out = Path(sys.argv[1])
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
cavitas.View(base, cavities=()).export(out / "one")
import numpy as np
coordinates = np.stack([base.cart_coords, base.cart_coords + [0, 0, 0.2]])
cavitas.View(cavitas.Trajectory(base, coordinates), cavities=()).export(out / "set")
`, folder], { cwd: REPO, stdio: "inherit" });
writeFileSync(join(folder, "index.html"), '<!doctype html><meta charset="utf-8"><body style="margin:0;display:flex;gap:8px"><iframe id="narrow" src="one/index.html" style="border:0;width:470px;height:570px"></iframe><iframe id="wide" src="one/index.html" style="border:0;width:900px;height:570px"></iframe><iframe id="set" src="set/index.html" style="border:0;width:470px;height:570px"></iframe>');
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = createServer((request, response) => {
  const path = join(folder, decodeURIComponent(new URL(request.url, "http://x").pathname));
  if (!path.startsWith(folder) || !existsSync(path) || statSync(path).isDirectory()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  response.end(readFileSync(path));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch(gpuLaunch());
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1900, height: 600 } });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  const frame = (id) => page.frameLocator(`#${id}`);
  for (const id of ["narrow", "wide", "set"]) await frame(id).locator("#player[data-ready]").waitFor({ state: "attached", timeout: 60000 });
  const box = async (id, selector) => frame(id).locator(selector).first().evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height), getComputedStyle(element).borderTopLeftRadius];
  });
  for (const id of ["narrow", "wide"]) {
    if (!(await frame(id).locator(".panel-frame-open").count())) await frame(id).locator(".panel-toggle").click();
    await page.waitForTimeout(600);
  }
  const narrow = await box("narrow", ".panel-pane");
  const wide = await box("wide", ".panel-pane");
  check("a 470 px card opens its panel as the whole card", narrow[0] === 0 && narrow[1] === 0 && narrow[2] === 470 && narrow[3] === 570 && narrow[4] === "0px", JSON.stringify(narrow));
  check("a 900 px card keeps its panel a floating card", wide[2] < 600 && wide[0] > 0 && wide[4] !== "0px", JSON.stringify(wide));
  const listOpen = await frame("set").locator(".strip-frame-open").count();
  if (!listOpen) await frame("set").locator(".strip-controls button").first().click();
  await page.waitForTimeout(600);
  const list = await box("set", ".strip-pane");
  check("a 470 px card of a run opens its list as the whole card", list[0] === 0 && list[1] === 0 && list[2] === 470 && list[3] === 570, JSON.stringify(list));
  await page.screenshot({ path: join(process.env.SHOTS ?? folder, "narrow-card.png") });
  check("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  server.close();
  if (!process.env.SHOTS) rmSync(folder, { recursive: true, force: true });
}
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
