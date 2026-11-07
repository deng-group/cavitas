/** Five browser launches, five rounds each: band frost preserves body, neighbour, state and repeat pixels. */
import { build } from 'vite';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import { gpuLaunch } from './gpu-browser.mjs';
const web = resolve(import.meta.dirname, '..'), work = mkdtempSync(join(web, '.band-glass-'));
let server, browser;
const results = [];
try {
  writeFileSync(join(work, 'index.html'), '<html><body><script type="module" src="../scripts/band-glass.fixture.ts"></script></body></html>');
  await build({ configFile: false, root: work, build: { target: 'es2022', outDir: join(work, 'out') }, logLevel: 'warn' });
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
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.checkGlass);
    for (let round = 0; round < 5; round++) {
      const result = await page.evaluate(round => window.checkGlass(round), round);
      results.push({ launch, ...result });
      if (result.body.changed || result.neighbour.changed || result.repeated.changed || !result.changedBand.changed || !result.state
          || result.phaseDelta > 4 || !result.positive || result.error || result.textures || result.idleTextures || result.idlePicture.changed || errors.length)
        throw new Error(JSON.stringify({ launch, ...result, errors }));
    }
    await browser.close(); browser = null;
  }
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(results, null, 2));
  console.log(`${process.exitCode ? 'FAIL' : 'PASS'} 25 glass checks; ratios 1/1.5/2; nine-pixel positive control detected`);
  console.log(JSON.stringify({ gl_frost_read_ms: results.map(x => x.ms), warm_gl_frost_read_ms: results.map(x => x.warmMs) }));
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  rmSync(work, { recursive: true, force: true });
}
