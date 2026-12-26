/**
 * A layer's field surface as WebGL draws it (`spec/engine/field-surface-and-mesh.md`): no GL error while it is drawn and
 * turned, nothing left of the frame before, and at each pose the picture WebGPU draws, over the face of the cell too,
 * where the grid is read from its other side.
 *   node scripts/field-surface-webgl.check.mjs [folder]   (after pnpm build; writes the pictures into `folder`)
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..'), folder = process.argv[2] && resolve(process.argv[2]);
if (folder) mkdirSync(folder, { recursive: true });
const bundle = readFileSync(process.env.BUNDLE ?? resolve(web, '../cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const { document } = JSON.parse(readFileSync(join(web, 'scripts/contacts.fixture.json'), 'utf8'));

/** A Gaussian about `centre` on a grid of `shape`, periodic. */
const field = (shape, centre, level, opacity) => {
  const values = [];
  for (let x = 0; x < shape[0]; x++) for (let y = 0; y < shape[1]; y++) for (let z = 0; z < shape[2]; z++) {
    const off = [x, y, z].map((at, axis) => at / shape[axis] - centre[axis]).map((at) => at - Math.round(at));
    values.push(Math.exp(-off.reduce((sum, at) => sum + at * at, 0) * 30));
  }
  return { engineApi: '0.2.0', periodicity: 'cell', time: { mode: 'static', data: { primitives: [{ id: 'surface', primitive: 'field-surface', field: { kind: 'scalar', shape, values, level }, style: { color: '#ff00ff', opacity } }] } } };
};
const cases = {
  middle: { one: field([9, 8, 7], [0.5, 0.5, 0.5], 0.4, 1) },
  'across a face': { one: field([20, 20, 20], [0.05, 0.2, 0.3], 0.5, 1) },
  'two, seen through': { one: field([20, 20, 20], [0.05, 0.2, 0.3], 0.5, 0.3), two: field([24, 22, 20], [0.5, 0.5, 0.5], 0.5, 0.4) },
};
const poses = [[0, 0, 0], [20, 30, 0], [70, 10, 40], [20, 30, 0]];

/** Pixels where either picture holds the surface's magenta, and those of them the two draw apart. */
const apart = async (first, second) => {
  const read = async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [a, b] = [await read(first), await read(second)], tinted = (data, at) => Math.min(data[at], data[at + 2]) - data[at + 1] > 40;
  let surface = 0, differ = 0;
  for (let at = 0; at < a.length; at += 4) if (tinted(a, at) || tinted(b, at)) {
    surface += 1;
    if ([0, 1, 2].some((channel) => Math.abs(a[at + channel] - b[at + channel]) > 24)) differ += 1;
  }
  return { surface, differ };
};

let html = '';
const server = createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(html));
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(gpuLaunch()), failures = [];
try {
  for (const [name, layers] of Object.entries(cases)) {
    const pictures = {};
    let page;
    for (const backend of ['webgl', 'webgpu']) {
      const scene = { ...document, cavities: [], layers, style: { ...document.style, panelOpen: false, showChrome: false, showPanelToggle: false } };
      html = bundle.replace('<head>', `<head><script>Object.assign(window,${JSON.stringify({ __CAVITAS_SCENE__: scene, __CAVITAS_RENDERER__: backend }).replace(/</g, '\\u003c')});</script>`);
      page = await browser.newPage({ viewport: { width: 480, height: 400 } });
      page.on('console', (message) => { if (/GL_|WebGL: /.test(message.text())) failures.push(`${name}, ${backend}: ${message.text().slice(0, 200)}`); });
      page.on('pageerror', (error) => failures.push(`${name}, ${backend}: ${error}`));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.cavitas?.renderer?.());
      await logAdapter(page);
      await page.evaluate(async () => { await window.cavitas.ready(); await window.cavitas.settled(); });
      pictures[backend] = await page.evaluate(async (poses) => {
        const taken = [];
        for (const angles of poses) {
          window.cavitas.setCamera({ angles, zoom: 1.4 });
          await window.cavitas.settled();
          taken.push(await window.cavitas.capture({ scale: 1, density: 1, crop: false, margin: 0, transparent: false }));
        }
        return taken;
      }, poses);
      assert.equal(await page.evaluate(() => window.cavitas.renderedBy().backend), backend);
    }
    if (folder) for (const [backend, taken] of Object.entries(pictures)) taken.forEach((url, at) => writeFileSync(join(folder, `${name.replaceAll(/\W+/g, '-')}-${backend}-${at}.png`), Buffer.from(url.split(',')[1], 'base64')));
    if (pictures.webgl[1] !== pictures.webgl[3]) failures.push(`${name}: the pose taken again is another picture`);
    for (const [at, picture] of pictures.webgl.entries()) {
      const { surface, differ } = await page.evaluate(`(${apart})(${JSON.stringify(picture)}, ${JSON.stringify(pictures.webgpu[at])})`);
      console.log(JSON.stringify({ name, pose: poses[at], surface, differ }));
      if (!(surface > 500 && differ <= surface * 0.03)) failures.push(`${name} at ${poses[at]}: ${differ} of ${surface} pixels of the surface differ from WebGPU's`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
assert.deepEqual([...new Set(failures)], []);
