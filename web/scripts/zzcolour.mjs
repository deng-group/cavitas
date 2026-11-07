/** The brightest pixel of each hue on the canvas, to compare palettes. */
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const [page] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ["--use-gl=angle", "--enable-unsafe-swiftshader"] });
const tab = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: "networkidle" });
await tab.waitForTimeout(2500);
await tab.evaluate(() => window.cavitas.setChrome(false));
await tab.waitForTimeout(1500);
const shot = await tab.locator("canvas").screenshot();
const out = await tab.evaluate(async (bytes) => {
  const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
  const image = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(image.width, image.height);
  const c = canvas.getContext("2d");
  c.drawImage(image, 0, 0);
  const data = c.getImageData(0, 0, image.width, image.height).data;
  // The most saturated red pixel, which is an oxygen at its lit pole.
  let best = null, bestScore = -1;
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = `${r},${g},${b}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const score = r - Math.max(g, b);
    if (score > bestScore) { bestScore = score; best = [r, g, b]; }
  }
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  return { reddest: best, common };
}, [...shot]);
console.log("reddest pixel:", out.reddest);
console.log("most common:", out.common.map(([k, n]) => `${k} x${n}`).join("  "));
await browser.close();
