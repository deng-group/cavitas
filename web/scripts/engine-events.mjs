/** Retained event markers: five browsers × five mounts, exact endpoints/reverse pictures and no geometry churn. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const output = process.argv[2];
if (!output) throw Error('Usage: node scripts/engine-events.mjs OUTPUT');
mkdirSync(output, { recursive: true });
const scene = JSON.parse(readFileSync(resolve(import.meta.dirname, 'contacts.fixture.json'))).document;
const template = { ...scene.cavities[0], label: 'P', tag: undefined, radius: 2, diameter: 4,
  cartesian: [4, 5, 5], fractional: [.4, .5, .5], boundaryImages: [] };
scene.cavities = [template];
const tracked = (label, x, radius, source, event) => ({ label, cartesian: [x, 5, 5],
  fractional: [0, 1, 2].map(axis => x * scene.lattice.inverse[0][axis] + 5 * scene.lattice.inverse[1][axis] + 5 * scene.lattice.inverse[2][axis]),
  radius, source, event, boundaryImages: [] });
const frames = [[tracked('P', 4, 2, [], 'first')],
  [tracked('L', 2.5, 1.3, ['P'], 'split'), tracked('R', 5.5, 1.3, ['P'], 'split')],
  [tracked('M', 4, 2, ['L', 'R'], 'merged')], [tracked('B', 7, 1.2, [], 'born')], []];
const positions = new Float32Array(frames.length * scene.sites.length * 3);
for (let i = 0; i < frames.length; i++) positions.set(scene.sites.flatMap(site => site.cartesian), i * scene.sites.length * 3);
scene.frames = { count: frames.length, sites: scene.sites.length,
  positions: Buffer.from(positions.buffer).toString('base64'), fps: 12, autoplay: false, movingFramework: true,
  cavityTrack: { reference: 0, labels: ['P', 'L', 'R', 'M', 'B'], homes: {},
    policy: { version: 1, digest: '', linkOverlap: .3 }, frames } };
scene.style = { ...scene.style, panelOpen: false, showChrome: false, smoothMotion: false, transitionDuration: 0,
  showCavities: true, labelCavities: true, cavityProbeRadius: 0, showPeriodicCavities: false, showBoundaryCavityImages: false };
const bundle = readFileSync(resolve(import.meta.dirname, '../../cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const html = bundle.replace('<head>', `<head><script>window.__CAVITAS_SCENE__=${JSON.stringify(scene).replace(/</g, '\\u003c')};</script>`);
const server = createServer((_, response) => { response.setHeader('Content-Type', 'text/html'); response.end(html); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const results = [];
try {
  for (let run = 0; run < 5; run++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      for (let repeat = 0; repeat < 5; repeat++) {
        const page = await browser.newPage({ viewport: { width: 640, height: 480 } }), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        try {
          await page.addInitScript(() => {
            window.__engineBuffers = 0;
            const original = WebGL2RenderingContext.prototype.createBuffer;
            WebGL2RenderingContext.prototype.createBuffer = function (...args) { window.__engineBuffers++; return original.apply(this, args); };
          });
          await page.goto(`http://127.0.0.1:${server.address().port}/`);
          await page.evaluate(() => window.cavitas.ready());
          const result = await page.evaluate(async () => {
            const a = window.cavitas, viewer = a.renderer(), gl = viewer.getCanvas().getContext('webgl2');
            const picture = () => {
              viewer.draw(true);
              const p = new Uint8Array(gl.canvas.width * gl.canvas.height * 4);
              gl.readPixels(0, 0, gl.canvas.width, gl.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, p);
              if (gl.getError()) throw Error('GL readback failed');
              return p;
            };
            const changed = (x, y) => {
              let count = 0;
              for (let i = 0; i < x.length; i += 4) if ([0, 1, 2, 3].some(axis => x[i + axis] !== y[i + axis])) count++;
              return count;
            };
            const stills = [];
            for (let frame = 0; frame < 5; frame++) { a.setFrame(frame); await a.settled(); stills.push(picture()); }
            const buffers = window.__engineBuffers, checks = [];
            for (let first = 0; first < 4; first++) {
              const p = [];
              for (const phase of [0, .5, 1]) { a.setPhase(first, first + 1, phase); await a.settled(); p.push(picture()); }
              a.setPhase(first + 1, first, .5); await a.settled();
              checks.push({ first, start: changed(p[0], stills[first]), end: changed(p[2], stills[first + 1]),
                reverse: changed(p[1], picture()), intermediate: changed(p[0], p[1]) });
            }
            return { checks, buffersBefore: buffers, buffersAfter: window.__engineBuffers };
          });
          for (const check of result.checks) {
            assert.equal(check.start, 0, `step ${check.first} start endpoint`);
            assert.equal(check.end, 0, `step ${check.first} end endpoint`);
            assert.equal(check.reverse, 0, `step ${check.first} reverse picture`);
            assert.ok(check.intermediate > 0, `step ${check.first} must visibly animate`);
          }
          assert.equal(result.buffersAfter, result.buffersBefore, 'ordinary event interpolation allocated geometry');
          assert.deepEqual(errors, []);
          results.push({ run, repeat, ...result });
          writeFileSync(resolve(output, 'results.json'), JSON.stringify(results, null, 2));
          console.log(`PASS event endpoints, reverse, presence and retained buffers ${run + 1}/${repeat + 1}`);
          if (run === 0 && repeat === 0) for (const phase of [0, .5, 1]) {
            await page.evaluate(async phase => { window.cavitas.setPhase(0, 1, phase); await window.cavitas.settled(); }, phase);
            await page.screenshot({ path: resolve(output, `split-${phase}.png`) });
          }
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(done => server.close(done)); }
