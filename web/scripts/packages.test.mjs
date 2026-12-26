// Self-contained packed-package check. Run one suite at a time. The examples' installs and data are removed at the end.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
import { inspectPackages } from './package-inspect.mjs';
import { memoryHTML, measureDisposal } from './package-memory.mjs';
import { dropFiles, filesHTML, openFiles } from './package-files.mjs';

const root = resolve(import.meta.dirname, '../..');
const examples = ['core', 'element', 'react18', 'react19', 'open-file'];
const removeInstalls = () => {
  for (const name of examples) for (const made of ['node_modules', 'pnpm-lock.yaml', 'dist', 'public']) rmSync(join(root, 'examples/npm', name, made), { recursive: true, force: true });
};
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: 'true' } });
const packs = inspectPackages();
console.log('tarballs ' + JSON.stringify(packs));
removeInstalls();
process.on('exit', removeInstalls);
run('python', ['web/scripts/package-fixtures.py']);
for (const name of examples) {
  const folder = join(root, 'examples/npm', name);
  run('pnpm', ['install', '--offline'], folder);
  run('pnpm', ['build'], folder);
  if (name !== 'core') run('pnpm', ['exec', 'tsc', '--noEmit'], folder);
  else run('node', ['dist/read.mjs', '../../../web/artifacts/fixtures/large'], folder);
  if (name.startsWith('react')) run('node', ['--input-type=module', '-e', `for (const key of ['window','document','HTMLElement','customElements']) Object.defineProperty(globalThis,key,{get(){throw new Error('accessed '+key)}}); await import('cavitas/core'); await import('cavitas'); await import('cavitas/react');`], folder);
}
let active = 'element';
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  if (path === '/memory.html') { response.setHeader('Content-Type', 'text/html'); response.end(memoryHTML.replace('__COMPOSER_WORKER__', readdirSync(join(root, 'examples/npm/element/node_modules/cavitas/dist/studio/assets')).find((name) => name.startsWith('stream-composer.worker-')))); return; }
  if (path === '/files.html') { response.setHeader('Content-Type', 'text/html'); response.end(filesHTML); return; }
  const folder = join(root, 'examples/npm', active, path.startsWith('/modules/') ? 'node_modules' : 'dist');
  const file = resolve(folder, '.' + (path.startsWith('/modules/') ? path.slice(8) : path === '/' ? '/index.html' : path));
  if (!file.startsWith(folder + '/') || !existsSync(file) || !statSync(file).isFile()) { response.writeHead(404); response.end(file); return; }
  response.setHeader('Content-Type', ({ '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.css':'text/css', '.wasm':'application/wasm' })[extname(file)] ?? 'application/octet-stream');
  response.end(readFileSync(file));
});
let port;
for (let candidate = 9700; candidate < 9750; candidate++) {
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(candidate, '127.0.0.1', resolve); }); port = candidate; break; }
  catch (error) { if (error.code !== 'EADDRINUSE') throw error; }
  finally { server.removeAllListeners('error'); }
}
assert(port, 'no free package-test port 9700–9749');
const url = `http://127.0.0.1:${port}`;
console.log('package server ' + url);
let browser;
try {
  browser = await chromium.launch(gpuLaunch(['--js-flags=--expose-gc']));
  const draws = [];
  for (const name of ['element', 'react18', 'react19']) {
    active = name;
    const page = await browser.newPage({ viewport: { width:640, height:480 } });
    const errors = []; page.on('pageerror', (error) => { errors.push(error.message); console.log(name + ' error: ' + error.message); });
    page.on('console', (message) => { if (message.type() === 'error') console.log(name + ' console: ' + message.text()); });
    try {
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector('cavitas-studio')?.handle);
      await page.waitForTimeout(1000);
      await page.evaluate(() => { const handle = document.querySelector('cavitas-studio').handle; handle.on('error', (error) => console.error(error)); return Promise.race([handle.ready, new Promise((_, reject) => setTimeout(() => reject(new Error('package mount did not become ready')), 30000))]); });
      await logAdapter(page);
      const pixels = await page.locator('cavitas-studio').evaluate(async (host) => {
        const canvas = await host.handle.automation().renderer().picture();
        const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
        const background = [...data.slice(0,3)];
        let count = 0;
        for (let at=0; at<data.length; at+=4) if (background.some((value, channel) => Math.abs(data[at+channel]-value)>20)) count++;
        return count;
      });
      assert(pixels > 100, `${name} has no drawn atoms: ${pixels}`);
      assert.deepEqual(errors, []); draws.push({ name, pixels });
    } finally { await page.close(); }
  }
  active = 'open-file';
  const files = await openFiles(browser, url);
  await dropFiles(browser, url);
  active = 'element';
  await browser.close(); browser = undefined;
  const memory = await measureDisposal(chromium, url);
  writeFileSync(join(root, 'web/artifacts/package-results.json'), JSON.stringify({ packs, draws, files, memory }, null, 2) + '\n');
  console.log('packages pass ' + JSON.stringify({ draws, delta: memory.delta }));
} finally {
  await browser?.close();
  console.log(execFileSync('ss', ['-ltnp', `sport = :${port}`], { encoding:'utf8' }).trim());
  await new Promise((resolve) => server.close(resolve));
  const stopped = execFileSync('ss', ['-ltnp', `sport = :${port}`], { encoding:'utf8' });
  assert(!stopped.includes(`:${port}`), 'package server still listening');
  console.log(`package port ${port} stopped`);
}
