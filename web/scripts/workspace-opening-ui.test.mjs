/** Five runs of five held opens: a menu can close its loading tab before the host releases the read. */
import assert from 'node:assert/strict';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { gpuLaunch } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(web, '.opening-ui-'));
let server, browser;
try {
  const scene = JSON.parse(readFileSync(join(web, 'scripts/contacts.fixture.json'), 'utf8')).document;
  writeFileSync(join(work, 'index.html'), '<div id="ws" style="position:fixed;inset:0"></div><script type="module" src="./entry.ts"></script>');
  writeFileSync(join(work, 'entry.ts'), `
    import { mountWorkspace } from '../src/index';
    let release = () => {}, closed = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const handle = mountWorkspace(document.querySelector('#ws') as HTMLElement, {
      async open(path: string) { await gate; return { id: path, title: path, scene: ${JSON.stringify(scene)} }; },
      close() { closed++; },
    }, { theme: new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light' });
    Object.assign(window, { handle, release, closedCalls: () => closed });
  `);
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, 'src/state/composer-worker-factory.lib.ts') }] },
    build: { target: 'es2022', outDir: join(work, 'out') }, worker: { format: 'es' }, logLevel: 'warn' });
  server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = resolve(work, 'out', path === '/' ? 'index.html' : path.slice(1));
    if (!file.startsWith(join(work, 'out') + '/')) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[extname(file)] ?? 'application/octet-stream');
    response.end(readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch(gpuLaunch());
  const browserCdp = await browser.newBrowserCDPSession();
  console.log(JSON.stringify({ started: (await browserCdp.send('SystemInfo.getProcessInfo')).processInfo.map(({ id, type }) => ({ id, type })) }));
  await browserCdp.detach();
  for (let run = 0; run < 5; run++) for (let repeat = 0; repeat < 5; repeat++) {
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${run % 2 ? 'dark' : 'light'}`);
    await page.evaluate(async () => { await window.handle.ready; await window.handle.open('held.cif'); });
    const tab = page.locator('#ws .ws-tab-opening');
    await tab.waitFor();
    await tab.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Close(?! Others)/ }).click({ timeout: 2000 });
    const gone = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve({
      tabs: window.handle.state().tabs.length,
      nodes: document.querySelector('#ws').shadowRoot.querySelectorAll('.ws-tab').length,
    }))));
    assert.deepEqual(gone, { tabs: 0, nodes: 0 });
    await page.evaluate(() => window.release());
    await page.waitForFunction(() => window.closedCalls() === 1);
    await page.evaluate(() => window.handle.dispose());
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS run ${run + 1} case ${repeat + 1}: menu closes a held open and releases its host session once`);
  }
  console.log('all 25 opening menu checks passed');
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  rmSync(work, { recursive: true, force: true });
}
