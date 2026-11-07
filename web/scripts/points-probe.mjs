/**
 * One served page opened on the points path, its first picture saved: a probe while the path is built.
 * Usage: node scripts/points-probe.mjs URL OUT.png [POINTS_FROM]
 */
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const [url, out, from] = process.argv.slice(2);
const browser = await chromium.launch(gpuLaunch(["--js-flags=--max-old-space-size=16000"]));
const page = await browser.newPage({ viewport: { width: 1000, height: 620 }, deviceScaleFactor: 1 });
await page.addInitScript((threshold) => {
  if (threshold) window.__CAVITAS_POINTS__ = Number(threshold);
}, from ?? null);
page.on("console", (message) => console.log("console", message.type(), message.text().slice(0, 300)));
page.on("pageerror", (error) => console.log("pageerror", error.message.slice(0, 500)));
const started = Date.now();
await page.goto(url, { timeout: 1_800_000 });
for (let waited = 0; ; waited += 5) {
  const state = await page.evaluate(() => {
    const drawn = window.cavitas?.renderedBy?.();
    return drawn ? { ...drawn, bytes: window.cavitas.webGpuBytes?.() } : null;
  }).catch((error) => ({ error: String(error) }));
  console.log(waited, JSON.stringify(state));
  if (state?.pointsAt || state?.pointsRefused?.length || waited > Number(process.env.WAIT ?? 900)) break;
  await page.waitForTimeout(5000);
}
console.log("seconds", (Date.now() - started) / 1000);
await page.evaluate(() => window.cavitas.setChrome(false));
await page.waitForTimeout(1500);
console.log(JSON.stringify(await page.evaluate(() => ({ drawn: window.cavitas.renderedBy(), bytes: window.cavitas.webGpuBytes() }))));
await page.screenshot({ path: out });
await browser.close();
