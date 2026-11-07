/**
 * A scene over its budget leaves out only what nobody could see, and comes
 * back whole at rest, pixel for pixel.
 *
 * Usage: node scripts/refine.test.mjs
 *
 * The page is a 3×3×3 supercell of the test structure, built by the Python
 * package, and the frame budget is pinned below what it costs — at a number
 * that is not a whole number of quads, which is what a learned budget is — so
 * every frame while the camera moves goes through the detail plan. Such a
 * frame may leave out bricks outside the view or buried behind opaque atoms,
 * and nothing else: it has to draw fewer quads than the scene and show the
 * picture a single exact draw leaves, with no pixel different. Once nothing
 * asks for a frame, the whole scene is drawn over several frames and copied to
 * the canvas; that picture has to be the exact one too. A slice that ended
 * part way through a row once strung the next rows' corners together into
 * streaks across the picture, and only every other run, as the learned budget
 * happened to fall.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const REPO = resolve(import.meta.dirname, "../..");
const html = execFileSync(
  "python",
  [
    "-c",
    `
import sys
from pymatgen.core import Structure
import cavitas
cell = Structure.from_file("tests/data/Al_0co2_empty.cif")
cell.make_supercell([3, 3, 3])
sys.stdout.write(cavitas.View(cell, background_color="#000000").page_html())
`,
  ],
  { cwd: REPO, maxBuffer: 64 * 1024 * 1024 },
).toString();

const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(html);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 720, height: 540 } });
await page.addInitScript(() => {
  const draw = WebGL2RenderingContext.prototype.drawArrays;
  window.__vertices = 0;
  WebGL2RenderingContext.prototype.drawArrays = function (mode, first, count) {
    window.__vertices += count;
    return draw.call(this, mode, first, count);
  };
});
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.cavitas?.renderer?.());
await page.evaluate(() => window.cavitas.setChrome(false));
await page.waitForTimeout(1500);
const canvas = page.locator("canvas").first();

const pixels = (png) => page.evaluate(async (data) => {
  const image = new Image();
  image.src = `data:image/png;base64,${data}`;
  await image.decode();
  const board = document.createElement("canvas");
  board.width = image.width;
  board.height = image.height;
  const painter = board.getContext("2d");
  painter.drawImage(image, 0, 0);
  return Array.from(painter.getImageData(0, 0, image.width, image.height).data);
}, png.toString("base64"));

for (const [name, zoom] of [["fitted", 1], ["close", 0.45]]) {
  const whole = await page.evaluate(async (zoom) => {
    const viewer = window.cavitas.renderer();
    viewer.pinBudget(537.3);
    const view = viewer.getView();
    viewer.setView([view[0], view[1], view[2], view[3] * zoom + (1 - zoom) * 150, view[4], view[5], view[6], view[7]]);
    for (let at = 0; at < 6; at += 1) {
      viewer.draw();
      await new Promise((done) => requestAnimationFrame(done));
    }
    window.__vertices = 0;
    viewer.draw();
    const planned = window.__vertices;
    window.__vertices = 0;
    viewer.draw(true);
    const exact = window.__vertices;
    viewer.draw();
    return { planned, exact };
  }, zoom);
  const budgeted = await canvas.screenshot();
  await page.waitForTimeout(2500);
  const refined = await canvas.screenshot();
  await page.evaluate(() => window.cavitas.renderer().draw(true));
  const exact = await canvas.screenshot();
  const [a, b, c] = await Promise.all([pixels(budgeted), pixels(refined), pixels(exact)]);
  let shown = 0;
  let moved = 0;
  for (let at = 0; at < c.length; at += 4) {
    if (a[at] !== c[at] || a[at + 1] !== c[at + 1] || a[at + 2] !== c[at + 2]) shown += 1;
    if (b[at] !== c[at] || b[at + 1] !== c[at + 1] || b[at + 2] !== c[at + 2]) moved += 1;
  }
  // Fitted, every brick is in view and the framework's channels leave none of
  // them buried, so all of it is drawn; close, the bricks past the frame are not.
  const leftOut = name === "close" ? whole.planned < whole.exact : whole.planned === whole.exact;
  check(`${name}: the frame within the budget leaves out only what is out of view`, leftOut, `${whole.planned} of ${whole.exact} vertices`);
  check(`${name}: and shows the exact picture`, shown === 0, `${shown} pixels differ`);
  check(`${name}: at rest it is the exact picture`, moved === 0, `${moved} pixels differ`);
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
server.close();
process.exit(failures.length ? 1 : 0);
