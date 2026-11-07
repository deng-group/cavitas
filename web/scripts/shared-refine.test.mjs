/** Five launches of five independent two-pane refinements, exact bodies and untouched bands. */
import { build } from 'vite';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { gpuLaunch } from './gpu-browser.mjs';
const web = resolve(import.meta.dirname, '..'), work = mkdtempSync(join(web, '.shared-refine-'));
let server, browser;
const results = [];
try {
  writeFileSync(join(work, 'index.html'), '<html><body><script type="module" src="../scripts/shared-refine.fixture.ts"></script></body></html>');
  await build({ configFile: false, root: work, plugins: [{ name: 'historical-surface', enforce: 'pre', transform(code, id) {
    if (process.env.BASELINE && ['/src/viewer/gl/shared.ts', '/src/viewer/gl/refine.ts'].some(path => id.endsWith(path)))
      return execFileSync('git', ['show', process.env.BASELINE + ':web/' + id.split('/web/').at(-1)], { cwd: web }).toString();
  } }], build: { target: 'es2022', outDir: join(work, 'out') }, logLevel: 'warn' });
  server = createServer((request, response) => {
    try {
      const file = resolve(work, 'out', request.url === '/' ? 'index.html' : request.url.slice(1));
      if (!file.startsWith(join(work, 'out') + '/')) throw new Error('outside fixture');
      response.setHeader('Content-Type', ({ '.js': 'application/javascript', '.html': 'text/html' })[extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  for (let launch = 0; launch < 5; launch++) {
    browser = await chromium.launch(gpuLaunch());
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.checkSharedRefine);
    for (let round = 0; round < 5; round++) {
      const result = await page.evaluate(round => window.checkSharedRefine(round), round);
      results.push({ launch, ...result });
      if (result.body.changed || result.keptBand.changed || result.presented !== 2 || result.error || errors.length) {
        console.log('FAIL ' + JSON.stringify({ launch, ...result, errors })); process.exitCode = 1;
      }
    }
    await browser.close(); browser = null;
  }
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 2));
  console.log(`${process.exitCode ? 'FAIL' : 'PASS'} 25 shared refinements, body equals exact; band preserved`);
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  rmSync(work, { recursive: true, force: true });
}
