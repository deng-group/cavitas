/**
 * Playing a run's cavity regions or channels: what each display frame costs the page and the card, and what the page holds.
 *
 * Usage: node web/scripts/region-play-step.bench.mjs <document.json> [bundle.html]
 * Env: MODES (regions,channels), BACKENDS (webgpu,webgl), FPS (12), LAPS (2), OUTPUT (json path), CHROME_ARGS (gpu-browser.mjs).
 *
 * The run is played at FPS frames a second, one display frame a requestAnimationFrame, through `setPhase` (the clock's own path),
 * twice over: the first lap meets every frame's fields for the first time, the second plays what the first left. Each display frame
 * records the page's synchronous time (`setPhase` and the draw) and the wait for the card to finish it. Long tasks are summed over each
 * lap, and the JS heap (after a forced collection) and the drawer's GPU bytes are read after each lap.
 */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const [input, bundlePath] = process.argv.slice(2);
if (!input) throw Error("Usage: node web/scripts/region-play-step.bench.mjs <document.json> [bundle.html]");
const document = JSON.parse(fs.readFileSync(input, "utf8"));
const bundle = fs.readFileSync(bundlePath ?? path.resolve(import.meta.dirname, "../../cavitas/studio/assets/cavitas-ui.html"), "utf8");
const modes = (process.env.MODES ?? "regions,channels").split(",");
const backends = (process.env.BACKENDS ?? "webgpu,webgl").split(",");
const fps = Number(process.env.FPS ?? 12);
const laps = Number(process.env.LAPS ?? 2);

const server = http.createServer((request, response) => {
  if (request.url === "/favicon.ico") { response.writeHead(204); response.end(); return; }
  const mode = request.url.slice(1).replace(/\.html$/, "");
  const scene = { ...document, style: { ...document.style, cavityMode: mode, showCavities: true, panelOpen: false, showChrome: false } };
  response.setHeader("content-type", "text/html");
  response.end(bundle.replace("<head>", `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, "\\u003c")};</script>`));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));

const launch = gpuLaunch(["--enable-precise-memory-info", "--js-flags=--expose-gc"]);
const browser = await chromium.launch(launch);
const browserClient = await browser.newBrowserCDPSession();
/** The renderer and GPU processes' proportional set size, MiB, from /proc (the benchmark runs on the machine the browser does). */
const processMemory = async () => {
  const { processInfo } = await browserClient.send("SystemInfo.getProcessInfo");
  const memory = { renderer: 0, gpu: 0 };
  for (const process of processInfo) {
    if (!(process.type in memory)) continue;
    try {
      const pss = /Pss:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${process.id}/smaps_rollup`, "utf8"));
      if (pss) memory[process.type] = Math.max(memory[process.type], Number(pss[1]) / 1024);
    } catch { /* a process that has gone counts nothing */ }
  }
  return memory;
};
const results = [];
try {
  for (const backend of backends) for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript((backend) => {
      window.__CAVITAS_RENDERER__ = backend;
      window.__longTasks = 0;
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__longTasks += entry.duration; }).observe({ type: "longtask", buffered: true });
      if (globalThis.GPUCanvasContext) {
        const configure = GPUCanvasContext.prototype.configure;
        GPUCanvasContext.prototype.configure = function (descriptor) {
          if (this.canvas?.dataset?.backend === "webgpu") window.__benchDevice = descriptor.device;
          return configure.call(this, descriptor);
        };
      }
    }, backend);
    await page.goto(`http://127.0.0.1:${server.address().port}/${mode}.html`);
    await page.waitForFunction((backend) => window.cavitas?.renderer?.() && window.cavitas.renderedBy().backend === backend && window.cavitas.frames > 1, backend, { timeout: 120000 });
    await page.evaluate(async () => { window.cavitas.setCamera({ angles: [20, 30, 0], offset: [0, 0, 0], zoom: 1.2 }); await window.cavitas.settled(); });
    const client = await context.newCDPSession(page);
    const heap = async () => {
      await client.send("HeapProfiler.collectGarbage");
      const metrics = (await client.send("Performance.getMetrics")).metrics;
      return metrics.find((metric) => metric.name === "JSHeapUsedSize").value / 2 ** 20;
    };
    await client.send("Performance.enable");
    const opened = await heap();
    const openedProcesses = await processMemory();
    const run = { backend, mode, openedHeapMiB: opened, openedProcesses, laps: [], errors };
    for (let lap = 0; lap < laps; lap += 1) {
      const profiling = Boolean(process.env.PROFILE);
      if (profiling) { await client.send("Profiler.enable"); await client.send("Profiler.setSamplingInterval", { interval: Number(process.env.PROFILE_US || 1000) }); await client.send("Profiler.start"); }
      const measured = await page.evaluate(async ({ backend, fps, timestamps, steps }) => {
        const api = window.cavitas, viewer = api.renderer(), passes = {};
        const gl = backend === "webgl" ? viewer.getCanvas().getContext("webgl2") : null;
        const frames = api.frames, perStep = Math.max(1, Math.round(60 / fps));
        const cpu = [], gpu = [];
        let peak = performance.memory?.usedJSHeapSize ?? 0;
        window.__longTasks = 0;
        const began = performance.now();
        for (let step = 0; step < Math.min(frames - 1, steps); step += 1) {
          for (let tick = 0; tick < perStep; tick += 1) {
            await new Promise((ready) => requestAnimationFrame(ready));
            const start = performance.now();
            api.setPhase(step, step + 1, tick / perStep);
            let timing = null;
            if (timestamps) timing = await api.webGpuTime(() => viewer.draw(true));
            else viewer.draw(true);
            const sent = performance.now();
            if (timing) for (const [pass, ms] of Object.entries({ ...timing.passes, frame: timing.ms })) (passes[pass] ??= []).push(ms);
            else if (gl) gl.finish();
            else await window.__benchDevice.queue.onSubmittedWorkDone();
            cpu.push(sent - start);
            gpu.push(performance.now() - sent);
            peak = Math.max(peak, performance.memory?.usedJSHeapSize ?? 0);
          }
        }
        const wall = performance.now() - began;
        await new Promise((ready) => setTimeout(ready, 300));
        return { cpu, gpu, wall, ideal: Math.min(frames - 1, steps) * perStep * 1000 / 60, longTasks: window.__longTasks, peakHeapMiB: peak / 2 ** 20,
          gpuBytes: api.webGpuBytes(), backendNow: api.renderedBy().backend, passes };
      }, { backend, fps, timestamps: process.env.TIMESTAMPS === "1" && backend === "webgpu", steps: Number(process.env.STEPS || Infinity) });
      for (const [pass, values] of Object.entries(measured.passes)) {
        const sortedValues = [...values].sort((a, b) => a - b);
        console.log(`  pass ${pass}: median ${sortedValues[values.length >> 1].toFixed(3)} ms, mean ${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(3)} ms`);
      }
      if (profiling) fs.writeFileSync(`${process.env.PROFILE}-${backend}-${mode}-${lap}.cpuprofile`, JSON.stringify((await client.send("Profiler.stop")).profile));
      const sorted = (values) => [...values].sort((a, b) => a - b);
      const quantile = (values, q) => sorted(values)[Math.min(values.length - 1, Math.floor(q * values.length))];
      const sum = (values) => values.reduce((a, b) => a + b, 0);
      const gpuMiB = measured.gpuBytes ? sum(Object.values(measured.gpuBytes)) / 2 ** 20 : null;
      const summary = {
        lap, cpuMean: sum(measured.cpu) / measured.cpu.length, cpuP95: quantile(measured.cpu, 0.95), cpuMax: Math.max(...measured.cpu),
        gpuMean: sum(measured.gpu) / measured.gpu.length, gpuP95: quantile(measured.gpu, 0.95),
        wallMs: measured.wall, idealMs: measured.ideal, longTaskMs: measured.longTasks, peakHeapMiB: measured.peakHeapMiB,
        heapAfterMiB: await heap(), gpuMiB, gpuBytes: measured.gpuBytes, backendNow: measured.backendNow,
        processes: await processMemory(),
      };
      run.laps.push(summary);
      console.log(`${backend} ${mode} lap ${lap}: page ${summary.cpuMean.toFixed(2)} ms (p95 ${summary.cpuP95.toFixed(2)}, max ${summary.cpuMax.toFixed(1)}), card ${summary.gpuMean.toFixed(2)} ms, wall ${summary.wallMs.toFixed(0)}/${summary.idealMs.toFixed(0)} ms, long tasks ${summary.longTaskMs.toFixed(0)} ms, heap ${opened.toFixed(1)}->${summary.heapAfterMiB.toFixed(1)} MiB (peak ${summary.peakHeapMiB.toFixed(1)}), gpu ${gpuMiB?.toFixed(1) ?? "-"} MiB, renderer ${openedProcesses.renderer.toFixed(0)}->${summary.processes.renderer.toFixed(0)} MiB, gpu process ${openedProcesses.gpu.toFixed(0)}->${summary.processes.gpu.toFixed(0)} MiB`);
    }
    if (errors.length) console.log(`errors: ${errors.slice(0, 3).join(" | ")}`);
    results.push(run);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
  if (process.env.OUTPUT) fs.writeFileSync(process.env.OUTPUT, JSON.stringify(results, null, 2));
}
