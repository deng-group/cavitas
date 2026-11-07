/**
 * Zoom stops the camera at the drawn structure's front (`spec/rendering/zoom.md`).
 *
 * The contacts fixture's ALF cell, zoomed until the rotation centre is 3 Å and then 1 Å (the zoom's floor) from where the camera
 * would stand, square on and turned, in the orthographic and the perspective camera. For each view, after an exact
 * draw, every drawn atom in front of the rotation centre is put through the camera the frame was drawn with, and
 * counted as clipped when its surface (its centre less `RADIUS`) is nearer the camera than the near plane. Passing is
 * none clipped, and the rotation centre drawn at the size `150 - distance` asks for, so the zoom still magnifies, in
 * the middle of the canvas, so the turn is still about it.
 * With a cut (0 0 1) through the middle, square on, the camera comes to within `RADIUS` and 1 Å of the cut face.
 *
 * Usage: node scripts/near-plane.test.mjs [bundle.html]   (PORT sets the loopback port; 0, the default, any free one)
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const HERE = import.meta.dirname;
const bundle = readFileSync(process.argv[2] ?? resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html"), "utf8");
const cell = JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document;
/** Larger than any drawn ALF atom's radius (Al's is 0.605 Å), so an atom counted unclipped is unclipped. */
const RADIUS = 0.75;
const DEPTHS = [3, 1];
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const scene = JSON.stringify({ ...cell, style: { ...cell.style, panelOpen: false, showChrome: false } }).replaceAll("</", "<\\/");
const html = bundle.replace("<head>", `<head><script>window.__CAVITAS_SCENE__=${scene};</script>`);
const server = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(html);
});
await new Promise((done) => server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", done));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
page.on("pageerror", (error) => check("no page errors", false, error.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.points().length > 0, null, { timeout: 120_000 });
await page.evaluate(() => window.cavitas.setChrome(false));
await page.waitForTimeout(1500);

const measure = (projection, depth, turned, cut) => page.evaluate(async ({ projection, depth, turned, cut, RADIUS }) => {
  window.cavitas.setSettings({ projection, cut });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const viewer = window.cavitas.renderer();
  window.__fitted ??= viewer.getView();
  const fitted = window.__fitted;
  const turn = (view, [ax, ay, az], degrees) => {
    const half = (degrees * Math.PI) / 360;
    const [x, y, z, w] = view.slice(4);
    const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
    return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x,
      bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
  };
  const posed = turned ? turn(turn(fitted, [1, 0, 0], 40), [0, 1, 0], 30) : fitted;
  const view = [...posed.slice(0, 3), 150 - depth, ...posed.slice(4)];
  viewer.setView(view);
  viewer.draw(true);
  const camera = viewer.three;
  const into = (matrix, p) => [0, 1, 2].map((row) => matrix[row] * p[0] + matrix[4 + row] * p[1] + matrix[8 + row] * p[2] + matrix[12 + row]);
  viewer.subject.updateMatrixWorld(true);
  const subject = viewer.subject.matrixWorld.elements;
  const inverse = camera.matrixWorldInverse.elements;
  const eye = (p) => into(inverse, into(subject, p));
  const centre = eye([-view[0], -view[1], -view[2]]);
  let inFront = 0;
  let clipped = 0;
  for (const point of window.cavitas.points()) {
    const z = eye(point)[2];
    if (z <= centre[2]) continue;
    inFront += 1;
    if (-z - RADIUS < camera.near) clipped += 1;
  }
  // A camera-space unit at the rotation centre, as a world vector: the view's rotation undone.
  const [qx, qy, qz, qw] = view.slice(4);
  const across = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy)];
  const middle = [-view[0], -view[1], -view[2]];
  const a = viewer.project(middle);
  const b = viewer.project(middle.map((value, axis) => value + across[axis]));
  const pixels = Math.hypot(b.x - a.x, b.y - a.y);
  const asked = viewer.height() / (2 * depth * Math.tan((10 * Math.PI) / 180));
  const offCentre = Math.hypot(a.x - viewer.getCanvas().clientWidth / 2, a.y - viewer.height() / 2);
  return { inFront, clipped, pixels, asked, offCentre, standoff: viewer.camera.standoff ?? null, near: camera.near };
}, { projection, depth, turned, cut, RADIUS });

const standoffs = {};
for (const projection of ["orthographic", "perspective"]) {
  for (const turned of [false, true]) {
    for (const depth of DEPTHS) {
      const got = await measure(projection, depth, turned, null);
      const label = `${projection}, ${turned ? "turned" : "square on"}, ${depth} Å`;
      standoffs[label] = got.standoff;
      check(`${label}: no atom in front of the rotation centre is clipped`, got.inFront > 0 && got.clipped === 0,
        `${got.clipped} of ${got.inFront} clipped, near ${got.near}, camera ${got.standoff} Å from the centre`);
      check(`${label}: the rotation centre is drawn at the size the zoom asks`, Math.abs(got.pixels / got.asked - 1) < 1e-3,
        `${got.pixels.toFixed(3)} px/Å against ${got.asked.toFixed(3)}`);
      check(`${label}: the rotation centre stays in the middle of the canvas`, got.offCentre < 1e-6, `${got.offCentre} px off`);
    }
  }
  const cut = await measure(projection, DEPTHS[1], false, { hkl: [0, 0, 1], distance: 0 });
  const whole = standoffs[`${projection}, square on, ${DEPTHS[1]} Å`];
  check(`${projection}: a cut through the middle lets the camera reach the cut face`,
    cut.clipped === 0 && cut.standoff !== null && whole !== null && cut.standoff <= RADIUS + 1 && cut.standoff < whole - 3,
    `${cut.clipped} of ${cut.inFront} clipped, camera ${cut.standoff} Å from the centre, ${whole} without the cut`);
}

await browser.close();
server.close();
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
