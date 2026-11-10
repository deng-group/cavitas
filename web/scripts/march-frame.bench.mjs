/** Warm, paired A/B/B/A march frames against saved base bundles.
 * BASELINE=<bundle directory> node scripts/march-frame.bench.mjs
 * Raw completion samples and separate GPU intervals are retained. Never run beside a browser suite.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hostname, loadavg } from 'node:os';
import { harness, median, hash, documents } from './march-harness.mjs';

const output = resolve(process.env.OUT ?? 'artifacts/march-frame/result.json');
mkdirSync(dirname(output), { recursive: true });
const samples = Number(process.env.SAMPLES ?? 32), blocks = Number(process.env.BLOCKS ?? 3);
const zooms = (process.env.ZOOMS ?? '1').split(',').map(Number);
const modes = (process.env.MODES ?? 'regions,channels').split(',');
const control = process.env.CONTROL === '1';
assert.ok(samples >= 16 && blocks >= 3);
const gpu = () => ({ load: loadavg(), at: new Date().toISOString(), gpu: execFileSync('nvidia-smi',
  ['--query-gpu=name,driver_version,pstate,utilization.gpu,clocks.gr,temperature.gpu,power.draw', '--format=csv,noheader'], { encoding: 'utf8' }).trim(),
  processes: execFileSync('nvidia-smi', [], { encoding: 'utf8' }) });
const h = await harness(), result = { hashes: h.hashes, host: hostname(), flags: process.env.CHROME_ARGS,
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), initial: gpu(),
  method: 'Queue-completion wall time and independent GPU pass timestamps. Paired ABBA after stable warmup; density uses matched micro-pans to invalidate retained overlays. Atom coverage is disabled equally in both arms to keep subpixel scenes on WebGPU.',
  driver: hash(readFileSync(import.meta.filename)),
  fixtures: Object.fromEntries([...new Set(modes.map(mode => mode === 'density' ? (process.env.DENSITY_FIXTURE ?? 'density') : 'alf'))]
    .map(name => [name, hash(readFileSync(resolve(documents, `${name}.json`)))])),
  control, zooms, modes, residency: [], warmups: [], blocks: [], summaries: [] };
const save = () => writeFileSync(output, JSON.stringify(result, null, 2));
async function batch(page, count, diagnostic = false) {
  return page.evaluate(async ({ count, diagnostic }) => {
    const a = window.cavitas, viewer = a.renderer(), values = [];
    const heldX = viewer.subject.position.x;
    const pass = window.__fieldBenchPass ?? 'region-surface';
    if (a.renderedBy().backend !== 'webgpu' || !window.__marchDevice) throw Error('hardware drawer not observed: ' + JSON.stringify({
      rendered: a.renderedBy(), observed: Boolean(window.__marchDevice), errors: window.__marchErrors,
    }));
    for (let i = 0; i < count; i++) {
      await window.__marchDevice.queue.onSubmittedWorkDone();
      // Draw the same held field in every arm; no animation clock or extraction is involved.
      const submitted = window.__marchSubmits;
      if (window.__fieldBenchMoving) {
        viewer.subject.position.x = heldX + (i % 2 ? 1 : -1) * .0001;
        viewer.subject.updateMatrixWorld(true);
      }
      if (diagnostic) {
        const timing = await a.webGpuTime(() => viewer.draw(true));
        if (!timing || !(timing.passes[pass] > 0)) throw Error('missing surface timestamps: ' + pass);
        values.push(timing);
      } else {
        const began = performance.now(); viewer.draw(true);
        await window.__marchDevice.queue.onSubmittedWorkDone();
        values.push(performance.now() - began);
        if (window.__marchSubmits - submitted !== 1) throw Error('sample did not present exactly one frame');
      }
    }
    if (window.__fieldBenchMoving) { viewer.subject.position.x = heldX; viewer.subject.updateMatrixWorld(true); }
    if (window.__marchErrors.length) throw Error(window.__marchErrors.join('\n'));
    return values;
  }, { count, diagnostic });
}
async function warm(page, key, arm) {
  await page.bringToFront();
  const began = Date.now(), windows = [];
  let stable = 0;
  while (Date.now() - began < 2500 || stable < 3) {
    const values = await batch(page, samples), mid = median(values), previous = windows.at(-1)?.median;
    stable = previous && Math.abs(mid - previous) / previous < .08 ? stable + 1 : 0;
    windows.push({ median: mid, values });
    if (Date.now() - began > 90000) throw Error(`warmup did not stabilize: ${key}/${arm}`);
  }
  result.warmups.push({ key, arm, stable, elapsed: Date.now() - began, windows }); save();
}
try {
  for (const size of [[1440, 900], [2880, 1800]]) for (const cavityMode of modes) for (const zoom of zooms) {
    const key = `${cavityMode}/${size.join('x')}/${zoom}`, opened = {};
    const density = cavityMode === 'density', pass = density ? 'density-surface' : 'region-surface';
    try {
      for (const arm of ['A', 'B']) {
        opened[arm] = await h.open(control ? 'A' : arm, { size, name: density ? (process.env.DENSITY_FIXTURE ?? 'density') : 'alf',
          style: density ? { showCavities: false, showVolume: true, volumeMode: 'surface' }
            : { cavityMode, regionOutline: 'edges', labelCavities: false }, observe: true, boot: { __CAVITAS_COVERAGE__: false } });
        await opened[arm].page.evaluate(async ({ zoom, pass, moving }) => {
          window.__fieldBenchPass = pass; window.__fieldBenchMoving = moving;
          window.cavitas.setCamera({ zoom }); await window.cavitas.settled();
        }, { zoom, pass, moving: process.env.MOVING === '1' || density });
        result.residency.push({ key, arm, ...await opened[arm].page.evaluate(() => ({
          fields: window.cavitas.renderer().fieldDetails?.() ?? [], ledger: window.cavitas.webGpuBytes?.() ?? null,
        })) }); save();
        await warm(opened[arm].page, key, arm);
      }
      for (let block = 0; block < blocks; block++) {
        const rows = [], state = gpu();
        for (const arm of ['A', 'B', 'B', 'A']) {
          const page = opened[arm].page; await page.bringToFront();
          // Rewarm after switching the visible arm; record stability instead of assuming it.
          await warm(page, `${key}/block-${block}`, arm);
          const values = await batch(page, samples);
          const diagnostics = await batch(page, 8, true);
          const passes = [...new Set(diagnostics.flatMap(t => Object.keys(t.passes)))];
          rows.push({ arm, median: median(values), gpuMedian: median(diagnostics.map(t => t.ms)),
            surfaceMedian: median(diagnostics.map(t => t.passes[pass])),
            passMedians: Object.fromEntries(passes.map(p => [p, median(diagnostics.map(t => t.passes[p] ?? 0))])), values, diagnostics });
        }
        result.blocks.push({ key, block, rows, state, after: gpu() }); save();
      }
      for (const item of Object.values(opened)) { assert.deepEqual(item.errors, []); assert.deepEqual(item.outside, []); }
      const rows = result.blocks.filter(b => b.key === key);
      const metrics = Object.fromEntries(['median', 'gpuMedian', 'surfaceMedian'].map(metric => {
        const paired = rows.map(({ rows }) => {
          const a = (rows[0][metric] + rows[3][metric]) / 2, b = (rows[1][metric] + rows[2][metric]) / 2;
          return { a, b, relative: (b - a) / a,
            repeatNoise: Math.max(Math.abs(rows[0][metric] - rows[3][metric]) / a, Math.abs(rows[1][metric] - rows[2][metric]) / b) };
        });
        const relative = median(paired.map(p => p.relative));
        const noise = Math.max(...paired.map(p => p.repeatNoise));
        return [metric, { paired, relative, observedNoise: noise, unchangedWithinNoise: Math.abs(relative) <= noise }];
      }));
      const summary = { key, metrics, unchangedWithinNoise: Object.values(metrics).every(m => m.unchangedWithinNoise) };
      result.summaries.push(summary); save(); console.log(JSON.stringify(summary));
    } finally { for (const item of Object.values(opened)) await item.close(); }
  }
  if (!process.env.ZOOMS || control) assert.ok(result.summaries.every(s => s.unchangedWithinNoise), 'frame-time difference exceeds observed repeat noise');
} finally { result.final = gpu(); save(); await h.close(); }
