/**
 * A picture drawn in tiles is the whole one (`spec/rendering/webgpu.md`, `spec/figure/picture.md`): the
 * cell's hairlines, the contour and ambient occlusion, which read the picture round a pixel, and cavity regions and
 * channels, which a picture marches at full resolution (`spec/rendering/surface-resolve.md`), with each renderer, at one
 * and at two device pixels to a CSS pixel, whatever the tile size, to one level. The screen, which marches them at half, shows the
 * picture but for a small share of its pixels.
 *   node scripts/tiled-pictures.check.mjs   (after pnpm build)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..');
const bundle = readFileSync(process.env.BUNDLE ?? resolve(web, '../cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const { document } = JSON.parse(readFileSync(resolve(web, 'scripts/contacts.fixture.json'), 'utf8'));
/** The pixels a picture's atoms and hairlines may round otherwise at their edges on a card that places a tile's vertices to a fraction of a pixel. */
const ROUNDED = 8;
/** The share of a picture WebGL may march otherwise in a tile, its rays being interpolated over the box they enter; WebGPU's come from the pixel. */
const MARCHED = 5e-4;
/** The share of the screen's pixels that may stand more than `APART` levels from the picture's. */
const SCREEN_SHARE = 0.01, APART = 40;
const cavities = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-W', 'ignore', '-c', `
import json, cavitas
print(json.dumps(cavitas.View("sample_data/Al_0co2-1.cif", show_cavities=True).document))
`], { cwd: resolve(web, '..'), encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));
const scenes = {
  plain: [document, {}], contour: [document, { showOutline: true }], occlusion: [document, { ambientOcclusion: true }],
  'both, in perspective': [document, { showOutline: true, ambientOcclusion: true, cameraProjection: 'perspective' }],
  regions: [cavities, { cavityMode: 'regions' }], 'regions without an outline': [cavities, { cavityMode: 'regions', regionOutline: 'none' }],
  channels: [cavities, { cavityMode: 'channels' }],
};

let html = '';
const server = createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(html));
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(gpuLaunch()), failures = [];
try {
  for (const backend of ['webgl', 'webgpu']) for (const [name, [from, style]] of Object.entries(scenes)) {
    const scene = { ...from, title: '', style: { ...from.style, panelOpen: false, showChrome: false, showPanelToggle: false, ...style } };
    html = bundle.replace('<head>', `<head><script>Object.assign(window,${JSON.stringify({ __CAVITAS_SCENE__: scene, __CAVITAS_RENDERER__: backend }).replace(/</g, '\\u003c')});</script>`);
    const page = await browser.newPage({ viewport: { width: 480, height: 400 } });
    page.on('pageerror', (error) => failures.push(`${name}, ${backend}: ${error}`));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.cavitas?.renderer?.());
    await logAdapter(page);
    const taken = await page.evaluate(async () => {
      const cavitas = window.cavitas, rows = [];
      await cavitas.ready();
      const read = async (url) => {
        const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height).data;
      };
      for (const angles of [[0, 0, 0], [20, 30, 0]]) {
        cavitas.setCamera({ angles, zoom: 1.3 });
        await cavitas.settled();
        for (const density of [1, 2]) {
          const options = { scale: 1, density, crop: false, margin: 0, transparent: false, part: 'scene' };
          const whole = await read(await cavitas.capture(options));
          for (const tileSize of [96, 200, 333]) {
            const tiled = await read(await cavitas.capture({ ...options, tileSize }));
            let differ = 0, worst = 0;
            for (let at = 0; at < whole.length; at += 4) {
              const off = Math.max(...[0, 1, 2].map((channel) => Math.abs(whole[at + channel] - tiled[at + channel])));
              if (off > 1) differ += 1;
              worst = Math.max(worst, off);
            }
            rows.push({ angles, density, tileSize, differ, worst });
          }
        }
      }
      return { rows, backend: cavitas.renderedBy().backend };
    });
    if (taken.backend !== backend) failures.push(`${name}: drawn by ${taken.backend}, not ${backend}`);
    for (const row of taken.rows) if (row.differ > (from === cavities && backend === 'webgl' ? MARCHED * 480 * 400 * row.density ** 2 : ROUNDED)) failures.push(`${name}, ${backend}: ${JSON.stringify(row)}`);
    console.log(JSON.stringify({ backend, name, pictures: taken.rows.length, differ: Math.max(...taken.rows.map((row) => row.differ)) }));
    if (from === cavities) {
      await page.evaluate(() => window.cavitas.settled());
      const share = await page.evaluate(async ([screen, apart]) => {
        const read = async (url) => {
          const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        };
        const seen = await read(screen), picture = await read(await window.cavitas.capture({ scale: 1, density: 1, crop: false, margin: 0, transparent: false, part: 'scene' }));
        let far = 0;
        for (let at = 0; at < seen.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(seen[at + channel] - picture[at + channel]) > apart)) far += 1;
        return 4 * far / seen.length;
      }, [`data:image/png;base64,${(await page.locator('canvas').last().screenshot()).toString('base64')}`, APART]);
      console.log(JSON.stringify({ backend, name, screenApart: +share.toFixed(5) }));
      if (share > SCREEN_SHARE) failures.push(`${name}, ${backend}: the screen stands apart from the picture on ${share} of its pixels`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
assert.deepEqual(failures, []);
