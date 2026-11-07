/**
 * A band played while it is placed again at every frame, with a hand turning
 * it (`spec/rendering/trajectories.md`).
 *
 * A cut plane, or periodic context off, rebuilds the scene at every frame of a
 * playing sequence, and a rebuild hands over a new driver whose textures hold
 * the reference frame. When playback drew frames outright (transitions off, the
 * wrap, or a renderer missing the rate), the driver remembered the frame as
 * drawn and did not draw it again through the new one, so every draw until the
 * next frame showed the guest back at frame 0: a turn during playback made the
 * molecule flash between where it was and where the band starts.
 *
 * Counted from the textures each draw samples: where the walking guest stands
 * in every draw, as a frame of the band, never goes back by half a frame or
 * more except at the wrap from the last frame to the first.
 *
 * Usage: node scripts/playback-rebuild.test.mjs   (prepares ../band.html itself)
 */
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const HERE = import.meta.dirname;
const PAGE = resolve(HERE, "../../band.html");
execFileSync("node", [resolve(HERE, "prepare-band.mjs")], { stdio: "inherit" });

const opening = JSON.parse(readFileSync(PAGE, "utf8").match(/window\.__CAVITAS_SCENE__=(.*?);<\/script>/s)[1]);
const { count, sites } = opening.frames;
const flat = new Float32Array(Buffer.from(opening.frames.positions, "base64").buffer.slice(0));
const walker = Array.from({ length: sites }, (_, site) => site).find((site) => flat[sites * 3 + site * 3] !== flat[site * 3]);
const start = flat[walker * 3];
const stride = flat[(sites + walker) * 3] - start;

/**
 * How far back a draw may stand and still be playback: a renderer missing the
 * rate lands each frame outright, a few hundredths behind the in-between drawn
 * on the boundary just before it. The flash stood whole frames back.
 */
const HALF_A_FRAME = 0.5;

const checks = [];
const check = (name, passed, detail = "") => {
  checks.push(passed);
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const browser = await chromium.launch();
for (const transition of ["cut", "morph"]) {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 600 } })).newPage();
  await page.goto(pathToFileURL(PAGE).href, { waitUntil: "networkidle" });
  await page.waitForSelector("canvas");
  for (let i = 0; i < 100 && !(await page.evaluate(() => window.cavitas?.points?.().length > 0)); i += 1) await page.waitForTimeout(100);
  await page.evaluate((transition) => window.cavitas.setSettings({ transition, cut: { hkl: [0, 0, 1], distance: 100 } }), transition);
  await page.evaluate(() => window.cavitas.settled());
  await page.evaluate((walker) => {
    const viewer = window.cavitas.renderer();
    const draw = viewer.draw.bind(viewer);
    window.__stood = [];
    viewer.draw = (exact) => {
      draw(exact);
      let uniforms = null;
      viewer.subject.traverse((node) => {
        const found = node.material?.uniforms;
        if (!uniforms && found?.positionsFrom?.value && found.useSites?.value > 0.5) uniforms = found;
      });
      if (!uniforms) return;
      // A texture weighted nothing is not sampled, and one never written is a single texel (gl/positions.ts).
      const x = (name, weight) => (weight === 0 ? 0 : weight * uniforms[name].value.image.data[walker * 4]);
      if (uniforms.curved.value < 0.5) {
        window.__stood.push(x("positionsFrom", 1 - uniforms.phase.value) + x("positionsTo", uniforms.phase.value));
        return;
      }
      const { x: before, y: from, z: to, w: after } = uniforms.weights.value;
      window.__stood.push(x("positionsBefore", before) + x("positionsFrom", from) + x("positionsTo", to) + x("positionsAfter", after));
    };
  }, walker);
  const box = await page.locator("canvas").first().boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.click(cx + 250, cy + 200);
  await page.keyboard.press(" ");
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let step = 0; step < 150; step += 1) {
    await page.mouse.move(cx + 120 * Math.sin(step / 15), cy + 50 * Math.cos(step / 20));
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  // Pausing lands the frame the playhead is on, which is not playback.
  const stood = (await page.evaluate(() => window.__stood.splice(0))).map((x) => (x - start) / stride);
  await page.close();

  let backwards = 0;
  for (let at = 1; at < stood.length; at += 1) {
    const wrapped = stood[at - 1] > count - 2 && stood[at] < 1;
    if (stood[at] < stood[at - 1] - HALF_A_FRAME && !wrapped) backwards += 1;
  }
  const reached = Math.max(...stood);
  check(`transition ${transition}: no draw stands the guest back at an earlier frame while a turn and the frames rebuild it`,
    backwards === 0 && reached > count - 1.5 && stood.length > 60,
    JSON.stringify({ draws: stood.length, backwards, reached: +reached.toFixed(2) }));
}
await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
