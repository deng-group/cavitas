/**
 * What a layer's pieces cost and look like, in both renderers, on a page built from this tree's own sources:
 *
 * - a redraw as the camera turns sends nothing for the layer, and costs the page no more than the scene without it;
 * - a sphere is shaded, not flat, and a sphere layer at the atoms' own places and sizes is the atoms' picture;
 * - a path through three cells is drawn whole, meets with no seam, and is closed where the cut plane crosses it;
 * - a layer of kind `cell` stays inside the displayed cells;
 * - what `hit` answers is what the picture shows.
 * - on the points path, shapes fixed to atoms stand on them and a click finds the shown ones alone.
 *   node scripts/layers-pieces.check.mjs [webgl|webgpu]      SPHERES=1000000 OUT=<folder for pictures>
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..'), root = resolve(web, '..');
const work = mkdtempSync(join(web, '.layers-surfaces-'));
const backends = process.argv[2] ? [process.argv[2]] : ['webgl', 'webgpu'];
const SPHERES = Number(process.env.SPHERES ?? 1_000_000);
const fixture = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-c', `
import json, warnings
import numpy as np
from ase import Atoms
import cavitas
from cavitas.colors import element_color
warnings.simplefilter("ignore")
atoms = Atoms("AuCuO2", positions=[[2, 2, 2], [5, 5, 5], [8, 3, 6], [3, 7.5, 8]], cell=np.diag([10.0, 10.0, 10.0]), pbc=True)
scene = cavitas.View(atoms, cavities=(), saturation=1).document
print(json.dumps({"scene": scene, "sites": scene["sites"], "colours": [element_color(symbol) for symbol in atoms.symbols]}))
`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));

// The boot values an HTML page's own entry reads, set before a module of the studio asks for one.
writeFileSync(join(work, 'boot.ts'), `import { setHtmlBoot } from ${JSON.stringify(join(web, 'src/state/html-boot.ts'))}; if (location.search.includes('points')) setHtmlBoot({ __CAVITAS_POINTS__: 0 });`);
writeFileSync(join(work, 'entry.ts'), `import './boot'; export * from ${JSON.stringify(join(web, 'src/index.ts'))}; export * as shapes from ${JSON.stringify(join(web, 'src/engine/layers/shapes.ts'))};`);
writeFileSync(join(work, 'page.html'), '<html><body style="margin:0"><div id="view" style="width:480px;height:400px"></div><script>window.__CAVITAS_RENDERER__ = new URL(location.href).searchParams.get("backend");</script><script type="module">import * as studio from "./out/index.js"; window.studio = studio;</script></body></html>');

/** In the page: the calls every step uses. */
const helpers = () => {
  window.sent = 0;
  const gl = WebGL2RenderingContext.prototype;
  for (const name of ['texImage2D', 'texSubImage2D', 'bufferData', 'bufferSubData']) {
    const own = gl[name];
    gl[name] = function (...args) { window.sent += args.findLast((value) => ArrayBuffer.isView(value))?.byteLength ?? 0; return own.apply(this, args); };
  }
  if (window.GPUQueue) {
    const own = GPUQueue.prototype.writeBuffer;
    GPUQueue.prototype.writeBuffer = function (buffer, offset, data, from, count) { window.sent += count === undefined ? data.byteLength : count * (data.BYTES_PER_ELEMENT ?? 1); return own.call(this, buffer, offset, data, from, count); };
  }
  /** Page time and bytes of a redraw as the camera turns. */
  window.turned = (count) => {
    const viewer = auto.renderer(), times = [];
    window.sent = 0;
    for (let at = 0; at < count; at += 1) {
      viewer.silently(() => viewer.rotate(1, 'y'));
      const began = performance.now();
      viewer.draw(); times.push(performance.now() - began);
    }
    return { ms: times.sort((a, b) => a - b)[count >> 1], bytes: window.sent / count };
  };
  window.pixels = async () => {
    const image = await createImageBitmap(await (await fetch(await auto.capture({ scale: 1, crop: false, margin: 0, density: 1 }))).blob());
    const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
  };
  /** Settled, and drawn again: atoms' rows read back off the card reach the draw after. */
  window.redrawn = async () => { await auto.settled(); await new Promise((done) => setTimeout(done, 500)); auto.renderer().draw(); await auto.settled(); };
  window.held = {};
  window.keep = async (name) => { held[name] = await pixels(); };
  window.differs = (a, b, by) => { const [x, y] = [held[a].data, held[b].data]; let count = 0; for (let at = 0; at < x.length; at += 4) if ([0, 1, 2, 3].some((channel) => Math.abs(x[at + channel] - y[at + channel]) > by)) count += 1; return count; };
  window.quiet = { panelOpen: false, showChrome: false, showPanelToggle: false, axes: { show: false }, showUnitCell: false, showOutline: false, fog: 0 };
};

const failures = [];
const check = (backend, what, held, said) => { console.log(JSON.stringify({ backend, what, ...said })); if (!held) failures.push(`${backend}: ${what} ${JSON.stringify(said)}`); };
let server, browser;
try {
  await build({ configFile: false, root: web, base: './', logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [react(), tailwindcss()], worker: { format: 'es' },
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, 'src/state/composer-worker-factory.lib.ts') }] },
    build: { outDir: join(work, 'out'), emptyOutDir: true, lib: { entry: join(work, 'entry.ts'), formats: ['es'], fileName: () => 'index.js' } } });
  server = createServer((request, response) => {
    const file = resolve(work, `.${request.url.split('?')[0]}`);
    if (!file.startsWith(`${work}/`)) return response.writeHead(403).end();
    try { response.writeHead(200, { 'Content-Type': { '.js': 'text/javascript', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file)); } catch { response.writeHead(404).end(); }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  browser = await chromium.launch(gpuLaunch());
  for (const backend of backends) {
    const page = await browser.newPage({ viewport: { width: 480, height: 400 }, deviceScaleFactor: 1 }), errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    const start = async (query) => {
      await page.goto(`http://127.0.0.1:${server.address().port}/page.html?backend=${backend}${query}`);
      await page.waitForFunction(() => window.studio);
      await page.evaluate(helpers);
      await page.evaluate(async (scene) => {
        window.handle = studio.mount(document.querySelector('#view'), scene, { settings: quiet });
        await handle.ready; window.auto = handle.automation();
        await auto.ready(); await auto.settled();
      }, fixture.scene);
      await page.waitForFunction((asked) => auto.renderedBy().backend === asked, backend, { timeout: 60000 });
    };
    await start('');
    const run = (work, arg) => page.evaluate(work, arg);
    const shoot = async (name) => { if (process.env.OUT) writeFileSync(join(process.env.OUT, `${backend}-${name}.png`), Buffer.from((await run(() => auto.capture({ scale: 1, crop: false, margin: 0, density: 1 }))).split(',')[1], 'base64')); };
    const alone = await run(() => { turned(5); return turned(30); });

    for (const count of [1000, 10000]) {
      await run(async (count) => {
        const points = new Float32Array(count * 3);
        for (let at = 0; at < count; at += 1) { const turn = 40 * at / count; points.set([5 + 4 * Math.cos(turn), 5 + 4 * Math.sin(turn), 10 * at / count], at * 3); }
        await handle.layers.set('path', studio.shapes.tube(points, { radius: 0.1, values: points.filter((_, at) => at % 3 === 2) }));
        await auto.settled(); turned(5);
      }, count);
      const now = await run(() => turned(30));
      // WebGPU writes its frame's and its groups' uniforms every frame: a group more, and no rows.
      check(backend, `a ${count}-point tube turning`, now.bytes - alone.bytes <= (backend === 'webgpu' ? 256 : 0) && now.ms - alone.ms < 0.5, { ms: +now.ms.toFixed(2), alone: +alone.ms.toFixed(2), bytes: now.bytes - alone.bytes });
    }
    await run(() => handle.layers.remove('path'));
    const set = await run(async (count) => {
      let seed = 1;
      const points = new Float32Array(count * 3).map(() => 10 * ((seed = (seed * 16807) % 2147483647) / 2147483647)), began = performance.now();
      await handle.layers.set('many', studio.shapes.spheres(points, { radius: 0.04, color: '#336699', periodicity: 'none' }));
      auto.renderer().draw();
      return performance.now() - began;
    }, SPHERES);
    await run(() => auto.settled()); await run(() => pixels());
    const many = await run(() => { turned(1); return turned(3); });
    check(backend, `${SPHERES} spheres`, many.bytes - alone.bytes <= (backend === 'webgpu' ? 256 : 0) && many.ms - alone.ms < 1, { setMs: Math.round(set), ms: +many.ms.toFixed(2), bytes: many.bytes - alone.bytes });
    await run(() => handle.layers.remove('many'));

    // A sphere's shades, and a layer at the atoms' own places and sizes against the atoms themselves.
    await run(() => {
      window.at = ([x, y, z]) => { const { x: across, y: down } = auto.renderer().project([x, y, z]); return [across, down]; };
      window.away = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
      auto.setCamera({ angles: [20, 30, 0] });
    });
    for (const projection of ['orthographic', 'perspective']) {
      const seen = await run(async ({ sites, colours, projection }) => {
        auto.setSettings({ projection });
        await auto.settled(); await keep('atoms');
        const hits = [];
        for (const site of sites) hits.push(await auto.hit(...at(site.cartesian)));
        // Read off the first picture, whose depth is even: under perspective WebGL's depth steps are coarse far from the camera.
        const radii = window.radii ??= hits.map((hit, index) => Math.round(1e4 * away(hit.point, sites[index].cartesian)) / 1e4);
        const palette = colours.map((color, value) => ({ value, color, label: sites[value].symbol }));
        await handle.layers.set('balls', studio.shapes.spheres({ sites: [0, 1, 2, 3] }, { radius: radii, values: [0, 1, 2, 3], palette, periodicity: 'none' }));
        auto.setSettings({ frameworkOpacity: 0 }); await auto.settled(); await keep('layer');
        const over = await auto.hit(...at(sites[1].cartesian));
        const shades = new Set(), { data } = held.layer;
        for (let index = 0; index < data.length; index += 4) if (data[index + 3] === 255) shades.add([...data.slice(index, index + 3)].join());
        auto.setSettings({ frameworkOpacity: 1 }); await handle.layers.remove('balls'); await auto.settled();
        return { by: auto.renderedBy().backend, over: `${over?.layer} ${over?.number}`, off: differs('atoms', 'layer', 1), shades: shades.size, radii, atoms: hits.map((hit) => [hit.kind, hit.site, ...hit.image].join(' ')) };
      }, { ...fixture, projection });
      check(backend, `spheres at the atoms, ${projection}`, seen.off === 0 && seen.over === 'balls 1' && seen.shades >= 30 && seen.atoms.every((atom, index) => atom === `atom ${index} 0 0 0`), seen);
    }

    // A layer's values on the atoms: coloured as the same values on pieces are, read back in full by a click, and not found where they hide the atom.
    const valued = await run(async ({ sites }) => {
      auto.setSettings({ projection: 'orthographic' });
      const values = [0.1234567, 0.5, 0.75, 1], out = {}, all = { sites: [0, 1, 2, 3] };
      const ways = { list: { map: ['#1b3a8f', '#f2f2f2', '#b3202a'], range: [0, 1] }, name: { map: 'viridis', range: [0, 1] }, palette: { palette: values.map((value, index) => ({ value, color: ['#d1495b', '#00798c', '#edae49', '#66a182'][index], label: `kind ${index}` })) } };
      for (const [name, way] of Object.entries(ways)) {
        await handle.layers.set('values', studio.shapes.atomColors(values, way)); await redrawn(); await keep('atoms');
        const hit = await auto.hit(...at(sites[0].cartesian));
        await handle.layers.remove('values');
        await handle.layers.set('balls', studio.shapes.spheres(all, { radius: radii, values, ...way, periodicity: 'none' }));
        auto.setSettings({ frameworkOpacity: 0 }); await redrawn(); await keep('layer');
        auto.setSettings({ frameworkOpacity: 1 }); await handle.layers.remove('balls'); await auto.settled();
        // WebGPU keeps an atom's colour in 8 bits before it is lit, so it is rounded once more than a piece's.
        out[name] = { off: differs('atoms', 'layer', 2), value: hit?.values?.[0]?.value, target: hit?.values?.[0]?.target };
      }
      await handle.layers.set('hidden', { engineApi: '0.2.0', periodicity: 'none', time: { mode: 'static', data: { primitives: [], atomChannels: [{ target: 'visibility', values: [1, 0, 1, 1], threshold: 0.5 }] } } });
      await redrawn();
      const hidden = await auto.hit(...at(sites[1].cartesian)), shown = await auto.hit(...at(sites[0].cartesian));
      await handle.layers.remove('hidden'); await auto.settled();
      return { ...out, hidden: hidden && `${hidden.kind} ${hidden.site}`, shown: shown && `${shown.kind} ${shown.site}` };
    }, fixture);
    check(backend, 'values on the atoms', ['list', 'name', 'palette'].every((name) => valued[name].off === 0 && valued[name].target === 'color' && Math.abs(valued[name].value - 0.1234567) < 1e-7) && valued.hidden !== 'atom 1' && valued.shown === 'atom 0', valued);

    // A path through three cells: whole, without seams, and closed where the plane cuts it.
    const path = await run(async () => {
      const points = Array.from({ length: 29 }, (_, index) => [index - 9, 5, 8]);
      auto.setSettings({ projection: 'perspective' }); auto.setCamera({ angles: [0, 0, 0], zoom: 0.4 });
      await handle.layers.set('path', studio.shapes.tube([points[0], points[28]], { radius: 0.6, color: '#d1495b' })); await auto.settled(); await keep('one');
      await handle.layers.set('path', studio.shapes.tube(points, { radius: 0.6, color: '#d1495b' })); await auto.settled(); await keep('joined');
      const ends = [await auto.hit(...at([-9, 5, 8])), await auto.hit(...at([18.9, 5, 8]))];
      // Two stretches meet within WebGL's depth step under perspective, so either may show there: a few levels, never a crease.
      return { seams: differs('one', 'joined', 10), ends: ends.map((hit) => hit && [hit.kind, hit.layer, hit.shape, hit.number].join(' ')) };
    });
    check(backend, 'a path through three cells', path.seams === 0 && path.ends[0] === 'piece path tube 0' && path.ends[1] === 'piece path tube 27', path);
    await shoot('path');
    const cut = await run(async () => {
      auto.setSettings({ cut: { hkl: [1, 0, 0], distance: 2 } }); auto.setCamera({ angles: [0, -60, 0], zoom: 1 }); await auto.settled();
      const plane = auto.cutPlane().point[0], hits = [];
      for (const [y, z] of [[5, 8], [5.4, 8], [5, 8.4], [4.7, 7.7]]) hits.push(await auto.hit(...at([plane, y, z])));
      const past = await auto.hit(...at([plane + 5, 5, 8]));
      await keep('cut');
      const { data, width } = held.cut, colours = new Set();
      for (const [y, z] of [[5, 8], [5.4, 8], [5, 8.4], [4.7, 7.7]]) { const [across, down] = at([plane, y, z]).map(Math.floor); colours.add([...data.slice(4 * (down * width + across), 4 * (down * width + across) + 3)].join()); }
      auto.setSettings({ cut: null });
      return { plane, off: Math.max(...hits.map((hit) => (hit?.kind === 'piece' ? Math.abs(hit.point[0] - plane) : Infinity))), past: past && past.kind, colours: colours.size };
    });
    check(backend, 'the cut path is closed by a flat face', cut.off < 0.02 && cut.past !== 'piece' && cut.colours === 1, cut);
    await shoot('uncut');
    await run(() => handle.layers.remove('path'));

    // One cell's worth of pieces crossing its faces: every image that reaches in, and nothing outside.
    const wrapped = await run(async () => {
      auto.setSettings({ projection: 'orthographic' }); auto.setCamera({ angles: [0, 0, 0] });
      await handle.layers.set('corner', studio.shapes.spheres([[0, 0, 9.5], [23, 5, 9]], { radius: 1.5, color: '#66a182', periodicity: 'cell' })); await auto.settled(); await keep('cell');
      const corners = [];
      for (const [x, y] of [[0.4, 0.4], [9.6, 0.4], [0.4, 9.6], [9.6, 9.6], [3, 5]]) corners.push((await auto.hit(...at([x, y, 9.5])))?.layer);
      const box = auto.cellBox(), { data, width } = held.cell;
      let outside = 0;
      for (let index = 0; index < data.length; index += 4) {
        const across = index / 4 % width, down = Math.floor(index / 4 / width);
        if (data[index + 3] && data[index + 1] > data[index] + 20 && (across + 1 < box.left - 1 || across > box.right + 1 || down + 1 < box.top - 1 || down > box.bottom + 1)) outside += 1;
      }
      await handle.layers.remove('corner');
      return { corners, outside };
    });
    check(backend, 'a layer of kind cell', wrapped.corners.every((layer) => layer === 'corner') && wrapped.outside === 0, wrapped);

    // What a click answers against what the picture shows, wherever one thing fills a pixel's neighbours too.
    const clicks = await run(async () => {
      const { shapes } = studio, inks = { ball: [220, 40, 40], path: [40, 190, 60], arrow: [50, 70, 220], mesh: [220, 60, 210] }, hex = (ink) => `#${ink.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
      auto.setSettings({ projection: 'perspective' }); auto.setCamera({ angles: [25, 35, 0] });
      await handle.layers.set('grey', shapes.atomColors([0, 0, 0, 0], { palette: [{ value: 0, color: '#808080', label: 'atom' }] }));
      await handle.layers.set('ball', shapes.spheres([[2, 8, 8], [6, 1, 3]], { radius: [1.6, 1.2], color: hex(inks.ball) }));
      await handle.layers.set('path', shapes.tube([[1, 1, 9], [4, 1, 9], [5, 3, 9], [8, 3, 9], [9, 6, 9]], { radius: 0.6, color: hex(inks.path) }));
      await handle.layers.set('arrow', shapes.arrows([[1, 5, 9]], [[6, 9, 3]], { radius: 0.4, headLength: 2, headRadius: 1, color: hex(inks.arrow), opacity: 0.99 }));
      await handle.layers.set('mesh', shapes.mesh([[6, 6, 9], [9.5, 3, 9.5], [9.5, 9.5, 8]], [0, 1, 2], { color: hex(inks.mesh) }));
      await redrawn();
      const { data, width, height } = await pixels();
      const named = (across, down) => {
        const [r, g, b, a] = data.slice(4 * (down * width + across), 4 * (down * width + across) + 4);
        if (a === 0) return null;
        if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return 'atom';
        return Object.entries(inks).map(([name, ink]) => [name, (ink[0] * r + ink[1] * g + ink[2] * b) / Math.hypot(...ink) / Math.hypot(r, g, b)]).sort((x, y) => y[1] - x[1])[0][0];
      };
      const wrong = [], met = {};
      let seed = 7, asked = 0;
      const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      while (asked < 300) {
        const across = 1 + Math.floor(next() * (width - 2)), down = 1 + Math.floor(next() * (height - 2)), shown = named(across, down);
        if ((shown === null && next() < 0.8) || ![-1, 0, 1].every((x) => [-1, 0, 1].every((y) => named(across + x, down + y) === shown))) continue;
        asked += 1; met[shown] = (met[shown] ?? 0) + 1;
        const hit = await auto.hit(across + 0.5, down + 0.5), answer = hit && (hit.kind === 'atom' ? 'atom' : hit.layer);
        if (answer !== shown || hit && away(at(hit.point), [across + 0.5, down + 0.5]) > 1) wrong.push([across, down, shown, answer]);
      }
      return { met, wrong: wrong.slice(0, 8), count: wrong.length };
    });
    check(backend, 'a click answers what is drawn', clicks.count === 0 && Object.keys(clicks.met).length >= 5, clicks);
    await shoot('clicks');
    if (backend === 'webgpu') {
      const anchored = () => run(async ({ sites }) => {
        window.at = ([x, y, z]) => { const { x: across, y: down } = auto.renderer().project([x, y, z]); return [across, down]; };
        auto.setCamera({ angles: [20, 30, 0] });
        await handle.layers.set('path', studio.shapes.tube({ sites: [0, 2, 3] }, { radius: 0.4, color: '#d1495b', periodicity: 'none' }));
        await handle.layers.set('hidden', { engineApi: '0.2.0', periodicity: 'none', time: { mode: 'static', data: { primitives: [], atomChannels: [{ target: 'visibility', values: [1, 0, 1, 1], threshold: 0.5 }] } } });
        await redrawn(); await redrawn();
        const middle = sites[0].cartesian.map((value, axis) => (value + sites[2].cartesian[axis]) / 2), said = (hit) => hit && `${hit.kind} ${hit.layer ?? hit.site} ${hit.number ?? ''}`;
        const points = auto.renderedBy().pointsRefused?.join() ?? 'meshes';
        return { points, picture: Array.from((await pixels()).data), between: said(await auto.hit(...at(middle))), hidden: said(await auto.hit(...at(sites[1].cartesian))), shown: said(await auto.hit(...at(sites[3].cartesian))) };
      }, fixture);
      await start('&meshes'); const { picture: meshes, ...asMeshes } = await anchored();
      await start('&points'); const { picture: points, ...asPoints } = await anchored();
      let off = 0;
      for (let index = 0; index < meshes.length; index += 4) if ([0, 1, 2].some((channel) => Math.abs(meshes[index + channel] - points[index + channel]) > 24)) off += 1;
      await shoot('points');
      check(backend, 'shapes fixed to atoms on the points path', asPoints.points === '' && asMeshes.points === 'meshes' && off < 60 && asPoints.between === 'piece path 0' && asPoints.hidden === null && asMeshes.hidden === null && asPoints.shown === asMeshes.shown, { off, asPoints, asMeshes });
    }
    check(backend, 'the page', errors.length === 0, { errors: errors.slice(0, 4) });
    await page.close();
  }
} finally {
  await browser?.close();
  if (server) await new Promise((closed) => server.close(closed));
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
console.log('layer pieces hold');
