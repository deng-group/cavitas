/** Five fresh browsers × five repeats, fixed live/capture/split/offline pages, every pixel compared. */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const [beforeArg, afterArg, outputArg] = process.argv.slice(2);
if (!outputArg) throw Error('Usage: node scripts/engine-pictures.mjs BEFORE_PAGES AFTER_PAGES OUTPUT');
const folders = [beforeArg, afterArg].map(path => resolve(path));
const output = resolve(outputArg);
for (const arm of ['before', 'after']) mkdirSync(resolve(output, arm), { recursive: true });
const available = JSON.parse(readFileSync(resolve(folders[0], 'cases.json')));
if (JSON.stringify(available) !== JSON.stringify(JSON.parse(readFileSync(resolve(folders[1], 'cases.json'))))) {
  throw Error('case sets differ');
}
const requested = process.env.CASES?.split(',');
const cases = requested ? available.filter(fixture => requested.includes(fixture.name)) : available;
if (!cases.length || requested?.some(name => !cases.some(fixture => fixture.name === name))) throw Error('unknown capture case');
const server = createServer((request, response) => {
  const [arm, ...parts] = decodeURIComponent(request.url.split('?')[0]).slice(1).split('/');
  const file = resolve(folders[Number(arm)] ?? folders[0], parts.join('/'));
  if (!file.startsWith((folders[Number(arm)] ?? folders[0]) + '/')) { response.writeHead(403).end(); return; }
  try {
    response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' })[extname(file)] ?? 'application/octet-stream');
    response.end(readFileSync(file));
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
try {
  for (let launch = 0; launch < 5; launch++) {
    const browser = await chromium.launch(gpuLaunch());
    try {
      for (let repeat = 0; repeat < 5; repeat++) for (const fixture of cases) {
        for (let arm = 0; arm < 2; arm++) {
          const context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
          const page = await context.newPage(), errors = [];
          page.on('pageerror', error => errors.push(error.message));
          try {
            await page.goto(`http://127.0.0.1:${server.address().port}/${arm}/${fixture.name}.html`);
            if (fixture.offline) await page.waitForFunction(() => document.querySelector('#player')?.hasAttribute('data-ready'));
            else {
              await page.waitForFunction(() => window.cavitas);
              if (fixture.split) { await page.evaluate(() => window.cavitas.start()); await page.waitForSelector('[data-revealed]'); }
              else await page.evaluate(() => window.cavitas.ready());
            }
            if (fixture.split) {
              await page.waitForFunction(() => {
                const handle = document.querySelector('#player')?.handle;
                const a = handle ? handle.automation() : window.cavitas;
                return a?.panes?.length === 2 && a.panes.every(pane => pane?.renderer?.());
              });
              await page.evaluate(async () => {
                const handle = document.querySelector('#player')?.handle;
                const a = handle ? handle.automation() : window.cavitas;
                await Promise.all(a.panes.map(pane => pane.settled()));
              });
            }
            const handle = fixture.offline ? "document.querySelector('#player').handle" : 'window.cavitas';
            if (!fixture.split) {
              await page.evaluate(async ({ handle, moving }) => {
                const a = eval(handle);
                if (moving) {
                  if (a.seek) await a.seek(1); else { a.setPhase(1, 2, .5); await a.settled(); }
                }
                if (a.settled) await a.settled();
              }, { handle, moving: fixture.moving });
            }
            await page.waitForTimeout(250);
            const prefix = resolve(output, arm ? 'after' : 'before', `${launch}-${repeat}-${fixture.name}`);
            await page.screenshot({ path: prefix + '.png', animations: 'disabled' });
            if (!fixture.split && !fixture.offline) {
              const capture = await page.evaluate(() => window.cavitas.capture({ transparent: false, crop: false, scale: 1, density: 1 }));
              if (!capture.startsWith('data:image/png;base64,')) throw Error('capture did not return PNG');
              writeFileSync(prefix + '-capture.png', Buffer.from(capture.split(',')[1], 'base64'));
            }
            if (errors.length) throw Error(errors.join('\n'));
          } finally { await context.close(); }
        }
        console.log(`captured ${launch + 1}/${repeat + 1} ${fixture.name}`);
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(done => server.close(done)); }
execFileSync('python', [resolve(import.meta.dirname, 'engine-pixel-diff.py'), resolve(output, 'before'), resolve(output, 'after'), resolve(output, 'comparison.json')], { stdio: 'inherit' });
