/**
 * A run opened from its file by `cavitas/io` has every atom of the file in the drawn cell at every frame, where the file's
 * own numbers wrapped into the cell put it, however far a molecule or a lone atom has gone, in a run of one cell and in
 * one whose cell changes (`spec/rendering/lattice-window.md`, "Bodies that travel"); both renderers.
 *   node scripts/stream-io.check.mjs   (after pnpm build:packages; BACKENDS=webgl or webgpu runs one renderer)
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { build } from 'vite';
import { gpuLaunch } from './gpu-browser.mjs';
import { libraryWorkers } from './library-workers.mjs';

const web = resolve(import.meta.dirname, '..'), work = mkdtempSync(join(web, '.stream-io-')), input = join(work, 'index.html');
const number = (value) => value.toFixed(6);
/** A nitrogen molecule and a lone lithium that go three cells and back in a slanted cell that breathes, stored wrapped. */
const breathing = Array.from({ length: 60 }, (_, frame) => {
  const scale = 1 + 0.02 * Math.sin(frame / 5), cell = [[9, 0, 0], [3, 8.5, 0], [1.5, -2, 9.5]].map((row) => row.map((value) => value * scale)), gone = Math.min(frame, 59 - frame) / 10;
  const places = [[0.5, 0.5, 0.5], [0.2 + gone, 0.7 - 0.6 * gone, 0.3], [0.2 + gone, 0.7 - 0.6 * gone, 0.42], [0.8 - 0.7 * gone, 0.2 + 0.9 * gone, 0.9]];
  const lines = places.map((place, site) => [['Au', 'N', 'N', 'Li'][site], ...[0, 1, 2].map((axis) => number(place.reduce((sum, value, row) => sum + (value - Math.floor(value)) * cell[row][axis], 0)))].join(' '));
  return `4\nLattice="${cell.flat().map(number).join(' ')}" Properties=species:S:1:pos:R:3 pbc="T T T"\n${lines.join('\n')}\n`;
}).join('');
const files = { 'stream.extxyz': readFileSync(resolve(web, '../desktop/fixtures/stream.extxyz'), 'utf8'), 'breathing.extxyz': breathing };
/** Each frame's cell and places, as the file writes them. */
const framesOf = (text) => text.split(/^\d+\n(?=Lattice)/m).filter(Boolean).map((frame) => {
  const [head, ...lines] = frame.trim().split('\n'), cell = /Lattice="([^"]+)"/.exec(head)[1].split(/\s+/).map(Number);
  return { cell: [cell.slice(0, 3), cell.slice(3, 6), cell.slice(6, 9)], places: lines.map((line) => line.trim().split(/\s+/).slice(1, 4).map(Number)) };
});

writeFileSync(input, '<!doctype html><html><head><script type="importmap">{"imports":{"cavitas/core":"/core/index.js"}}</script></head><body style="margin:0"><div id="view" style="position:relative;width:480px;height:360px"></div><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, 'entry.ts'), `
  import { mount } from '../src/library/mount';
  window.show = async (text, name) => {
    // As the package is, not bundled again.
    const { open } = await import(/* @vite-ignore */ new URL('/io/index.js', location.href).href);
    const file = await open(new TextEncoder().encode(text), name);
    window.handle = mount(document.getElementById('view'), file.scene, { ...file, settings: { panelOpen: false, transition: 'cut' } });
    await window.handle.ready;
  };
`);
let server, browser;
try {
  await build({ configFile: false, root: work, base: './', logLevel: 'error', plugins: [react(), tailwindcss()], resolve: { alias: [libraryWorkers] }, worker: { format: 'es' }, build: { outDir: join(work, 'out'), target: 'esnext', rollupOptions: { input } } });
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
  server = createServer((request, response) => {
    const asked = new URL(request.url, 'http://x').pathname.replace(/\/$/, '/index.html');
    const path = /^\/(io|core)\//.test(asked) ? join(web, 'packages/cavitas/dist', asked) : join(work, 'out', asked);
    try { response.setHeader('content-type', types[extname(path)] ?? 'application/octet-stream'); response.end(readFileSync(path)); } catch { response.statusCode = 404; response.end(); }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch(gpuLaunch());
  for (const backend of process.env.BACKENDS?.split(',') ?? ['webgl', 'webgpu']) for (const [name, text] of Object.entries(files)) {
    const page = await browser.newPage({ viewport: { width: 480, height: 360 } }), errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((renderer) => { window.__CAVITAS_RENDERER__ = renderer; }, backend);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(([text, name]) => window.show(text, name), [text, name]);
    const drawn = await page.evaluate(async (count) => {
      const said = [];
      for (let frame = 0; frame < count; frame += 1) {
        await window.handle.seek(frame);
        said.push(window.handle.automation().points().map((point) => [...point]));
      }
      return said;
    }, framesOf(text).length);
    framesOf(text).forEach(({ cell, places }, frame) => {
      for (const place of places) {
        // In a face or a hair past it, the copy across is as good.
        const copies = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => [-1, 0, 1].map((c) => place.map((value, axis) => value + a * cell[0][axis] + b * cell[1][axis] + c * cell[2][axis]))));
        const near = (point) => drawn[frame].some((at) => Math.hypot(...at.map((value, axis) => value - point[axis])) < 0.02);
        assert(near(place) || (copies.some(near) && inFace(cell, place)), `${backend}, ${name}, frame ${frame}: no atom at ${place}; drawn ${JSON.stringify(drawn[frame])}`);
      }
    });
    assert.deepEqual(errors, []);
    console.log(`PASS  ${backend}, ${name}: every atom of ${drawn.length} frames is in the cell where the file has it`);
    await page.close();
  }
} finally {
  await browser?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
}

/** Whether a place lies within an angstrom of a face of its cell, where bonded partners decide the side it is drawn on. */
function inFace(cell, place) {
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return [0, 1, 2].some((axis) => {
    const normal = cross(cell[(axis + 1) % 3], cell[(axis + 2) % 3]), size = Math.hypot(...normal);
    const deep = cell[axis].reduce((sum, value, at) => sum + value * normal[at], 0) / size, at = place.reduce((sum, value, step) => sum + value * normal[step], 0) / size;
    return Math.min(Math.abs(at), Math.abs(Math.abs(at) - Math.abs(deep))) < 1;
  });
}
