/**
 * Whether the splat path draws what today's WebGPU path draws (`spec/rendering/webgpu.md`, "The splat path").
 *
 * Usage: node scripts/gpu-splat.mjs [bundle.html]
 *
 * Each case is drawn by the same bundle twice, at the same size and camera, both with `__CAVITAS_RENDERER__ =
 * "webgpu"` and `__CAVITAS_COVERAGE__ = false` (WebGPU hands a frame needing the coverage pass to WebGL): once with
 * `__CAVITAS_SPLAT__ = true`, once without. Under both cameras it draws the fitted view, a turned one, and the turned
 * one zoomed out `FAR` times (default 3 and 6), where the atoms are small enough to be splatted; a sequence adds frame
 * 1 and a still halfway between frames 1 and 2. For each view it reports the pixels the two pictures differ in and the
 * largest difference of a channel, how many of those are coverage (background on one side only), and from a timed
 * frame of the splat page the rows splatted against the atom rows drawn as quads, and the pixels resolved sample by
 * sample. It fails when
 * - the splat page's culled picture differs from its whole one in any pixel,
 * - a view the splat page splats nothing in differs from the plain page at all,
 * - the splat page's picture differs from the plain one in more than `NOISE` of its pixels (default 0.1 %),
 * - WebGPU did not draw a view.
 * With `OUTDIR`, both whole pictures of every view are written there as raw RGBA rows, top first
 * (`<case>-<projection>-<view>-<plain|splat>-<width>x<height>.rgba`). `DOCUMENTS` adds scene documents as cases, `RATIO` sets the device ratio (default 2), `SIZE` the viewport (720x540).
 * Chromium is started with SwiftShader's WebGPU flags unless `CHROME_ARGS` replaces them; `CHROME_PATH` and `HEADED=1`
 * as in `gpu-parity.mjs`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const HERE = import.meta.dirname;
const [bundlePath = resolve(HERE, "../../cavitas/studio/assets/cavitas-ui.html")] = process.argv.slice(2);
const bundle = readFileSync(bundlePath, "utf8");
const CASES = [{ name: "contacts", document: JSON.parse(readFileSync(resolve(HERE, "contacts.fixture.json"), "utf8")).document }];
for (const extra of process.env.DOCUMENTS?.split(",").filter(Boolean) ?? []) {
  CASES.push({ name: extra.replace(/.*\//, "").replace(/\.json$/, ""), document: JSON.parse(readFileSync(extra, "utf8")) });
}
const FAR = (process.env.FAR ?? "3,6").split(",").map(Number);
const NOISE = Number(process.env.NOISE ?? 0.001);
const RATIO = Number(process.env.RATIO ?? 2);
const [WIDTH, HEIGHT] = (process.env.SIZE ?? "720x540").split("x").map(Number);

function pageOf(document, projection, splat) {
  const scene = { ...document, style: { ...document.style, panelOpen: false, showChrome: false, projection } };
  const flags = `window.__CAVITAS_RENDERER__="webgpu";window.__CAVITAS_COVERAGE__=false;${splat ? "window.__CAVITAS_SPLAT__=true;" : ""}`;
  const script = `<script>${flags}window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`;
  return bundle.replace("<head>", `<head>${script}`);
}

async function pictures(browser, document, projection, splat) {
  const html = pageOf(document, projection, splat);
  const server = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: RATIO });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.cavitas?.renderer?.());
  await page.evaluate(() => window.cavitas.setChrome(false));
  await page.waitForTimeout(2500);
  const shots = await page.evaluate(async (far) => {
    const viewer = window.cavitas.renderer();
    const fitted = viewer.getView();
    const turn = (view, [ax, ay, az], degrees) => {
      const half = (degrees * Math.PI) / 360;
      const [x, y, z, w] = view.slice(4);
      const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
      return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x, bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
    };
    const turned = turn(turn(fitted, [1, 0, 0], 40), [0, 1, 0], 30);
    const steps = [["fitted", fitted], ["turned", turned], ...far.map((by) => [`far${by}`, [...turned.slice(0, 3), turned[3] / by, ...turned.slice(4)]])];
    if (window.cavitas.frames > 2) {
      const farthest = steps[steps.length - 1][1];
      steps.push(["frame1", farthest, () => window.cavitas.setFrame(1)], ["between", farthest, () => window.cavitas.setPhase(1, 2, 0.5)]);
    }
    const encoded = (picture) => {
      let text = "";
      for (let at = 0; at < picture.pixels.length; at += 32768) text += String.fromCharCode(...picture.pixels.subarray(at, at + 32768));
      return { width: picture.width, height: picture.height, pixels: btoa(text) };
    };
    const out = {};
    for (const [label, view, move] of steps) {
      viewer.setView(view);
      if (move) {
        move();
        await window.cavitas.settled();
      }
      viewer.draw(true);
      const drawn = window.cavitas.renderedBy();
      if (drawn.backend !== "webgpu") { out[label] = { refused: drawn.reason }; continue; }
      // Twice: the first frame after a move draws everything its seeds missed, the second is the steady one.
      await window.cavitas.webGpuTime(() => viewer.draw(true));
      const timing = await window.cavitas.webGpuTime(() => viewer.draw(true));
      out[label] = { whole: encoded(await window.cavitas.webGpuPicture(true)), culled: encoded(await window.cavitas.webGpuPicture(false)),
        splatted: timing?.splatted ?? 0, mixed: timing?.mixed ?? 0, subpixels: timing?.subpixels ?? 0, atoms: timing?.rows.atoms ?? null, passes: timing?.passes ?? {} };
    }
    return out;
  }, FAR);
  await page.close();
  server.close();
  if (errors.length) console.log(`  page errors: ${errors.join(" | ")}`);
  return shots;
}

const browser = await chromium.launch(gpuLaunch());
let failed = false;
const fail = (message) => {
  console.log(`  FAIL ${message}`);
  failed = true;
};
for (const { name, document } of CASES) {
  for (const projection of ["orthographic", "perspective"]) {
    const plain = await pictures(browser, document, projection, false);
    const splat = await pictures(browser, document, projection, true);
    for (const label of Object.keys(plain)) {
      const where = `${name}/${projection}/${label}`;
      if (plain[label].refused || splat[label].refused) {
        fail(`${where}: WebGPU did not draw it (${plain[label].refused ?? splat[label].refused})`);
        continue;
      }
      const a = Buffer.from(plain[label].whole.pixels, "base64");
      const b = Buffer.from(splat[label].whole.pixels, "base64");
      const culled = Buffer.from(splat[label].culled.pixels, "base64");
      const bg = [a[0], a[1], a[2]];
      const isBg = (bytes, at) => bytes[at] === bg[0] && bytes[at + 1] === bg[1] && bytes[at + 2] === bg[2];
      let differ = 0, worst = 0, coverage = 0, moved = 0;
      for (let at = 0; at < a.length; at += 4) {
        const step = Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2]));
        if (b[at] !== culled[at] || b[at + 1] !== culled[at + 1] || b[at + 2] !== culled[at + 2]) moved += 1;
        if (!step) continue;
        differ += 1;
        worst = Math.max(worst, step);
        if (isBg(a, at) !== isBg(b, at)) coverage += 1;
      }
      const pixels = a.length / 4;
      if (process.env.OUTDIR) {
        mkdirSync(process.env.OUTDIR, { recursive: true });
        const { width, height } = plain[label].whole;
        for (const [side, bytes] of [["plain", a], ["splat", b]]) writeFileSync(resolve(process.env.OUTDIR, `${name}-${projection}-${label}-${side}-${width}x${height}.rgba`), bytes);
      }
      const { splatted, mixed, subpixels, atoms, passes } = splat[label];
      const ms = Object.entries(passes).map(([pass, value]) => `${pass} ${value.toFixed(2)}`).join(", ");
      console.log(`${where}: ${differ} of ${pixels} pixels differ (${((100 * differ) / pixels).toFixed(3)} %), by at most ${worst}; ` +
        `${coverage} of them coverage; rows splatted ${splatted}, pixels resolved per sample ${mixed}, atom rows drawn as quads ${atoms?.kept ?? "?"} of ${atoms?.total ?? "?"}; ` +
        `culled against whole ${moved}; vertex grid 1/${subpixels} px${ms ? `; GPU ms ${ms}` : ""}`);
      if (moved) fail(`${where}: the splat page's culled picture differs from its whole one in ${moved} pixels`);
      if (!splatted && differ) fail(`${where}: nothing was splatted, yet ${differ} pixels differ`);
      if (differ > pixels * NOISE) fail(`${where}: more than ${NOISE * 100} % of the picture differs`);
    }
  }
}
await browser.close();
if (failed) process.exitCode = 1;
