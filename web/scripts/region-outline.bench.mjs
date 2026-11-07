// Frame time of a page's scene turned through 120 views, on this machine's GPU: the cavity regions with and without
// their outline (`spec/rendering/cavities.md`), or any other page. Pages are served from <dir> on 127.0.0.1.
//
//   node scripts/region-outline.bench.mjs <dir> <page>...
//   CHROME_PATH=... (default: Google Chrome on a Mac), CHROME_ARGS="..." (default: Metal), VARIANTS='[{},...]'
//
// Each page is drawn at 1440 x 900 CSS px at density 2; each draw is followed by a one-pixel read, so the time is the
// GPU's. The first ten draws are dropped; the median and 90th percentile of the rest are printed. Run the pages two or
// three times interleaved (`$P $P $P`): a laptop's clock moves between runs.
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const [dir, ...pages] = process.argv.slice(2);
const variants = JSON.parse(process.env.VARIANTS || '[{}]');
const server = http.createServer((req, res) => {
  const file = path.join(dir, decodeURIComponent(req.url.split("?")[0]));
  if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": "text/html" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(8766, "127.0.0.1", ok));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: (process.env.CHROME_ARGS ?? "--use-angle=metal --enable-gpu --ignore-gpu-blocklist").split(/\s+/).filter(Boolean),
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
try {
  for (const name of pages) {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:8766/${name}`);
    await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 30000 });
    await page.waitForTimeout(2500);
    for (const variant of variants) {
    const result = await page.evaluate(async (variant) => {
      window.__ro = variant;
      const a = window.cavitas, v = a.renderer();
      const canvas = document.querySelector("canvas");
      const gl = canvas.getContext("webgl2");
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const adapter = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "?";
      const pixel = new Uint8Array(4);
      const times = [];
      for (let i = 0; i < 130; i += 1) {
        a.setCamera({ angles: [20 + i, 30 + 2 * i, 0], offset: [0, 0, 0], zoom: 1.6 });
        const t0 = performance.now();
        v.draw(true);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        times.push(performance.now() - t0);
      }
      const kept = times.slice(10).sort((x, y) => x - y);
      return { adapter, buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
        median: +kept[kept.length >> 1].toFixed(2), p90: +kept[Math.floor(kept.length * 0.9)].toFixed(2) };
    }, variant);
    console.log(name.padEnd(26), JSON.stringify(variant).padEnd(44), result.median, result.p90);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
