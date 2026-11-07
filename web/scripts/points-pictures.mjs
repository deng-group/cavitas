/**
 * Whether the points path draws what today's WebGPU path draws (`spec/rendering/webgpu.md`, "The points path").
 *
 * Usage: node scripts/points-pictures.mjs URL [OUT.json]
 *
 * URL is a served scene (`View.serve`, e.g. S2's 1.1 × 10⁶ sites). It is opened twice in headless Chromium: once on
 * today's WebGPU path (`__CAVITAS_RENDERER__ = "webgpu"`, `__CAVITAS_POINTS__ = false`), once on the points path
 * (`__CAVITAS_POINTS__ = 1`, so a scene under the threshold takes it), both with `__CAVITAS_COVERAGE__ = false`, as
 * today's WebGPU path hands a frame needing the coverage pass to WebGL. Both draw one sample a pixel (`__CAVITAS_SAMPLES__ = 1`)
 * unless SAMPLES=4. Both are drawn at the reference page's fitted
 * camera, and at views made from it: `turned` (40° about x, 30° about y), `close` (turned, zoomed to 0.35), `near` (zoomed to 0.15), `cut`
 * (turned, cut by (1 0 0) through the box centre), and `turn` (from turned, `STEPS` steps of 1° about y).
 *
 * Each picture is read back from the WebGPU frame (`webGpuPicture`). Reported per view: the pixels that differ, the
 * largest channel difference, and the prototype's colour bound and motion-aware rule (`points-rule.mjs`, copied from
 * proto10m-v7's check.js). The rule's reference edge set is built from the reference picture's ids and depths there;
 * WebGPU's frame carries neither, so here a reference pixel is a silhouette where a neighbour differs from it by more
 * than ΔE 8 (`EDGE_DELTA`), which marks every atom's edge and every contact between atoms of different shade.
 * SETTINGS (JSON) is set on both for every view. VIEWPORT ("1000x620" CSS px), RATIO (1), STEPS (8), VIEWS (a comma list of the views to draw; all by default). Prints one
 * JSON line a view and writes them all to OUT.json; with OUTDIR, both pictures of each view as raw RGBA rows, top first.
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";
import { compareColours, differingPixels, ErrorTracker, motionMetrics, motionVerdict } from "./points-rule.mjs";

const [url, outFile] = process.argv.slice(2);
const [width, height] = (process.env.VIEWPORT ?? "1000x620").split("x").map(Number);
const ratio = Number(process.env.RATIO ?? 1);
const STEPS = Number(process.env.STEPS ?? 8);
const EDGE_DELTA = 8;

const browser = await chromium.launch(gpuLaunch(["--js-flags=--max-old-space-size=16000"]));

async function opened(flags) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
  await page.addInitScript((set) => Object.assign(window, set), flags);
  page.on("pageerror", (error) => console.error("pageerror", error.message.slice(0, 300)));
  if (process.env.VERBOSE) page.on("console", (message) => message.type() !== "info" && console.error("console", message.text().slice(0, 400)));
  await page.goto(url, { timeout: 1_800_000 });
  await page.waitForFunction(() => window.cavitas?.timeline?.()?.[0]?.draw, null, { timeout: 1_800_000, polling: 250 });
  await page.evaluate(() => window.cavitas.setChrome(false));
  if (flags.__CAVITAS_POINTS__) {
    await page.waitForFunction(() => window.cavitas.renderedBy().pointsAt, null, { timeout: 1_800_000, polling: 250 });
  }
  return page;
}

/** The page drawn at `view` with `settings`, read back off WebGPU's frame, and what drew it. */
async function pictureOf(page, view, settings) {
  return page.evaluate(async ({ view, settings }) => {
    window.cavitas.setSettings(settings);
    await window.cavitas.settled?.();
    const viewer = window.cavitas.renderer();
    for (let tries = 0; tries < 600; tries += 1) {
      viewer.setView(view);
      viewer.draw(true);
      const drawn = window.cavitas.renderedBy();
      if (drawn.backend === "webgpu" && !drawn.pointsPending) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    const picture = await window.cavitas.webGpuPicture();
    return { width: picture.width, height: picture.height, pixels: Array.from(picture.pixels), drawn: window.cavitas.renderedBy() };
  }, { view, settings });
}

const turn = (view, [ax, ay, az], degrees) => {
  const half = (degrees * Math.PI) / 360;
  const [x, y, z, w] = view.slice(4);
  const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
  return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x, bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
};

/** check.js's picture: RGBA rows with their stride. */
const asPicture = (shot) => ({ width: shot.width, height: shot.height, rgba: Uint8Array.from(shot.pixels), bytesPerRow: shot.width * 4 });

/** The reference's silhouettes as `referenceEdges` reads them: ids that change where the colour jumps, depth unknown (0). */
function colourAux(keepE, W, H) {
  const ids = new Uint32Array(W * H);
  const { lab, white } = keepE;
  let next = 1;
  for (let p = 0; p < W * H; p += 1) ids[p] = white[p] ? 0 : next;
  // A pixel joins its left or upper neighbour's id where their colours are within EDGE_DELTA; else it starts its own.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = y * W + x;
    if (white[p]) continue;
    const near = (q) => !white[q] && Math.hypot(lab[3 * p] - lab[3 * q], lab[3 * p + 1] - lab[3 * q + 1], lab[3 * p + 2] - lab[3 * q + 2]) <= EDGE_DELTA;
    ids[p] = x > 0 && near(p - 1) ? ids[p - 1] : y > 0 && near(p - W) ? ids[p - W] : (next += 1);
  }
  return { ids, depth: new Float32Array(W * H), stride: W, near: 0, far: 1 };
}

// Like for like: both pages at one sample a pixel (`__CAVITAS_SAMPLES__`), the sample count the points path draws its
// small atoms at, so what differs is the points' arithmetic and not antialiasing. SAMPLES=4 draws both as they ship.
const samples = process.env.SAMPLES === "4" ? {} : { __CAVITAS_SAMPLES__: 1 };
const reference = await opened({ __CAVITAS_RENDERER__: "webgpu", __CAVITAS_POINTS__: false, __CAVITAS_COVERAGE__: false, ...samples });
const pointsPage = await opened({ __CAVITAS_POINTS__: 1, __CAVITAS_COVERAGE__: false, ...samples });
const fitted = await reference.evaluate(() => window.cavitas.renderer().getView());
const turned = turn(turn(fitted, [1, 0, 0], 40), [0, 1, 0], 30);
const close = [...turned.slice(0, 3), turned[3] * 0.35, ...turned.slice(4)];
const near = [...turned.slice(0, 3), turned[3] * 0.15, ...turned.slice(4)];
const plain = { cut: null, ...JSON.parse(process.env.SETTINGS ?? "{}") };
const views = [
  ["fitted", fitted, plain], ["close", close, plain], ["near", near, plain], ["cut", turned, { ...plain, cut: { hkl: [1, 0, 0], distance: 0 } }], ["turned", turned, plain],
  ...Array.from({ length: STEPS }, (_, step) => [`turn${step}`, turn(turned, [0, 1, 0], step + 1), plain]),
];
const only = process.env.VIEWS?.split(",");
const rows = [];
let previous = null;
let tracker = null;
for (const [name, view, settings] of views.filter(([name]) => !only || only.includes(name))) {
  const exactShot = await pictureOf(reference, view, settings);
  const exact = asPicture(exactShot);
  const shot = await pictureOf(pointsPage, view, settings);
  if (process.env.VERBOSE) console.error(name, JSON.stringify(exactShot.drawn), JSON.stringify(shot.drawn));
  const approx = asPicture(shot);
  const sequence = name.startsWith("turn") && name !== "turned";
  const { result, keep } = compareColours(exact, approx, { elements: [], previous: sequence ? previous?.keep : null });
  tracker = sequence && tracker ? tracker : new ErrorTracker(exact.width, exact.height);
  const aux = colourAux(keep.E, exact.width, exact.height);
  const metrics = motionMetrics(keep, aux, sequence ? previous?.aux ?? null : null, exact.width, exact.height, tracker);
  const verdict = motionVerdict(metrics);
  let largest = 0;
  for (let at = 0; at < exact.rgba.length; at += 4) for (let k = 0; k < 3; k += 1) largest = Math.max(largest, Math.abs(exact.rgba[at + k] - approx.rgba[at + k]));
  const row = {
    view: name, size: `${exact.width}x${exact.height}`, differ: differingPixels(exact, approx), largest, covered: result.covered,
    colourBound: { failApprox: result.failApprox, failExact: result.failExact }, popping: result.popping ?? null,
    rule: { pass: verdict.pass, broke: verdict.broke, interior: metrics.interior, edgeFrac: +metrics.edgeFrac.toExponential(3),
      maxComponent: metrics.maxComponent, maxRun: metrics.maxRun, maxToggles: metrics.maxToggles, classes: metrics.classes },
    points: shot.drawn.points === true,
    ...(exactShot.drawn.backend !== "webgpu" || exactShot.drawn.points ? { refused: `the reference was drawn by ${exactShot.drawn.backend}: ${exactShot.drawn.reason}` } : {}),
  };
  rows.push(row);
  if (process.env.OUTDIR) {
    for (const [side, picture] of [["webgpu", exact], ["points", approx]]) {
      writeFileSync(`${process.env.OUTDIR}/${name}-${side}-${picture.width}x${picture.height}.rgba`, picture.rgba);
    }
  }
  console.log(JSON.stringify(row));
  previous = sequence || name === "turned" ? { keep, aux } : null;
}
if (outFile) writeFileSync(outFile, JSON.stringify(rows, null, 1));
await browser.close();
