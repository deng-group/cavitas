/**
 * One layer reaches every surface and draws the same picture from each.
 *
 * - A page that imports only `@cavitas/studio`: the layer set through `handle.layers.set` and the same layer carried
 *   by the notebook's document (`View(layers=...)`) give the same capture, pixel for pixel.
 * - The offline page `View.export` writes draws it, as the live page does.
 * - A page opened again on the same structure brings back the layer it was left with.
 *   node scripts/layers-surfaces.check.mjs   (after pnpm build and pnpm build:lib)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..'), root = resolve(web, '..');
const work = mkdtempSync(join(web, '.layers-surfaces-'));
const exported = join(work, 'offline.html');
const fixture = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-c', `
import json, sys
import numpy as np
from ase import Atoms
import cavitas
atoms = Atoms("AuCuO2", scaled_positions=[[0.3, 0.3, 0.5], [0.72, 0.64, 0.5], [0.5, 0.15, 0.2], [0.15, 0.85, 0.75]], cell=np.diag([8.0, 8.8, 8.0]), pbc=True)
tube = {"id": "tube", "primitive": "tube", "points": [{"site": 0, "image": [0, 0, 0]}, {"site": 1, "image": [0, 0, 0]}], "radius": 0.3, "style": {"color": "#ff00ff"}}
layer = {"engineApi": "0.1.0", "periodicity": "none", "time": {"mode": "static", "data": {"primitives": [tube]}}}
quiet = {"panel_open": False, "show_chrome": False, "show_panel_toggle": False}
plain = cavitas.View(atoms, **quiet)
layered = cavitas.View(atoms, layers={"anchor": layer}, **quiet)
layered.export(sys.argv[1])
print(json.dumps({"plain": plain.document, "layered": layered.document, "layer": layer}))
`, exported], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));

const pages = {
  'studio.html': '<html><body style="margin:0"><div id="view" style="width:480px;height:400px"></div><script type="module" src="./entry.js"></script></body></html>',
  'ui.html': readFileSync(resolve(root, 'cavitas/studio/assets/cavitas-ui.html'), 'utf8'),
  'offline.html': readFileSync(exported, 'utf8'),
};
writeFileSync(join(work, 'studio.html'), pages['studio.html']);
writeFileSync(join(work, 'entry.js'), `import { mount } from '@cavitas/studio';
const fixture = ${JSON.stringify(fixture)};
const how = new URL(location.href).searchParams.get('how');
window.handle = mount(document.querySelector('#view'), how === 'notebook' ? fixture.layered : fixture.plain);
window.drawn = handle.ready.then(async () => {
  if (how === 'handle') await handle.layers.set('anchor', fixture.layer);
  const a = handle.automation();
  await a.ready(); await a.settled();
  return a.capture({ scale: 1, crop: false, margin: 0, density: 1 });
});`);

/** How many pixels of a capture are the tube's magenta, worked out in the page. */
const magenta = (url) => new Promise((done, fail) => {
  const image = new Image();
  image.onload = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let count = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] > 150 && data[at + 1] < 90 && data[at + 2] > 150) count += 1;
    done(count);
  };
  image.onerror = fail;
  image.src = url;
});

let server, browser;
const failures = [];
try {
  await build({ configFile: false, root: work, resolve: { alias: { '@cavitas/studio': join(web, 'dist-lib/index.js') } },
    build: { outDir: 'out', rollupOptions: { input: join(work, 'studio.html') } }, logLevel: 'warn' });
  let boot = '';
  server = createServer((request, response) => {
    const path = request.url.split('?')[0].slice(1);
    if (path === 'ui.html') return response.writeHead(200, { 'Content-Type': 'text/html' }).end(pages['ui.html'].replace('<head>', `<head>${boot}`));
    if (path === 'offline.html') return response.writeHead(200, { 'Content-Type': 'text/html' }).end(pages['offline.html']);
    const file = resolve(work, 'out', path);
    if (!file.startsWith(join(work, 'out') + '/')) return response.writeHead(403).end();
    try {
      response.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const address = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(gpuLaunch());

  const studio = {};
  for (const how of ['handle', 'notebook']) {
    const page = await browser.newPage({ viewport: { width: 480, height: 400 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`${address}/studio.html?how=${how}`);
    studio[how] = { capture: await page.evaluate(() => window.drawn), page, errors };
  }
  const tube = await studio.handle.page.evaluate(magenta, studio.handle.capture);
  const same = studio.handle.capture === studio.notebook.capture;
  console.log(JSON.stringify({ surface: 'studio', tube, same }));
  if (!(tube > 500 && same)) failures.push('the handle and the notebook drew the layer differently on a Studio-only page');
  for (const how of ['handle', 'notebook']) {
    if (studio[how].errors.length) failures.push(`${how} page errors: ${studio[how].errors.join(' | ')}`);
    await studio[how].page.close();
  }

  const shoot = async (context, path) => {
    const page = await context.newPage();
    await page.goto(`${address}/${path}`);
    await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 120000 });
    const capture = await page.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); return window.cavitas.capture({ scale: 1, crop: false, margin: 0, density: 1 }); });
    const count = await page.evaluate(magenta, capture);
    await page.close();
    return count;
  };
  const context = await browser.newContext({ viewport: { width: 480, height: 400 } });
  boot = `<script>Object.assign(window,${JSON.stringify({ __CAVITAS_SCENE__: fixture.layered }).replace(/</g, '\\u003c')});</script>`;
  const live = await shoot(context, 'ui.html');
  const offline = await shoot(context, 'offline.html');
  console.log(JSON.stringify({ surface: 'offline', live, offline }));
  if (!(live > 500 && Math.abs(offline - live) <= live * 0.02)) failures.push(`the offline page drew ${offline} tube pixels against the live page's ${live}`);

  // The live page above was left with the layer; the same structure opened again without one brings it back.
  await new Promise((settle) => setTimeout(settle, 1000));
  boot = `<script>Object.assign(window,${JSON.stringify({ __CAVITAS_SCENE__: fixture.plain }).replace(/</g, '\\u003c')});</script>`;
  const reopened = await shoot(context, 'ui.html');
  console.log(JSON.stringify({ surface: 'session', reopened }));
  if (!(Math.abs(reopened - live) <= live * 0.02)) failures.push(`the reopened page drew ${reopened} tube pixels against the ${live} it was left with`);
  await context.close();
} finally {
  await browser?.close();
  if (server) await new Promise((closed) => server.close(closed));
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
console.log('the layer draws the same from the handle, the notebook, the offline page and a reopened session');
