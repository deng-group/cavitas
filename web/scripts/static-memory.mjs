/** Run alone: byte-based inline admission, sampled renderer RSS and load time. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { gpuLaunch } from "./gpu-browser.mjs";

const folder = mkdtempSync(join(tmpdir(), "cavitas-static-memory-"));
const fixtures = execFileSync("python", [join(import.meta.dirname, "static-memory-fixture.py"), folder, ...process.argv.slice(2)],
  { cwd: resolve(import.meta.dirname, "../.."), encoding: "utf8", maxBuffer: 2**20 }).trim().split("\n").map(JSON.parse);
try {
  for (const fixture of fixtures) {
    const browser = await chromium.launch(gpuLaunch());
    let sample;
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
      const session = await browser.newBrowserCDPSession();
      let peak = 0;
      let highWater = 0;
      const read = async () => {
        const { processInfo } = await session.send("SystemInfo.getProcessInfo");
        let total = 0;
        for (const process of processInfo.filter((process) => process.type === "renderer")) {
          try {
            const status = readFileSync(`/proc/${process.id}/status`, "utf8");
            total += Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0) * 1024;
            highWater = Math.max(highWater, Number(status.match(/^VmHWM:\s+(\d+)/m)?.[1] ?? 0) * 1024);
          } catch { /* Renderer may have exited during the sample. */ }
        }
        peak = Math.max(peak, total);
      };
      await read();
      sample = setInterval(() => { void read().catch(() => {}); }, 25);
      const start = performance.now();
      await page.goto(pathToFileURL(join(folder, `${fixture.name}.html`)).href, { timeout: 120000 });
      await page.waitForFunction(() => document.querySelector("#player")?.hasAttribute("data-ready"), null, { timeout: 120000 });
      const readyMs = performance.now() - start;
      await page.waitForTimeout(1500);
      await read();
      const client = await page.context().newCDPSession(page);
      const heap = await client.send("Runtime.getHeapUsage");
      console.log(JSON.stringify({ ...fixture, chrome: browser.version(), rendererPeakRss: peak, rendererHighWaterRss: highWater,
        heapUsed: heap.usedSize, heapTotal: heap.totalSize, embedderHeap: heap.embedderHeapUsedSize,
        backingStorage: heap.backingStorageSize, readyMs: Math.round(readyMs) }));
    } finally { clearInterval(sample); await browser.close(); }
  }
} finally { rmSync(folder, { recursive: true, force: true }); }
