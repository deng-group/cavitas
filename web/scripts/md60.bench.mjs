/**
 * The million-atom MD frame benchmark (spec/rendering/md60.md): plays a served run and turns the camera at far, mid and
 * close zoom in a typical browser window, and records display intervals, per-pass GPU ms and per-phase page ms from the
 * probe (lib/probe.ts), the card's bytes, and the page heap while loading.
 *
 * Usage: node scripts/md60.bench.mjs URL OUT.json
 * Each view is measured twice: cold, right after load while the run is still streamed, then warm, after playing until
 * every frame is held (warmUp); the warm runs are the acceptance numbers. WARMUP=0 measures cold only, COLD=0 warm only.
 * Env: VIEWS (far,mid,close), SECONDS (8), WARMUP (warm-up cap in s, 180), HEAP_CAP (page heap cap in MB, 2500), SETTINGS (JSON settings patch), W and H (CSS px, 1440x860), LOADONLY=1, BOOT
 * (script run before the page's own: boot switches). With `showPolyhedra` in SETTINGS it waits, up to 240 s, until the
 * hulls the server solves on demand are on the card, so they are measured.
 * The browser is the system Chrome with a throwaway profile named cavitas-bench-profile-*, deleted afterwards, because
 * the page's frame store fills a profile with every frame it fetched.
 */
import { chromium } from 'playwright';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [url, out] = process.argv.slice(2);
const seconds = Number(process.env.SECONDS ?? 8);
const patch = JSON.parse(process.env.SETTINGS ?? '{}');
const views = (process.env.VIEWS ?? 'far,close').split(',');
const zooms = { far: 1, mid: 3, close: 10 };
/**
 * One view measured in the page: the camera set to `zoom`, 2.5 s to settle, then `seconds` of playing and turning.
 * Returns the display intervals (fps, p50, p95, p99, over 20 ms), six timed GPU frames, the probe's playback report and
 * long intervals with the phases inside them, the card's bytes and the page heap.
 */
const measureView = async ({ zoom, seconds }) => {
      const c = window.cavitas;
      c.setCamera({ zoom, angles: [20, 30, 0], offset: [0, 0, 0] });
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      await sleep(2500);
      const from = document.timeline.currentTime; const ticks0 = c.probe()?.ticks.length ?? 0; const times = [];
      const work0 = { ...(c.probe()?.work ?? {}) };
      const longs = [];
      let last = performance.now(), angle = 30;
      const end = last + seconds * 1000;
      await new Promise(done => {
        const step = now => {
          if (now - last > 200) longs.push([last, now]);
          times.push(now - last); last = now; angle += 0.6;
          c.setCamera({ angles: [20, angle, 0] });
          if (now < end) requestAnimationFrame(step); else done();
        };
        requestAnimationFrame(step);
      });
      const gpu = [];
      for (let i = 0; i < 6; i++) { angle += 0.6; gpu.push(await c.webGpuTime(() => c.setCamera({ angles: [20, angle, 0] }))); }
      const sorted = [...times].sort((a, b) => a - b);
      const q = f => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
      return { zoom, frames: times.length, fps: times.length / seconds, p50: q(0.5), p95: q(0.95), p99: q(0.99),
        over20: times.filter(t => t > 20).length, gpu, by: c.renderedBy(), bytes: c.webGpuBytes(),
        heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
        report: (() => { try { const r = c.playbackReport(from); return { gpu: r?.perPresent?.gpu, page: r?.perPresent?.page, presents: r?.presents, missed: r?.missed, uploads: r?.uploads && { calls: r.uploads.calls, p99: r.uploads.p99 } }; } catch (e) { return String(e); } })(), ticks: (c.probe()?.ticks.length ?? 0) - ticks0,
        longs: longs.map(([a, b]) => ({ ms: Math.round(b - a), phases: (c.probe()?.trace ?? []).filter(([t]) => t >= a && t <= b).map(([t, p, ms]) => [Math.round(t - a), p, Math.round(ms * 10) / 10]).filter(([, , ms]) => ms >= 2) })),
        work: Object.fromEntries(Object.entries(c.probe()?.work ?? {}).map(([k, v]) => [k, v - (work0[k] ?? 0)])), held: (c.probe()?.shown ?? []).filter(s => s[0] >= from && s[1] === 'held').length, curve: (c.probe()?.shown ?? []).filter(s => s[0] >= from && s[1] !== 'held').length, opening: c.opening() };
    };

/**
 * Plays at the far zoom until every frame of the run is exact on the page (`frameStream().buffered` one run over all
 * frames, nothing in flight or queued), so a measurement after it is steady rather than waiting for data. Stops early
 * at WARMUP seconds (default 180) or when the page heap passes HEAP_CAP MB (default 2500), so a hold cannot grow the
 * page without limit; the session's RAM watchdog stays the last guard. Returns how long it took, whether every frame
 * was held, and the stream's and heap's state at the end.
 */
async function warmUp(page) {
  const cap = Number(process.env.WARMUP ?? 180) * 1000;
  const heapCap = Number(process.env.HEAP_CAP ?? 2500);
  const t0 = Date.now();
  await page.evaluate(() => window.cavitas.setCamera({ zoom: 1, angles: [20, 30, 0], offset: [0, 0, 0] }));
  for (;;) {
    const state = await page.evaluate(() => {
      const s = window.cavitas.frameStream();
      const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0;
      if (!s) return { whole: true, heap, noStream: true };
      const whole = s.buffered.length === 1 && s.buffered[0][0] === 0 && s.buffered[0][1] === s.count - 1
        && s.requests.inFlight === 0 && s.requests.queued === 0;
      return { whole, heap, held: s.held, budget: s.budget, count: s.count, buffered: s.buffered, requests: s.requests };
    });
    const ms = Date.now() - t0;
    if (state.whole || ms > cap || state.heap > heapCap) {
      console.log('warm-up', (ms / 1000).toFixed(1), 's, whole', state.whole, 'heap', state.heap, 'MB');
      return { ms, ...state, stopped: state.whole ? null : (state.heap > heapCap ? 'heap' : 'time') };
    }
    await page.waitForTimeout(1000);
  }
}

const dir = mkdtempSync(join(tmpdir(), 'cavitas-bench-profile-'));
const ctx = await chromium.launchPersistentContext(dir, {
  channel: 'chrome', headless: process.env.HEADLESS === '1', viewport: { width: Number(process.env.W ?? 1440), height: Number(process.env.H ?? 860) }, deviceScaleFactor: 1.5,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', ...(process.env.WINDOW_POS ? ['--window-position=' + process.env.WINDOW_POS] : ['--window-position=-2400,0']),
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-features=CalculateNativeWinOcclusion', '--enable-webgpu-developer-features'] });
const result = { url, patch, runs: [] };
try {
  const page = await ctx.newPage();
  // BOOT: script run before the page's own, for boot switches (`window.__CAVITAS_BLOCK_CULL__=false`).
  await page.addInitScript((boot) => { window.__CAVITAS_PROBE__ = true; if (boot) (0, eval)(boot); }, process.env.BOOT ?? '');
  page.on('console', m => { if (m.type() === 'error') result.errors = [...(result.errors ?? []), m.text().slice(0, 300)]; });
  const t0 = Date.now();
  // LOADLOG: page heap and card bytes every 3 s while loading, appended to OUT.load.csv
  const loadLog = setInterval(async () => { try { const m = await page.evaluate(() => [performance.memory?.usedJSHeapSize/1048576|0, JSON.stringify(window.cavitas?.webGpuBytes?.() ?? null)]); appendFileSync(out + '.load.csv', (Date.now()-t0) + ',' + m[0] + ',' + m[1] + '\n'); } catch {} }, 3000);
  await page.goto(url);
  await page.waitForFunction(() => window.cavitas, null, { timeout: 300000 });
    await page.waitForFunction(() => window.cavitas.renderedBy()?.drawnAt, null, { timeout: 300000 }).catch(() => {});
  result.readyMs = Date.now() - t0; clearInterval(loadLog);
  await page.evaluate(p => { window.cavitas.setChrome(false); if (Object.keys(p).length) window.cavitas.setSettings(p); }, patch);
  await page.waitForTimeout(3000);
  if (patch.showPolyhedra) {
    await page.waitForFunction(() => (window.cavitas.webGpuBytes().vertices ?? 0) > 65536, null, { timeout: 240000, polling: 2000 }).catch(() => {});
    result.polyhedraMs = Date.now() - t0 - result.readyMs;
  }
  await page.mouse.click(800, 500);
  await page.keyboard.press(' ');
  if (process.env.LOADONLY) { await page.waitForTimeout(20000); result.after = await page.evaluate(() => ({ heap: performance.memory?.usedJSHeapSize/1048576|0, bytes: window.cavitas.webGpuBytes(), opening: window.cavitas.opening() })); }
  const phases = process.env.WARMUP === '0' ? ['cold'] : process.env.COLD === '0' ? ['warm'] : ['cold', 'warm'];
  for (const phase of (process.env.LOADONLY ? [] : phases)) {
    if (phase === 'warm') result.warmup = await warmUp(page);
    for (const view of views) {
      const run = await page.evaluate(measureView, { zoom: zooms[view], seconds });
      Object.assign(run, { view, phase });
      result.runs.push(run);
      console.log(phase, view, 'fps', run.fps.toFixed(1), 'p50', run.p50.toFixed(1), 'p95', run.p95.toFixed(1), 'over20', run.over20);
    }
  }
} finally {
  writeFileSync(out, JSON.stringify(result, null, 1));
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
}
