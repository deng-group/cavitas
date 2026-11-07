/** Capture every cut frame's full RGBA pixels as a SHA-256, for a byte-exact old-vs-new comparison. */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const [url, output] = process.argv.slice(2);
if (!url || !output) throw new Error("Usage: node scripts/cut-frames-capture.mjs URL OUT.json");
const [width, height] = (process.env.VIEWPORT ?? "1000x620").split("x").map(Number);
const ratio = Number(process.env.RATIO ?? 2);
const frames = Number(process.env.FRAMES ?? 60);
const projection = process.env.PROJECTION ?? "orthographic";

const browser = await chromium.launch(gpuLaunch());
const result = { url, projection, frames, width, height, ratio, hashes: [], complete: false };
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
  await page.goto(url, { timeout: 600_000 });
  await page.waitForFunction(() => window.cavitas?.renderedBy()?.pointsAt, null, { timeout: 600_000 });
  await page.evaluate((projection) => { window.cavitas.setChrome(false); window.cavitas.setSettings({ projection }); }, projection);
  await page.evaluate(() => window.cavitas.settled());
  const hashes = await page.evaluate(async ({ frames }) => {
    const c = window.cavitas, viewer = c.renderer();
    const fitted = viewer.getView();
    const turn = (view, [ax, ay, az], degrees) => {
      const half = degrees * Math.PI / 360;
      const [x, y, z, w] = view.slice(4);
      const [bx, by, bz, bw] = [ax * Math.sin(half), ay * Math.sin(half), az * Math.sin(half), Math.cos(half)];
      return [...view.slice(0, 4), bw * x + bx * w + by * z - bz * y, bw * y - bx * z + by * w + bz * x,
        bw * z + bx * y - by * x + bz * w, bw * w - bx * x - by * y - bz * z];
    };
    const cutView = turn(turn(fitted, [0, 1, 0], 30), [1, 0, 0], 20);
    const cutAt = (index) => ({ hkl: [1, 1, 0], distance: 120 - 240 * index / Math.max(frames - 1, 1) });
    const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
    const hashes = [];
    for (let index = 0; index < frames; index += 1) {
      c.setSettings({ cut: cutAt(index) });
      await c.settled();
      viewer.setView(cutView);
      viewer.draw(true);
      const picture = await c.webGpuPicture();
      if (!picture) throw new Error("no picture for cut frame " + index);
      hashes.push({ index, sha256: hex(await crypto.subtle.digest("SHA-256", picture.pixels)) });
    }
    return hashes;
  }, { frames });
  result.hashes = hashes;
  result.complete = true;
} finally {
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  await browser.close();
}
