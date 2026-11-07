/**
 * How a run whose cell changes moves on screen while it plays, measured rather than looked at (user, 2026-11-07:
 * "I can see structure shaking"; "now the whole thing is shaking even more").
 *
 * The run is the app's own: its frame documents, written by
 * `cargo run -p cavitas-desktop --example frame_documents -- RUN DIR DAMPING` once with a damping of 1 (`RAW`) and once
 * smoothed (`SMOOTH`). A stub host hands them to the Workspace as the app's `seek_file` does, by the damping asked for.
 * The run plays with periodic context on, and at every animation frame every drawn atom is projected to the screen.
 *
 * Reported for each setting: the step an atom makes on screen from one animation frame to the next, and its jitter
 * (the second difference: how much that step changes from one animation frame to the next), as medians and 95th
 * percentiles in CSS pixels, with the frames the playhead reached.
 *
 * Usage: RAW=dir SMOOTH=dir node scripts/run-playback.mjs
 */
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { gpuLaunch } from "./gpu-browser.mjs";

const web = resolve(import.meta.dirname, "..");
const load = (dir) => readdirSync(dir).filter((name) => name.endsWith(".json")).sort().map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
const raw = load(process.env.RAW);
const smooth = load(process.env.SMOOTH);
const work = mkdtempSync(join(web, ".run-playback-"));
writeFileSync(join(work, "index.html"), '<!doctype html><html><body style="margin:0"><div id="ws" style="position:fixed;inset:0"></div><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, "entry.ts"), `
  import { mountWorkspace } from '../src/index';
  import { madePaneScenes } from '../src/shell/PaneRoot';
  import { currentViewerHandle } from '../src/viewer/handle';
  import { usePlayback } from '../src/state/playback';
  import { useScene } from '../src/state/store';
  import { windowRuntime } from '../src/state/runtime';
  const docs = await (await fetch('./docs.json')).json();
  const asked: number[] = [];
  const host = {
    async open() {
      return { id: 'run', title: 'md_N10.traj', scene: structuredClone(docs.raw[0]),
        run: { count: docs.raw.length, scene: async (frame: number, options?: { cellDamping: number }) => {
          asked.push(options?.cellDamping ?? 1);
          return structuredClone((options?.cellDamping ?? 1) > 1 ? docs.smooth[frame] : docs.raw[frame]);
        } } };
    },
    close() {}, requestOpen() {}, async recent() { return []; }, async ask() { return 2; },
  };
  const handle = mountWorkspace(document.querySelector('#ws') as HTMLElement, host, { theme: 'light' });
  const scene = () => madePaneScenes().find(Boolean)!;
  const record = async (settings: Record<string, unknown>, ms: number) => {
    const runtime = scene();
    usePlayback.of(windowRuntime()).getState().setPlaying(false);
    useScene.of(runtime).getState().patch({ showPeriodicContext: true, ...settings });
    await new Promise((done) => setTimeout(done, 800));
    const samples: number[][] = [];
    const frames: number[] = [];
    const rebuilds: number[] = [];
    const gaps: number[] = [];
    let last = performance.now();
    const unwatch = useScene.of(runtime).subscribe((state, previous) => { if (state.rebuildMs !== previous.rebuildMs) rebuilds.push(state.rebuildMs); });
    usePlayback.of(windowRuntime()).getState().setPlaying(true);
    const began = performance.now();
    await new Promise<void>((done) => {
      const tick = () => {
        const viewer = currentViewerHandle(runtime);
        const now = performance.now(); gaps.push(now - last); last = now;
        if (viewer) {
          const points = viewer.drawnPoints();
          samples.push(points.flatMap((point) => { const at = viewer.viewer.project(point); return [at.x, at.y]; }));
          frames.push(usePlayback.of(windowRuntime()).getState().index);
        }
        if (performance.now() - began < ms) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    usePlayback.of(windowRuntime()).getState().setPlaying(false);
    unwatch();
    return { samples, frames, rebuilds, gaps };
  };
  Object.assign(window, { handle, host, record, asked });
`);
writeFileSync(join(work, "docs.json"), JSON.stringify({ raw, smooth }));

const quantile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(q * (sorted.length - 1))] ?? NaN; };
let server, browser;
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, "src/state/composer-worker-factory.lib.ts") }] },
    build: { lib: false, minify: false, sourcemap: false, target: "es2022", outDir: join(work, "out"), rollupOptions: { input: join(work, "index.html"), external: () => false } }, logLevel: "warn" });
  writeFileSync(join(work, "out", "docs.json"), JSON.stringify({ raw, smooth }));
  server = createServer((request, response) => {
    const path = request.url.split("?")[0];
    const file = resolve(work, "out", path === "/" ? "index.html" : path.slice(1));
    try {
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json" })[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  browser = await chromium.launch(gpuLaunch(["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"]));
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // Every shader compiled, by its source, so a program built anew on each frame shows as many sources that differ.
  await page.addInitScript(() => {
    const compiled = [];
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      const original = proto.shaderSource;
      proto.shaderSource = function (shader, source) { compiled.push({ at: performance.now(), source }); return original.call(this, shader, source); };
    }
    window.__compiled = compiled;
  });
  page.on("pageerror", (error) => console.log(`page error: ${error}`));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.handle && window.record);
  await page.evaluate(() => window.handle.ready);
  await page.evaluate(() => window.handle.open("/runs/md_N10.traj"));
  await page.waitForTimeout(2500);
  const idleRate = await page.evaluate(() => new Promise((done) => { let n = 0; const began = performance.now();
    const tick = () => { n += 1; if (performance.now() - began < 2000) requestAnimationFrame(tick); else done(n / 2); }; requestAnimationFrame(tick); }));
  console.log(`animation frames a second with nothing playing: ${idleRate}`);
  const profiling = Boolean(process.env.PROFILE);
  const cdp = profiling ? await page.context().newCDPSession(page) : null;
  for (const [name, settings] of [["raw", { smoothMotion: false }], ["smoothed", { smoothMotion: true, smoothMotionDamping: 40 }], ["raw again", { smoothMotion: false }]]) {
    if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    const { samples, frames, rebuilds, gaps } = await page.evaluate(({ settings }) => window.record(settings, 6000), { settings });
    if (cdp) {
      const { profile } = await cdp.send("Profiler.stop");
      // Self time and total (inclusive) time per function, over the whole recording.
      const byId = new Map(profile.nodes.map((node) => [node.id, node]));
      const parent = new Map();
      for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
      const self = new Map(), total = new Map();
      const dt = profile.timeDeltas; let i = 0;
      for (const id of profile.samples) {
        const ms = (dt[i++] ?? 0) / 1000;
        const node = byId.get(id); const key = (n) => `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`;
        self.set(key(node), (self.get(key(node)) ?? 0) + ms);
        const seen = new Set(); let at = id;
        while (at !== undefined) { const n = byId.get(at); const k = key(n); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) ?? 0) + ms); } at = parent.get(at); }
      }
      const top = (map, n) => [...map].filter(([k]) => !/^\((program|idle|root|garbage collector)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(6)} ms  ${k}`).join("\n");
      const special = [...self].filter(([k]) => /^\((program|idle|root|garbage collector)\)/.test(k)).map(([k, v]) => `${k.split(" ")[0]} ${v.toFixed(0)} ms`).join(", ");
      console.log(`--- ${name}: ${special}`);
      console.log(`--- ${name}: self time\n${top(self, 15)}\n--- ${name}: total time\n${top(total, 30)}`);
    }
    const steps = [], jitter = [];
    for (let t = 2; t < samples.length; t += 1) {
      const [a, b, c] = [samples[t - 2], samples[t - 1], samples[t]];
      if (a.length !== c.length || b.length !== c.length) continue;
      for (let i = 0; i < c.length; i += 2) {
        steps.push(Math.hypot(c[i] - b[i], c[i + 1] - b[i + 1]));
        jitter.push(Math.hypot(c[i] - 2 * b[i] + a[i], c[i + 1] - 2 * b[i + 1] + a[i + 1]));
      }
    }
    const reached = new Set(frames).size;
    console.log(`          rebuilds ${rebuilds.length}, rebuild ms median ${quantile(rebuilds, 0.5).toFixed(1)} 95% ${quantile(rebuilds, 0.95).toFixed(1)}; animation frame gap ms median ${quantile(gaps, 0.5).toFixed(1)} 95% ${quantile(gaps, 0.95).toFixed(1)}`);
    console.log(`${name.padEnd(9)} animation frames ${samples.length}, run frames reached ${reached}, step median ${quantile(steps, 0.5).toFixed(2)} px 95% ${quantile(steps, 0.95).toFixed(2)}, jitter median ${quantile(jitter, 0.5).toFixed(2)} 95% ${quantile(jitter, 0.95).toFixed(2)}`);
  }
  if (process.env.SHADERS) {
    const compiled = await page.evaluate(() => window.__compiled.map((one) => one.source));
    const counts = new Map();
    for (const source of compiled) counts.set(source, (counts.get(source) ?? 0) + 1);
    console.log(`shaders compiled ${compiled.length}, distinct sources ${counts.size}`);
    // Group the sources by their first lines past the shared prelude, so a family compiled many times stands out.
    const families = new Map();
    for (const source of counts.keys()) {
      const body = source.split("\n").filter((line) => !/^#(define|version|extension)|precision|^\s*$/.test(line)).slice(0, 3).join(" | ").slice(0, 160);
      families.set(body, (families.get(body) ?? 0) + 1);
    }
    for (const [body, n] of [...families].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`${String(n).padStart(4)} distinct  ${body}`);
    writeFileSync(process.env.SHADERS, JSON.stringify([...counts.keys()]));
  }
  console.log("windows asked of the host:", JSON.stringify([...new Set(await page.evaluate(() => window.asked))]));
} finally {
  await browser?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
}
