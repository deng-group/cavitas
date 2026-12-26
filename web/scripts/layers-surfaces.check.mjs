/**
 * One layer reaches every surface and draws the same picture from each.
 *
 * - A page that imports only `cavitas`: the layer set through `handle.layers.set` and the same layer carried
 *   by the notebook's document (`View(layers=...)`) give the same capture, pixel for pixel.
 * - The offline page `View.export` writes draws it, as the live page does.
 * - A page opened again on the same structure brings back the layer it was left with.
 * - A run whose layers are numpy arrays of every frame: the page Python serves them to asks for one frame at a time, and
 *   on a frame and between two draws what the exported page, which holds them all, draws, in both renderers.
 * - The same layers set through `view.layers` on a page already open draw what the page opened with them does, and their
 *   arrays are asked for a frame at a time too.
 *   node scripts/layers-surfaces.check.mjs   (after pnpm build and pnpm build:lib)
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';
import { createInterface } from 'node:readline';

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
layer = {"engineApi": "0.2.0", "periodicity": "none", "time": {"mode": "static", "data": {"primitives": [tube]}}}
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
writeFileSync(join(work, 'entry.js'), `import { mount } from 'cavitas';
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

/** A run with a moving path, spheres and atom colours, its arrays served by the process that made them. */
const kernel = spawn(process.env.PYTHON ?? 'python', ['-W', 'ignore', '-c', `
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
from ase import Atoms
import cavitas
from cavitas import shapes
from cavitas.studio import stream_serving
FRAMES = 12
atoms = Atoms("AuCuO2", scaled_positions=[[0.3, 0.3, 0.5], [0.72, 0.64, 0.5], [0.5, 0.15, 0.2], [0.15, 0.85, 0.75]], cell=np.diag([8.0, 8.8, 8.0]), pbc=True)
frames = np.stack([atoms.positions + 0.1 * index for index in range(FRAMES)])
turn = np.linspace(0, 6, 400)[None, :] + 0.4 * np.arange(FRAMES)[:, None]
path = np.stack([4 + 3 * np.cos(turn), 4 + 3 * np.sin(turn), np.broadcast_to(np.linspace(1, 7, 400), turn.shape)], axis=-1)
view = cavitas.View(cavitas.Trajectory(atoms, frames), cavities=(), panel_open=False, show_chrome=False, show_panel_toggle=False)
balls = path[:, ::40] + [0.0, 0.0, 0.5]
def draw(on):
    on.layers.set("path", shapes.tube(path, radius=0.3, values=turn, range=[0, 11], map=["#1b3a8f", "#f2f2f2", "#b3202a"]))
    on.layers.set("balls", shapes.spheres(balls, radius=0.4, color="#ff00ff"))
    on.layers.set("atoms", shapes.atom_colors(np.arange(FRAMES * 4, dtype=float).reshape(FRAMES, 4), map="turbo"))
opened = {backend: cavitas.View(cavitas.Trajectory(atoms, frames), cavities=(), panel_open=False, show_chrome=False, show_panel_toggle=False) for backend in ("webgl", "webgpu")}
for one in opened.values():
    one.serve()
draw(view)
view.export(sys.argv[1])
open(sys.argv[2], "w").write(view._fetching_page(urls=["frames"], live=True))
class Frames(BaseHTTPRequestHandler):
    def do_GET(self):
        stream_serving.route(self)
    def log_message(self, *_):
        pass
server = ThreadingHTTPServer(("127.0.0.1", 0), Frames)
import threading
threading.Thread(target=server.serve_forever, daemon=True).start()
print("ready", server.server_address[1], *(one.url for one in opened.values()), flush=True)
for line in sys.stdin:
    draw(opened[line.strip()])
    print("drawn", flush=True)
`, join(work, 'run-offline.html'), join(work, 'run-served.html')], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'] });
const said = createInterface({ input: kernel.stdout });
const [kernelPort, ...openedUrls] = await new Promise((done, fail) => {
  // A served view says where it is, too.
  said.on('line', (line) => { if (line.startsWith('ready ')) done(line.split(' ').slice(1)); });
  kernel.once('exit', (code) => fail(new Error(`the run's pages were not made (${code})`)));
});

let server, browser;
const asked = [];
const failures = [];
try {
  await build({ configFile: false, root: work, resolve: { alias: { 'cavitas': join(web, 'dist-lib/index.js') } },
    build: { outDir: 'out', rollupOptions: { input: join(work, 'studio.html') } }, logLevel: 'warn' });
  let boot = '';
  server = createServer(async (request, response) => {
    const path = request.url.split('?')[0].slice(1);
    if (path.startsWith('frames/')) {
      if (path.includes('/layer/')) asked.push(path.split('/layer/')[1]);
      const piece = await fetch(`http://127.0.0.1:${kernelPort}/${path}`);
      return response.writeHead(piece.status, { 'Content-Type': piece.headers.get('content-type') ?? 'application/octet-stream' }).end(Buffer.from(await piece.arrayBuffer()));
    }
    if (path.startsWith('run-')) return response.writeHead(200, { 'Content-Type': 'text/html' }).end(readFileSync(join(work, path), 'utf8').replace('<head>', `<head>${boot}`));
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

  for (const backend of ['webgl', 'webgpu']) {
    boot = `<script>window.__CAVITAS_RENDERER__ = '${backend}';</script>`;
    const pictures = {}, reads = {};
    for (const kind of ['served', 'offline', 'opened']) {
      const own = await browser.newContext({ viewport: { width: 480, height: 400 } }), page = await own.newPage(), errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      asked.length = 0;
      page.on('request', (request) => { if (kind === 'opened' && request.url().includes('/layer/')) asked.push(request.url().split('/layer/')[1]); });
      if (kind === 'opened') await page.addInitScript((backend) => { window.__CAVITAS_RENDERER__ = backend; }, backend);
      await page.goto(kind === 'opened' ? openedUrls[backend === 'webgl' ? 0 : 1] : `${address}/run-${kind}.html`);
      await page.waitForFunction(() => window.cavitas?.renderer?.(), null, { timeout: 120000 });
      await page.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); });
      await page.waitForFunction((backend) => { window.cavitas.renderer().draw(true); return window.cavitas.renderedBy().backend === backend; }, backend, { timeout: 120000, polling: 250 });
      if (kind === 'opened') {
        const drawn = new Promise((done, fail) => { said.on('line', (line) => { if (line === 'drawn') done(); }); kernel.once('exit', (code) => fail(new Error(`view.layers failed on the open page (${code})`))); });
        kernel.stdin.write(`${backend}\n`);
        await drawn;
        await page.evaluate(() => window.cavitas.settled());
      }
      reads[kind] = [...new Set(asked)];
      pictures[kind] = [];
      for (const [frame, phase] of [[0, 0], [5, 0], [6, 0.4], [11, 0], [2, 0.7]]) pictures[kind].push(await page.evaluate(async ([frame, phase]) => {
        const c = window.cavitas;
        if (phase) c.setPhase(frame, frame + 1, phase); else c.setFrame(frame);
        await c.settled();
        return c.capture({ scale: 1, crop: false, margin: 0, density: 1 });
      }, [frame, phase]));
      if (errors.length) failures.push(`${kind} ${backend} page errors: ${errors.join(' | ')}`);
      if (process.env.OUT) pictures[kind].forEach((url, at) => writeFileSync(join(process.env.OUT, `run-${kind}-${backend}-${at}.png`), Buffer.from(url.split(',')[1], 'base64')));
      await own.close();
    }
    const same = pictures.served.map((picture, at) => picture === pictures.offline[at]), later = pictures.opened.map((picture, at) => picture === pictures.offline[at]), whole = reads.served.filter((read) => !read.includes('/')), first = Math.max(...reads.served.map((read) => Number(read.split('/')[1])));
    console.log(JSON.stringify({ surface: 'served run', backend, same, later, laterReads: reads.opened.length, distinct: new Set(pictures.served).size, readsAtFirst: reads.served.length, first }));
    if (same.includes(false) || new Set(pictures.served).size !== same.length) failures.push(`${backend}: the served run and its exported page differ`);
    if (later.includes(false) || !reads.opened.length || reads.opened.some((read) => !read.includes('/')) || reads.opened.length >= 3 * 12) failures.push(`${backend}: layers set on an open page draw another picture, or were not read a frame at a time (${reads.opened})`);
    if (!reads.served.length || whole.length || first > 11 || reads.served.length >= 3 * 12) failures.push(`${backend}: the served run's arrays were not read a frame at a time (${reads.served})`);
  }
} finally {
  kernel.kill();
  await browser?.close();
  if (server) await new Promise((closed) => server.close(closed));
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
console.log('the layer draws the same from the handle, the notebook, the offline page and a reopened session');
