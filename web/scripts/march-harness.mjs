/** Shared, loopback-only browser setup for march regression measurements. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
import { chromium } from 'playwright';

export const root = resolve(import.meta.dirname, '../..');
export const documents = resolve(process.env.DOCUMENTS ?? resolve(root, 'web/artifacts/region-webgpu'));
export const hash = text => createHash('sha256').update(text).digest('hex');
export const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
export const fixture = name => JSON.parse(readFileSync(resolve(documents, `${name}.json`), 'utf8'));

export async function harness() {
  assert.ok(process.env.BASELINE, 'BASELINE must name the saved base bundle directory');
  const bundles = Object.fromEntries(['A', 'B'].map(arm => [arm,
    Object.fromEntries(['ui', 'static'].map(kind => [kind, readFileSync(resolve(
      arm === 'A' ? process.env.BASELINE : (process.env.CANDIDATE ?? resolve(root, 'cavitas/studio/assets')),
      `cavitas-${kind}.html`), 'utf8')]))]));
  let html = '';
  const server = createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Content-Type', 'text/html'); res.end(html);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  let browser;
  try { browser = await chromium.launch(gpuLaunch()); }
  catch (error) { await new Promise(ok => server.close(ok)); throw error; }
  return {
    hashes: Object.fromEntries(Object.entries(bundles).map(([arm, kinds]) => [arm,
      Object.fromEntries(Object.entries(kinds).map(([kind, text]) => [kind, hash(text)]))])),
    async open(arm, { name = 'alf', style = {}, backend = 'webgpu', size = [320, 240], split = false, offline = false, hidden = false, observe = false, boot: extraBoot = {}, scene = {}, rest = true } = {}) {
      const document = { ...fixture(name), ...scene };
      document.style = { ...document.style, panelOpen: false, showChrome: false, showPanelToggle: false,
        showCavities: true, ...style };
      if (hidden) {
        assert.ok(document.cavities?.length, 'hidden-label fixture has no cavity');
        document.cavityOverrides = { ...document.cavityOverrides, [document.cavities[0].label]: { hidden: true } };
      }
      if (style.repeat) document.repeat = style.repeat;
      const boot = { __CAVITAS_RENDERER__: backend, ...extraBoot };
      if (split) {
        const other = structuredClone(document);
        other.style.cavityMode = 'channels';
        boot.__CAVITAS_PANES__ = { version: 1, show: [0, 1], link: { camera: ['rotation', 'pan', 'zoom'] },
          layout: { split: 'row', sizes: [1, 1], children: [{ pane: 0 }, { pane: 1 }] },
          panes: [{ scene: document }, { scene: other }] };
      } else boot.__CAVITAS_SCENE__ = document;
      const script = `<script>Object.assign(window,${JSON.stringify(boot).replace(/</g, '\\u003c')});</script>`;
      html = bundles[arm].ui.replace('<head>', '<head>' + script);
      if (offline) {
        const exported = readFileSync(resolve(process.env.PAGES ?? resolve(root, 'web/artifacts/field-pages'), `${name}.html`), 'utf8');
        const data = exported.match(/<script id="cavitas-static-data"[^>]*>[\s\S]*?<\/script>/)?.[0];
        assert.ok(data, 'missing frozen inline resources');
        html = bundles[arm].static.replace('<!--cavitas-static-data-->', data);
      }
      const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
      const page = await context.newPage(), errors = [], outside = [];
      page.setDefaultTimeout(120000);
      page.on('pageerror', error => errors.push(String(error)));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      if (observe) await page.addInitScript(() => {
        window.__marchSubmits = 0;
        window.__marchErrors = [];
        const request = GPUAdapter.prototype.requestDevice;
        GPUAdapter.prototype.requestDevice = async function (...args) {
          const device = await request.apply(this, args), submit = device.queue.submit.bind(device.queue);
          device.queue.submit = commands => {
            if (device === window.__marchDevice) window.__marchSubmits++;
            return submit(commands);
          };
          device.addEventListener('uncapturederror', event => window.__marchErrors.push(event.error.message));
          return device;
        };
        const configure = GPUCanvasContext.prototype.configure;
        GPUCanvasContext.prototype.configure = function (descriptor) {
          if (this.canvas?.dataset?.backend === 'webgpu') window.__marchDevice = descriptor.device;
          return configure.call(this, descriptor);
        };
      });
      const url = `http://127.0.0.1:${server.address().port}/`;
      await page.route('**/*', route => {
        if (route.request().url() === url || route.request().url().endsWith('/favicon.ico')) return route.continue();
        outside.push(route.request().url()); return route.abort();
      });
      try {
        await page.goto(url);
        await page.waitForFunction(split
          ? () => window.cavitas?.panes?.filter(p => p?.renderer?.()).length === 2
          : () => window.cavitas?.renderer?.());
        await page.evaluate(async ({ split, rest }) => {
          const all = split ? window.cavitas.panes.filter(Boolean) : [window.cavitas];
          await Promise.all(all.map(async a => { await a.ready(); if (rest) await a.settled(); }));
        }, { split, rest });
        if (!offline) await page.waitForFunction(({ backend, split }) =>
          (split ? window.cavitas.panes.filter(Boolean) : [window.cavitas]).every(a => a.renderedBy().backend === backend), { backend, split });
        await logAdapter(page);
        return { page, errors, outside, close: () => context.close() };
      } catch (error) { await context.close(); throw new Error(`${error}\nBrowser errors: ${errors.join("\n")}\nOutside requests: ${outside.join(", ")}`, { cause: error }); }
    },
    async close() { await browser.close(); await new Promise(ok => server.close(ok)); },
  };
}
