/** Warmed paired A/B/B/A blocks on the same million-site typed-column scene. Raw samples are retained. */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { loadavg, hostname } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { gpuLaunch } from './gpu-browser.mjs';

const [baseArg, candidateArg, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node scripts/engine-frame-times.mjs BASE_BUNDLE CANDIDATE_BUNDLE OUTPUT.json');
const bundles = [baseArg, candidateArg].map(file => readFileSync(resolve(file), 'utf8'));
const scene = JSON.parse(readFileSync(resolve(import.meta.dirname, 'contacts.fixture.json'))).document;
const median = samples => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)];
const blocks = [], warmups = [], reports = [];
const metadata = { host: hostname(), started: new Date().toISOString(), hashes: bundles.map(bundle => createHash('sha256').update(bundle).digest('hex')),
  baseCommit: process.env.BASE_COMMIT ?? null,
  candidateCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim(),
  driverHash: createHash('sha256').update(readFileSync(import.meta.filename)).digest('hex'),
  node: process.version, gpuArgs: process.env.CHROME_ARGS,
  gpu: execFileSync('nvidia-smi', ['--query-gpu=name,driver_version', '--format=csv,noheader'], { encoding: 'utf8' }).trim() };
let fixture, streamOrigin, streamDescriptor;
async function startStream() {
  fixture = spawn('python', ['-u', resolve(import.meta.dirname, 'engine-stream-fixture.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const ready = await new Promise((done, reject) => {
    let stdout = '', stderr = '';
    fixture.stderr.on('data', chunk => { stderr += chunk; });
    fixture.on('exit', code => reject(Error(`stream fixture exited ${code}: ${stderr}`)));
    fixture.stdout.on('data', chunk => {
      stdout += chunk;
      const line = stdout.split('\n')[0];
      if (stdout.includes('\n')) { try { done(JSON.parse(line)); } catch (error) { reject(error); } }
    });
  });
  streamOrigin = `http://127.0.0.1:${ready.port}`;
  streamDescriptor = ready.stream;
}
const server = createServer(async (request, response) => {
  if (request.url.startsWith('/frames/')) {
    try {
      const result = await fetch(streamOrigin + request.url);
      const bytes = Buffer.from(await result.arrayBuffer());
      if (response.destroyed) return;
      response.writeHead(result.status, { 'Content-Type': result.headers.get('content-type') ?? 'application/octet-stream' });
      response.end(bytes);
    } catch { if (!response.headersSent && !response.destroyed) response.writeHead(502).end(); }
    return;
  }
  response.setHeader('Content-Type', 'text/html');
  response.end(bundles[Number(request.url.slice(1))] ?? bundles[0]);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch(gpuLaunch());
metadata.browser = browser.version();
const save = () => writeFileSync(output, JSON.stringify({ metadata, warmups, blocks, reports }, null, 2));
try {
  for (const state of (process.env.STATES?.split(',') ?? ['absent', 'idle', 'active', 'followed'])) for (const projection of ['orthographic', 'perspective']) {
    if (state === 'followed') await startStream();
    const pages = [], errors = [];
    try {
      for (let arm = 0; arm < 2; arm++) {
        const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
        pages.push(page); page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({ template, state, projection, stream }) => {
          const scene = structuredClone(template), repeat = 22, base = template.sites;
          const count = repeat ** 3 * base.length;
          const cartesian = new Float32Array(count * 3), fractional = new Float32Array(count * 3), symbolOf = new Uint8Array(count);
          const symbols = [...new Set(base.map(site => site.symbol))];
          const matrix = template.lattice.matrix.map(row => row.map(value => value * repeat));
          const inverse = template.lattice.inverse.map(row => row.map(value => value / repeat));
          let index = 0;
          for (let x = 0; x < repeat; x++) for (let y = 0; y < repeat; y++) for (let z = 0; z < repeat; z++) {
            for (const site of base) {
              const f = site.fractional.map((value, axis) => (value + [x, y, z][axis]) / repeat);
              for (let axis = 0; axis < 3; axis++) {
                fractional[3 * index + axis] = f[axis];
                cartesian[3 * index + axis] = f[0] * matrix[0][axis] + f[1] * matrix[1][axis] + f[2] * matrix[2][axis];
              }
              symbolOf[index++] = symbols.indexOf(site.symbol);
            }
          }
          Object.assign(scene, { version: 10, title: '', sites: { count, symbols, symbolOf, cartesian, fractional },
            bonds: [], crossBonds: [], copies: [], guests: [], guestIndices: [], polyhedra: [], frames: undefined,
            cavities: state === 'absent' ? [] : template.cavities,
            lattice: { ...template.lattice, matrix, inverse, lengths: template.lattice.lengths.map(value => value * repeat),
              volume: template.lattice.volume * repeat ** 3 },
            style: { ...template.style, projection, panelOpen: false, showChrome: false, showCavities: state === 'active' || state === 'followed',
              showPolyhedra: false, showBonds: false, showPeriodicCavities: false, repeat: [1, 1, 1] } });
          if (state === 'followed') {
            scene.frames = { count: 4, sites: count, positions: cartesian, stream, fps: 12, autoplay: false, movingFramework: true,
              cavityTrack: { reference: 0, labels: template.cavities.map(item => item.label),
                homes: {}, policy: { version: 1, digest: '', linkOverlap: .3 },
                frames: Array.from({ length: 4 }, (_, frame) => template.cavities.map(item => {
                  const position = item.cartesian.map((value, axis) => value + (axis === 0 ? frame * .1 : 0));
                  return { label: item.label, cartesian: position, radius: item.radius, source: [item.label], event: 'carried', boundaryImages: [],
                    fractional: [0, 1, 2].map(axis => position[0] * inverse[0][axis] + position[1] * inverse[1][axis] + position[2] * inverse[2][axis]) };
                })) } };
          }
          window.__CAVITAS_SCENE__ = scene;
          window.__engineState = state;
          if (state === 'followed') window.__CAVITAS_COMPOSER__ = 'worker';
          window.__CAVITAS_POINTS__ = 1;
          window.__engineDevices = new Set();
          const configure = GPUCanvasContext.prototype.configure;
          GPUCanvasContext.prototype.configure = function (descriptor) {
            window.__engineDevices.add(descriptor.device); return configure.call(this, descriptor);
          };
        }, { template: scene, state, projection, stream: streamDescriptor });
        await page.goto(`http://127.0.0.1:${server.address().port}/${arm}`);
        try {
          await page.waitForFunction(() => window.cavitas?.renderedBy()?.pointsAt, null,
            { timeout: Number(process.env.READY_TIMEOUT ?? 120000) });
        } catch (error) {
          console.error(JSON.stringify({ state, arm, errors, status: await page.evaluate(() => ({
            body: document.body.innerText.slice(0, 1500), rendered: window.cavitas?.renderedBy?.(),
            opening: window.cavitas?.opening?.(),
          })) }, null, 2));
          throw error;
        }
        if (state === 'followed') {
          for (let frame = 0; frame < 4; frame++) {
            await page.evaluate(frame => window.cavitas.setFrame(frame), frame);
            await page.waitForFunction(frame => window.cavitas.frameStream()?.exact(frame), frame, { timeout: 120000 });
          }
        }
        await page.evaluate(() => window.cavitas.settled());
      }
      for (const path of ['whole', 'close']) {
        const measure = async (page, warmup = false) => page.evaluate(async ({ warmup, path }) => {
          const a = window.cavitas, viewer = a.renderer(), initial = viewer.getView();
          const gl = viewer.getCanvas().getContext('webgl2');
          const yieldTask = (() => { const channel = new MessageChannel(); let waiting;
            channel.port1.onmessage = () => waiting(); return () => new Promise(done => { waiting = done; channel.port2.postMessage(0); }); })();
          const cpu = [], complete = [], began = performance.now();
          let index = 0;
          do {
            for (let i = 0; i < 60; i++, index++) {
              const angle = i / 60 * 2 * Math.PI, ax = .3 + .2 * Math.sin(angle), ay = .4 + .3 * Math.cos(angle);
              viewer.stand([...initial.slice(0, 3), initial[3] * (path === 'close' ? .2 : 1),
                Math.sin(ax) * Math.cos(ay), Math.cos(ax) * Math.sin(ay), Math.sin(ax) * Math.sin(ay), Math.cos(ax) * Math.cos(ay)]);
              const start = performance.now();
              if (window.__engineState === 'followed') a.setPhase(1, 2, i / 60);
              viewer.draw(true); cpu.push(performance.now() - start);
              await Promise.all([...window.__engineDevices].map(device => device.queue.onSubmittedWorkDone()));
              const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
              while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) await yieldTask();
              gl.deleteSync(fence); complete.push(performance.now() - start);
            }
          } while (warmup && performance.now() - began < 3000);
          viewer.stand(initial);
          return { cpu, complete, rendered: a.renderedBy(), sites: window.__CAVITAS_SCENE__.sites.count };
        }, { warmup, path });
        for (let arm = 0; arm < 2; arm++) { await pages[arm].bringToFront(); warmups.push({ state, projection, path, arm, ...await measure(pages[arm], true) }); }
        for (let block = 0; block < 7; block++) {
          const loadBefore = loadavg();
          const medians = [];
          for (const arm of [0, 1, 1, 0]) {
            await pages[arm].bringToFront();
            const result = await measure(pages[arm]);
            blocks.push({ state, projection, path, block, arm, ...result });
            medians.push(median(result.complete)); save();
          }
          const result = { state, projection, path, block, medians, loadBefore, loadAfter: loadavg() };
          reports.push(result); console.log(JSON.stringify(result));
        }
      }
      if (errors.length) throw Error(errors.join('\n'));
    } finally {
      for (const page of pages) await page.close();
      if (fixture) {
        const ended = new Promise(done => fixture.once('exit', done));
        fixture.stdin.end(); await ended;
        try { execFileSync('ps', ['-p', String(fixture.pid), '-o', 'pid='], { stdio: 'pipe' }); throw Error('stream fixture still running'); }
        catch (error) { if (error.status !== 1) throw error; }
        fixture = undefined;
      }
    }
  }
} finally { save(); await browser.close(); await new Promise(done => server.close(done)); }
