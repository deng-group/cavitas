/**
 * The coverage pass (`spec/rendering/full-view.md`): atoms under the size rule keep their colour, and an atom crossing
 * the rule hands its colour over without a jump.
 *
 * The contacts fixture's ALF cell (Al, O, C, H) tiled 6 × 6 × 6, without sticks, turned off its axes, drawn by the
 * bundle with the pass and by the same bundle with it left out (`__CAVITAS_COVERAGE__ = false`):
 * - at 1 px/Å, where O, C and H are under the rule, a third of the covered pixels are O-red with the pass and none
 *   without, on the screen and in an exported picture alike;
 * - a zoom sweep across C's and O's crossings: the mean colour of 8-pixel blocks moves at a crossing by no more than
 *   2.5 times what it moves at an ordinary step, and without the pass it moves by more (so the check can fail);
 * - zoomed in until nothing is under the rule, no coverage mesh draws;
 * - a moving frame is the resting one, with the fog off: over 20,000 atoms a frame on screen takes its fog band from the
 *   brick boxes and an exact draw from the atoms (`spec/rendering/md60.md`), a haze apart by a few levels.
 *
 * Usage: node scripts/coverage.test.mjs [bundle.html]   (PORT sets the first loopback port; 0, the default, any free one)
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const HERE = import.meta.dirname;
const bundle = readFileSync(process.argv[2] ?? resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html"), "utf8");
const cell = JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document;
const K = 6;
const RADII = { Al: 0.605, C: 0.38, O: 0.33, H: 0.155 };
let port = Number(process.env.PORT ?? 0);
const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

function tiled() {
  const matrix = cell.lattice.matrix;
  const sites = [];
  for (let i = 0; i < K; i += 1) for (let j = 0; j < K; j += 1) for (let l = 0; l < K; l += 1) {
    const shift = [0, 1, 2].map((a) => i * matrix[0][a] + j * matrix[1][a] + l * matrix[2][a]);
    for (const site of cell.sites) sites.push({
      symbol: site.symbol,
      cartesian: site.cartesian.map((v, a) => v + shift[a]),
      fractional: site.fractional.map((v, a) => (v + [i, j, l][a]) / K),
    });
  }
  return {
    ...cell,
    lattice: { ...cell.lattice, matrix: matrix.map((r) => r.map((v) => v * K)), inverse: cell.lattice.inverse.map((r) => r.map((v) => v / K)),
      lengths: cell.lattice.lengths.map((v) => v * K), volume: cell.lattice.volume * K ** 3 },
    sites, bonds: [], crossBonds: [], declined: [], guestIndices: [], copies: [], cavities: [], polyhedra: [], guests: [], parts: [], contacts: [],
    style: { ...cell.style, background: "#000000", stickRadius: 0, showPeriodicContext: false, panelOpen: false, showChrome: false },
  };
}

const browser = await chromium.launch();
const scene = JSON.stringify(tiled()).replaceAll("</", "<\\/");
async function open(covers) {
  const boot = covers ? "" : "window.__CAVITAS_COVERAGE__=false;";
  const html = bundle.replace("<head>", `<head><script>${boot}window.__CAVITAS_SCENE__=${scene};</script>`);
  const server = createServer((_, response) => { response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); response.end(html); });
  await new Promise((done) => server.listen(port ? port++ : 0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: 640, height: 420 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => check("no page errors", false, error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.cavitas?.renderer?.() && window.cavitas.points().length > 0, null, { timeout: 120_000 });
  await page.evaluate(() => window.cavitas.setChrome(false));
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const viewer = window.cavitas.renderer();
    const turn = (view, [ax, ay, az], degrees) => {
      const half = (degrees * Math.PI) / 360;
      const [x, y, z, w] = view.slice(4);
      const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
      return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x,
        bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
    };
    const turned = turn(turn(viewer.getView(), [1, 0, 0], 40), [0, 1, 0], 30);
    viewer.setView(turned);
    const o = viewer.project([0, 0, 0]);
    const J = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => { const p = viewer.project(v); return [p.x - o.x, p.y - o.y]; });
    const a = J.reduce((t, [x]) => t + x * x, 0), b = J.reduce((t, [x, y]) => t + x * y, 0), c = J.reduce((t, [, y]) => t + y * y, 0);
    const fitted = Math.sqrt((a + c) / 2 + Math.sqrt(((a - c) / 2) ** 2 + b * b)) * devicePixelRatio;
    // Orthographic: the scale goes as 1 / (CAMERA_Z - distance).
    window.__at = (perAngstrom) => [...turned.slice(0, 3), 150 - ((150 - turned[3]) * fitted) / perAngstrom, ...turned.slice(4)];
    window.__frame = async (perAngstrom, exact = true) => {
      viewer.setView(window.__at(perAngstrom));
      await new Promise((done) => requestAnimationFrame(done));
      const canvas = viewer.getCanvas();
      const gl = canvas.getContext("webgl2");
      viewer.draw(exact);
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { width: canvas.width, height: canvas.height, pixels };
    };
  });
  return { page, close: async () => { await page.close(); server.close(); } };
}

/** In the page: the share of covered pixels that are O-red, of RGBA bytes. */
const COUNT = `(pixels) => {
  let covered = 0, red = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const r = pixels[at], g = pixels[at + 1], b = pixels[at + 2];
    const top = Math.max(r, g, b), bottom = Math.min(r, g, b);
    if (top < 8) continue;
    covered += 1;
    const angle = top === bottom ? 0 : top === r ? (60 * (g - b)) / (top - bottom) : top === g ? 120 + (60 * (b - r)) / (top - bottom) : 240 + (60 * (r - g)) / (top - bottom);
    const hue = (angle + 360) % 360;
    if ((top - bottom) / top >= 0.4 && (hue <= 30 || hue >= 330)) red += 1;
  }
  return { covered, red, share: covered ? red / covered : 0 };
}`;

const colour = (page) => page.evaluate(async (count) => {
  const counted = eval(count);
  const screen = counted((await window.__frame(1)).pixels);
  const picture = await window.cavitas.renderer().picture();
  const exported = counted(picture.getContext("2d").getImageData(0, 0, picture.width, picture.height).data);
  return { screen, exported, coverage: window.cavitas.primitives()?.coverage ?? 0 };
}, COUNT);

/** Mean colour of 8-pixel blocks: how much it moves between adjacent zoom steps, per step. */
const sweep = (page, steps) => page.evaluate(async (steps) => {
  const B = 8;
  let previous = null;
  const moved = [];
  for (const perAngstrom of steps) {
    const { width, height, pixels } = await window.__frame(perAngstrom);
    const across = Math.floor(width / B), down = Math.floor(height / B);
    const blocks = new Float32Array(across * down * 3);
    for (let y = 0; y < down * B; y += 1) for (let x = 0; x < across * B; x += 1) for (let c = 0; c < 3; c += 1)
      blocks[(Math.floor(y / B) * across + Math.floor(x / B)) * 3 + c] += pixels[(y * width + x) * 4 + c] / (B * B);
    if (previous) {
      let sum = 0;
      for (let at = 0; at < blocks.length; at += 1) sum += Math.abs(blocks[at] - previous[at]);
      moved.push(sum / blocks.length);
    }
    previous = blocks;
  }
  return moved;
}, steps);

const steps = Array.from({ length: 16 }, (_, at) => 1.2 * (1.6 / 1.2) ** (at / 15));
/** Steps between which some element's drawn radius crosses half a pixel. */
const crossing = steps.slice(1).map((after, at) => Object.values(RADII).some((radius) => radius * steps[at] < 0.5 && radius * after >= 0.5));
const judged = (moved) => {
  const ordinary = moved.filter((_, at) => !crossing[at]).sort((a, b) => a - b);
  const median = ordinary[Math.floor(ordinary.length / 2)];
  const worst = Math.max(...moved.filter((_, at) => crossing[at]));
  return { median, worst, ratio: worst / median };
};

const withPass = await open(true);
const without = await open(false);
const on = await colour(withPass.page);
const off = await colour(without.page);
check("under the rule, O-red comes back on the screen", on.screen.share >= 0.3 && off.screen.share <= 0.01,
  `red ${on.screen.red} of ${on.screen.covered} covered with the pass, ${off.screen.red} of ${off.screen.covered} without`);
check("an exported picture carries the pass", on.exported.share >= 0.3 && Math.abs(on.exported.share - on.screen.share) < 0.02,
  `red ${on.exported.red} of ${on.exported.covered}`);
check("the frame drew a coverage mesh", on.coverage > 0 && off.coverage === 0, `${on.coverage} with, ${off.coverage} without`);

check("the sweep crosses both C and O", crossing.filter(Boolean).length === 2);
const handed = judged(await sweep(withPass.page, steps));
const popped = judged(await sweep(without.page, steps));
check("a crossing moves the colour no more than 2.5 ordinary steps", handed.ratio <= 2.5,
  `worst ${handed.worst.toFixed(2)} against a median step of ${handed.median.toFixed(2)}`);
check("without the pass a crossing pops (the check can fail)", popped.ratio > 2.5,
  `worst ${popped.worst.toFixed(2)} against ${popped.median.toFixed(2)}`);

const close = await withPass.page.evaluate(async () => {
  await window.__frame(4);
  return window.cavitas.primitives()?.coverage ?? -1;
});
check("with nothing under the rule no coverage mesh draws", close === 0, `${close} drawn at 4 px/Å`);

const still = await withPass.page.evaluate(async () => {
  window.cavitas.setSettings({ fog: 0 });
  await window.cavitas.settled();
  const moving = (await window.__frame(1, false)).pixels;
  const resting = (await window.__frame(1, true)).pixels;
  let differ = 0;
  for (let at = 0; at < moving.length; at += 1) if (moving[at] !== resting[at]) differ += 1;
  return differ;
});
check("a moving frame is the resting one", still === 0, `${still} bytes differ`);

await withPass.close();
await without.close();
await browser.close();
const failed = checks.filter((passed) => !passed).length;
console.log(failed ? `${failed} of ${checks.length} checks failed` : `all ${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
