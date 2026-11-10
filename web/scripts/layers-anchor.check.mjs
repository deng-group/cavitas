/**
 * A tube anchored to two atoms follows them across a run whose cell changes every frame, on both backends.
 *
 * Each frame is taken three times: the tube alone (every atom hidden by a visibility channel), and each of its two
 * atoms alone, drawn by the ordinary atom path, whose outline gives its centre as drawn. Every pixel of the tube must
 * lie within its own half-width of the segment between the two centres, and the tube must reach both.
 *   node scripts/layers-anchor.check.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const root = resolve(import.meta.dirname, '../..');
const python = process.env.PYTHON ?? 'python';
const fixture = JSON.parse(execFileSync(python, ['-c', `
import json
import numpy as np
from ase import Atoms
import cavitas
frames = []
for index in range(6):
    length = 8.0 + 0.6 * index
    frames.append(Atoms("AuCuO2", scaled_positions=[[0.3, 0.3, 0.5], [0.72, 0.64, 0.5], [0.5, 0.15, 0.2], [0.15, 0.85, 0.75]], cell=np.diag([length, 1.1 * length, length]), pbc=True))
tube = {"id": "tube", "primitive": "tube", "points": [{"site": 0, "image": [0, 0, 0]}, {"site": 1, "image": [0, 0, 0]}], "radius": 0.15, "style": {"color": "#ff00ff"}}
pages = {}
for name, shown, primitives in [("tube", [0, 0, 0, 0], [tube]), ("gold", [1, 0, 0, 0], []), ("copper", [0, 1, 0, 0], [])]:
    channel = {"target": "visibility", "values": shown, "threshold": 0.5}
    layer = {"engineApi": "0.1.0", "periodicity": "none", "time": {"mode": "static", "data": {"primitives": primitives, "atomChannels": [channel]}}}
    view = cavitas.View(frames, layers={"anchor": layer})
    pages[name] = {"scene": view.document, "selection": view.selection}
print(json.dumps(pages))
`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));
const ui = readFileSync(resolve(root, 'cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const quiet = { panelOpen: false, showChrome: false, showPanelToggle: false, axes: { show: false } };
const page = (which, backend) => {
  const { scene, selection } = structuredClone(fixture[which]);
  scene.style = { ...scene.style, ...quiet };
  for (const document of selection.documents) document.style = { ...document.style, ...quiet };
  const boot = { __CAVITAS_RENDERER__: backend, __CAVITAS_SCENE__: scene, __CAVITAS_SELECTION__: selection };
  return ui.replace('<head>', `<head><script>Object.assign(window,${JSON.stringify(boot).replace(/</g, '\\u003c')});</script>`);
};

/** Pixel statistics of a capture, worked out in the page: the outline of every strongly coloured pixel, and them. */
const measure = (url) => new Promise((done, fail) => {
  const image = new Image();
  image.onload = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, n = 0;
    const points = [];
    for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
      const at = 4 * (y * image.width + x), rgb = [data[at], data[at + 1], data[at + 2]];
      // The cell's edges and the triad's grey are not colours; an atom and the tube are.
      if (Math.max(...rgb) - Math.min(...rgb) < 60) continue;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); n += 1;
      if (points.length < 40000) points.push([x, y]);
    }
    done({ x: (left + right) / 2, y: (top + bottom) / 2, n, points });
  };
  image.onerror = fail;
  image.src = url;
});

// Served from the loopback address: WebGPU is only offered to a secure context, which a page set on about:blank is not.
let served = '';
const server = createServer((request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(served));
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(gpuLaunch());
const failures = [];
try {
  for (const backend of ['webgl', 'webgpu']) {
    const pages = {};
    for (const which of ['tube', 'gold', 'copper']) {
      const context = await browser.newContext({ viewport: { width: 480, height: 400 }, deviceScaleFactor: 1 });
      const opened = await context.newPage();
      const errors = [];
      opened.on('pageerror', (error) => errors.push(String(error)));
      opened.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      served = page(which, backend);
      await opened.goto(`http://127.0.0.1:${server.address().port}/${which}`);
      await opened.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 120000 });
      await opened.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); });
      pages[which] = { page: opened, errors, context };
    }
    for (const which of ['tube', 'gold', 'copper']) {
      await pages[which].page.waitForFunction((asked) => window.cavitas.renderedBy().backend === asked, backend, { timeout: 60000 });
    }
    const camera = await pages.tube.page.evaluate(() => window.cavitas.camera());
    const members = await pages.tube.page.evaluate(() => window.cavitas.members);
    for (let member = 0; member < members; member += 1) {
      const shots = {};
      for (const which of ['tube', 'gold', 'copper']) {
        shots[which] = await pages[which].page.evaluate(async ({ member, camera }) => {
          window.cavitas.setMember(member);
          await window.cavitas.settled();
          window.cavitas.setCamera(camera);
          await window.cavitas.settled();
          return window.cavitas.capture({ scale: 1, crop: false, margin: 0, density: 1 });
        }, { member, camera });
      }
      if (process.env.OUT) for (const which of ['tube', 'gold', 'copper']) writeFileSync(resolve(process.env.OUT, `${backend}-${member}-${which}.png`), Buffer.from(shots[which].split(',')[1], 'base64'));
      const au = await pages.gold.page.evaluate(measure, shots.gold);
      const cu = await pages.copper.page.evaluate(measure, shots.copper);
      const tube = await pages.tube.page.evaluate(measure, shots.tube);
      const along = [cu.x - au.x, cu.y - au.y], length = Math.hypot(...along), unit = along.map((v) => v / length);
      let off = 0, low = Infinity, high = -Infinity;
      for (const [x, y] of tube.points) {
        const t = (x - au.x) * unit[0] + (y - au.y) * unit[1];
        off = Math.max(off, Math.abs((x - au.x) * unit[1] - (y - au.y) * unit[0]));
        low = Math.min(low, t); high = Math.max(high, t);
      }
      const half = tube.n / Math.max(1, high - low) / 2;
      const row = { backend, member, gold: au.n, copper: cu.n, tube: tube.n, length: +length.toFixed(1), off: +off.toFixed(2), half: +half.toFixed(2), start: +low.toFixed(1), end: +(high - length).toFixed(1) };
      console.log(JSON.stringify(row));
      const placed = au.n > 20 && cu.n > 20 && tube.n > 20 && off <= half + 1.5 && Math.abs(low) <= half + 2 && Math.abs(high - length) <= half + 2;
      if (!placed) failures.push(row);
    }
    for (const which of ['tube', 'gold', 'copper']) {
      assert.deepEqual(pages[which].errors, [], `${backend} ${which} page errors`);
      await pages[which].context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise((closed) => server.close(closed));
}
assert.deepEqual(failures, [], 'the tube left its atoms');
console.log('the anchored tube follows its atoms on every frame of the changing cell, on both backends');
