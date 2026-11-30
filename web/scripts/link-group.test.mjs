/**
 * Separate pages in one link group, in a real browser (`spec/split/link-groups.md`).
 *
 * Four exported views of one group stand in four iframes of one page beside the group's control page. A turn, a pan and
 * a zoom made in one view move the other three; play on the control page plays all four, and a view with fewer frames
 * holds its last; freeing rotation on the control page lets a turn stay in its own view; a fifth view opened later
 * opens on the group's frame and turn; a view of another scope is not moved.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const REPO = resolve(import.meta.dirname, "../..");
const folder = mkdtempSync(join(tmpdir(), "cavitas-link-group-"));
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

execFileSync("python", ["-c", `
import sys
from pathlib import Path
import numpy as np
from pymatgen.core import Structure
import cavitas
out = Path(sys.argv[1])
(out / "player").mkdir()
base = Structure.from_file("tests/data/Al_0co2_empty.cif")
def run(count, reach):
    coordinates = np.stack([base.cart_coords + [0, 0, reach * index / count] for index in range(count)])
    return cavitas.Trajectory(base, coordinates)
for name, count, scope in (("v0", 5, None), ("v1", 5, None), ("v2", 3, None), ("v3", 5, None), ("v4", 5, None), ("other", 5, "elsewhere")):
    cavitas.View(run(count, 0.5), cavities=(), link_group="board", link_scope=scope, chrome_on_hover=name != "v1").export(out / name, player=out / "player")
cavitas.Controls("board").export(out / "controls", player=out / "player")
`, folder], { cwd: REPO, stdio: "inherit" });

const frames = [0, 1, 2, 3].map((index) => `<iframe id="v${index}" src="v${index}/index.html"></iframe>`).join("");
writeFileSync(join(folder, "index.html"), `<!doctype html><meta charset="utf-8"><style>body{margin:0;display:grid;grid-template-columns:repeat(3,400px);grid-auto-rows:320px;gap:4px}iframe{border:0;width:400px;height:320px}</style>${frames}<iframe id="controls" src="controls/index.html"></iframe>`);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const server = createServer((request, response) => {
  const path = join(folder, decodeURIComponent(new URL(request.url, "http://x").pathname));
  if (!path.startsWith(folder) || !existsSync(path) || statSync(path).isDirectory()) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  response.end(readFileSync(path));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch(gpuLaunch());
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1220, height: 660 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${origin}/index.html`);
  const frameOf = (id) => page.frame({ url: (url) => url.pathname === `/${id}/index.html` });
  const ready = async (id) => {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const frame = frameOf(id);
      const up = frame && await frame.evaluate(() => document.querySelector("#player")?.hasAttribute("data-ready") && (!window.cavitas || Boolean(window.cavitas.renderer?.()))).catch(() => false);
      if (up) return frame;
      await page.waitForTimeout(200);
    }
    throw new Error(`${id} never came up`);
  };
  const views = [];
  for (const id of ["v0", "v1", "v2", "v3"]) views.push(await ready(id));
  const controls = await ready("controls");
  await page.waitForTimeout(800);

  const viewOf = (frame) => frame.evaluate(() => window.cavitas.renderer().getView());
  const frameAt = (frame) => frame.evaluate(() => document.querySelector("#player").handle.snapshot().frame);
  const turnOf = async (frame) => (await viewOf(frame)).slice(4, 8);
  const close = (a, b, tolerance = 1e-3) => a.every((value, index) => Math.abs(value - b[index]) < tolerance || Math.abs(value + b[index]) < tolerance);
  const drag = async (id, dx, dy, button = "left") => {
    const box = await page.locator(`#${id}`).boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    for (let step = 1; step <= 12; step += 1) {
      await page.mouse.move(x + (dx * step) / 12, y + (dy * step) / 12);
      await page.waitForTimeout(16);
    }
    await page.mouse.up({ button });
    await page.waitForTimeout(400);
  };

  const before = await Promise.all(views.map(viewOf));
  await drag("v0", 120, 40);
  const turned = await Promise.all(views.map(turnOf));
  check("a turn in one view turns the other three", !close(before[0].slice(4, 8), turned[0]) && turned.every((turn) => close(turn, turned[0])), JSON.stringify(turned.map((turn) => turn.map((value) => value.toFixed(3)))));

  // Real time: every turn the hand makes in one view is drawn by the others in the same painted frame, as a split's panes.
  await Promise.all(views.map((frame) => frame.evaluate(() => {
    window.__trace = [];
    const tick = () => {
      const view = window.cavitas.renderer().getView();
      window.__trace.push([performance.timeOrigin + performance.now(), view[4], view[5], view[6], view[7]]);
      window.__traceFrame = requestAnimationFrame(tick);
    };
    tick();
  })));
  await drag("v0", 160, -60);
  const traces = await Promise.all(views.map((frame) => frame.evaluate(() => { cancelAnimationFrame(window.__traceFrame); return window.__trace; })));
  const same = (a, b) => [1, 2, 3, 4].every((k) => Math.abs(a[k] - b[k]) < 1e-5) || [1, 2, 3, 4].every((k) => Math.abs(a[k] + b[k]) < 1e-5);
  const lags = [];
  let missed = 0;
  traces[0].forEach((sample, index) => {
    if (index === 0 || same(sample, traces[0][index - 1])) return;
    for (const follower of traces.slice(1)) {
      const met = follower.find((other) => other[0] >= sample[0] - 1 && same(other, sample));
      if (met) lags.push(met[0] - sample[0]);
      else missed += 1;
    }
  });
  lags.sort((a, b) => a - b);
  const frame = traces[0].length > 1 ? (traces[0].at(-1)[0] - traces[0][0][0]) / (traces[0].length - 1) : 16.7;
  check("every turn of a drag is drawn by the other views in the same frame", lags.length > 20 && missed <= lags.length * 0.05 && lags[Math.floor(lags.length * 0.95)] <= frame * 0.5,
    `${lags.length} turns followed, ${missed} missed; lag median ${lags[lags.length >> 1]?.toFixed(1)} ms, 95th ${lags[Math.floor(lags.length * 0.95)]?.toFixed(1)} ms, max ${lags.at(-1)?.toFixed(1)} ms; a frame ${frame.toFixed(1)} ms`);

  // Controls on hover, the default: a view's buttons fade out with the pointer elsewhere and back over it; v1 keeps them shown (chrome_on_hover=False).
  const buttons = (id) => frameOf(id).evaluate(() => getComputedStyle(document.querySelector("#player").shadowRoot?.querySelector(".strip-controls") ?? document.querySelector(".strip-controls")).display);
  await page.mouse.move(5, 655);
  await page.waitForTimeout(900);
  const away = [await buttons("v3"), await buttons("v1")];
  const v3box = await page.locator("#v3").boundingBox();
  await page.mouse.move(v3box.x + v3box.width / 2, v3box.y + v3box.height / 2);
  await page.waitForTimeout(500);
  const over = await buttons("v3");
  check("controls on hover are gone away from the view and back over it, and only in that view", away[0] === "none" && over !== "none" && away[1] !== "none", JSON.stringify({ away, over }));

  const settledA = await Promise.all(views.map(viewOf));
  await page.waitForTimeout(600);
  const settledB = await Promise.all(views.map(viewOf));
  check("no view sends back a view it was told", settledA.every((view, index) => close(view, settledB[index], 1e-9)));

  const panBefore = await Promise.all(views.map(viewOf));
  await drag("v1", 60, 30, "right");
  const panAfter = await Promise.all(views.map(viewOf));
  const panned = panAfter.map((view, index) => Math.hypot(view[0] - panBefore[index][0], view[1] - panBefore[index][1], view[2] - panBefore[index][2]));
  check("a pan in one view pans the other three", panned.every((moved) => moved > 1e-3), JSON.stringify(panned.map((value) => value.toFixed(3))));

  const zoomBefore = await Promise.all(views.map(viewOf));
  const box = await page.locator("#v2").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -400);
  await page.keyboard.up("Control");
  await page.waitForTimeout(600);
  const zoomAfter = await Promise.all(views.map(viewOf));
  const zoomed = zoomAfter.map((view, index) => Math.abs(view[3] - zoomBefore[index][3]));
  check("a zoom in one view zooms the other three", zoomed.every((moved) => moved > 1e-3), JSON.stringify(zoomed.map((value) => value.toFixed(3))));

  await controls.getByRole("button", { name: "Play" }).click();
  const seen = views.map(() => new Set());
  for (let sample = 0; sample < 20; sample += 1) {
    const at = await Promise.all(views.map(frameAt));
    at.forEach((frame, index) => seen[index].add(frame));
    await page.waitForTimeout(100);
  }
  check("play on the control page plays every view", seen.every((frames) => frames.size >= 2), JSON.stringify(seen.map((frames) => [...frames])));
  check("the short view never shows a frame it lacks", [...seen[2]].every((frame) => frame <= 2));
  await controls.getByRole("button", { name: "Pause" }).click();
  await page.waitForTimeout(300);
  const paused = await Promise.all(views.map(frameAt));
  await page.waitForTimeout(500);
  check("pause on the control page stops every view", (await Promise.all(views.map(frameAt))).every((frame, index) => frame === paused[index]), JSON.stringify(paused));

  await controls.evaluate(() => window.cavitasGroup.hand.step(4));
  await page.waitForTimeout(700);
  const stepped = await Promise.all(views.map(frameAt));
  check("a step stands every view on the frame, the short one on its last", stepped.join() === "4,4,2,4", JSON.stringify(stepped));
  check("the control page shows the frame and the frame count", (await controls.evaluate(() => [document.querySelector("[data-frame]").dataset.frame, document.querySelector("[data-count]").dataset.count])).join() === "4,5");

  await controls.getByRole("switch", { name: "Bond rotation" }).click();
  await page.waitForTimeout(200);
  const freeBefore = await Promise.all(views.map(turnOf));
  await drag("v0", -100, 20);
  const freeAfter = await Promise.all(views.map(turnOf));
  check("freeing rotation on the control page lets a turn stay in its view", !close(freeBefore[0], freeAfter[0]) && [1, 2, 3].every((index) => close(freeBefore[index], freeAfter[index])));
  await controls.getByRole("switch", { name: "Bond rotation" }).click();
  await page.waitForTimeout(200);
  await drag("v3", 50, -30);
  const group = await turnOf(views[3]);

  await page.evaluate(() => {
    for (const id of ["v4", "other"]) {
      const frame = document.createElement("iframe");
      frame.id = id;
      frame.src = `${id}/index.html`;
      document.body.append(frame);
    }
  });
  const fifth = await ready("v4");
  const other = await ready("other");
  await page.waitForTimeout(1000);
  check("a view opened later opens on the group's turn", close(await turnOf(fifth), group), JSON.stringify([await turnOf(fifth), group]));
  check("a view opened later opens on the group's frame", (await frameAt(fifth)) === 4);
  const otherBefore = await turnOf(other);
  await drag("v0", 80, 0);
  check("a view of another scope is not moved", close(await turnOf(other), otherBefore) && close(await turnOf(fifth), await turnOf(views[0])));
  check("the control page counts the open pages", (await controls.evaluate(() => document.querySelector("[data-pages]").dataset.pages)) === "5");
  await page.screenshot({ path: join(process.env.SHOTS ?? folder, "link-group.png") });
  check("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  server.close();
  if (!process.env.SHOTS) rmSync(folder, { recursive: true, force: true });
}
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
