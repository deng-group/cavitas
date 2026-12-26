/**
 * `antialias: false` in a scene (`spec/figure/picture.md`) draws that viewer at one sample a pixel and no other: with
 * WebGPU and with WebGL alone it changes edge pixels only, of two viewers on one page each gives the picture it gives on
 * a page of its own, and a viewer whose WebGPU finds no card is antialiased as one WebGL draws from the start.
 *   node scripts/antialias.check.mjs [folder]   (writes the pictures into `folder`)
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { build } from 'vite';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..'), folder = process.argv[2] && resolve(process.argv[2]);
if (folder) mkdirSync(folder, { recursive: true });
const work = mkdtempSync(join(web, '.antialias-')), input = join(work, 'index.html');
const { document } = JSON.parse(readFileSync(join(web, 'scripts/contacts.fixture.json'), 'utf8'));
writeFileSync(input, '<!doctype html><html><body style="margin:0"><script type="module" src="./entry.ts"></script></body></html>');
writeFileSync(join(work, 'entry.ts'), `
  import { mountWithBoot } from '../src/library/mount';
  const scene = ${JSON.stringify(document)};
  /** Mounts a viewer for each of \`kinds\`, then draws them in turn and takes each one's picture. */
  window.pictures = async (kinds) => {
    const viewers = [];
    for (const kind of kinds) {
      const host = document.createElement('div');
      host.style.cssText = 'position:relative;width:480px;height:360px';
      document.body.append(host);
      const handle = mountWithBoot(host, { ...structuredClone(scene), ...(kind === 'plain' ? { antialias: false } : {}) }, { settings: { panelOpen: false } }, {});
      await handle.ready;
      viewers.push(handle.automation());
    }
    for (const viewer of viewers) await viewer.settled();
    const taken = [];
    for (const viewer of viewers) {
      for (const other of viewers) other.renderer().draw();
      viewer.setCamera({ angles: [20, 30, 0], zoom: 1 });
      await viewer.settled();
      for (const other of viewers) if (other !== viewer) other.renderer().draw();
      taken.push(await viewer.capture({ scale: 1, density: 1, crop: false, margin: 0, transparent: false }));
    }
    return { taken, backends: viewers.map((viewer) => viewer.renderedBy().backend) };
  };
`);

/** The share of pixels two pictures draw apart. */
const apart = async ([first, second]) => {
  const read = async (url) => {
    const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [a, b] = [await read(first), await read(second)];
  let differ = 0;
  for (let at = 0; at < a.length; at += 4) if ([0, 1, 2].some((channel) => a[at + channel] !== b[at + channel])) differ += 1;
  return (4 * differ) / a.length;
};

let server, browser;
const failures = [];
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, 'src/state/composer-worker-factory.lib.ts') }] },
    build: { outDir: join(work, 'out'), rollupOptions: { input } }, worker: { format: 'es' }, logLevel: 'warn' });
  server = createServer((request, response) => {
    const file = resolve(work, 'out', request.url === '/' ? 'index.html' : request.url.split('?')[0].slice(1));
    if (!file.startsWith(join(work, 'out') + '/')) return response.writeHead(404).end();
    try {
      response.setHeader('Content-Type', { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' }[extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  browser = await chromium.launch(gpuLaunch());
  let page;
  const pictures = async (renderer, kinds, cardless = false) => {
    await page?.close();
    page = await browser.newPage({ viewport: { width: 480, height: 740 } });
    page.on('pageerror', (error) => failures.push(`${renderer} ${kinds}: ${error}`));
    await page.addInitScript(([renderer, cardless]) => {
      window.__CAVITAS_RENDERER__ = renderer;
      if (cardless && navigator.gpu) navigator.gpu.requestAdapter = async () => null;
    }, [renderer, cardless]);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.pictures);
    if (renderer === 'webgpu') await logAdapter(page);
    const { taken, backends } = await page.evaluate((kinds) => window.pictures(kinds), kinds);
    if (folder) taken.forEach((url, at) => writeFileSync(join(folder, `${renderer}${cardless ? '-cardless' : ''}-${kinds.join('-')}-${at}.png`), Buffer.from(url.split(',')[1], 'base64')));
    if (backends.some((backend) => backend !== (cardless ? 'webgl' : renderer))) failures.push(`${renderer} ${kinds}: drawn by ${backends}`);
    return taken;
  };
  const same = async (what, first, second) => {
    const differ = await page.evaluate(apart, [first, second]);
    console.log(JSON.stringify({ what, differ }));
    if (differ) failures.push(`${what}: ${differ} of the pixels differ`);
  };
  const smooths = {};
  for (const renderer of ['webgl', 'webgpu']) {
    const [smooth] = await pictures(renderer, ['smooth']), [plain] = await pictures(renderer, ['plain']);
    smooths[renderer] = smooth;
    const share = await page.evaluate(apart, [smooth, plain]);
    console.log(JSON.stringify({ what: `${renderer}: edges changed without antialiasing`, share }));
    if (!(share > 0 && share < 0.05)) failures.push(`${renderer}: ${share} of the pixels change without antialiasing`);
    for (const kinds of [['plain', 'smooth'], ['smooth', 'plain']]) {
      const taken = await pictures(renderer, kinds);
      // The second viewer that WebGL draws stands on the canvas its page shares, which is antialiased.
      for (const [at, kind] of kinds.entries()) await same(`${renderer}: ${kind} beside ${kinds[1 - at]}`, taken[at], kind === 'plain' && (renderer === 'webgpu' || at === 0) ? plain : smooth);
    }
  }
  const [cardless] = await pictures('auto', ['smooth'], true);
  await same('auto without a card, against WebGL alone', cardless, smooths.webgl);
} finally {
  await browser?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
