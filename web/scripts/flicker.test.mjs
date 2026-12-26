/**
 * Same-view Workspace pixel oracle: two panes of files the app's reader opens, turned and panned under a small budget,
 * each frame against the exact one. The fog is off: over 20,000 atoms a frame on screen measures its band from the brick
 * boxes (`spec/rendering/md60.md`).
 *
 * Usage: node scripts/flicker.test.mjs
 *
 * It needs the headless app (`cargo build -p cavitas-desktop`, or READER or CAVITAS_DESKTOP naming a binary). It writes a
 * structure of 35,672 atoms and a run of 22,464 itself; BENCH_DATA names a folder holding `million.extxyz` and
 * `run-100k-50.extxyz` to use those instead. BURIAL=off builds a diagnostic without burial.
 */
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, rmSync, mkdirSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { hostname, cpus, loadavg } from 'node:os';
import { gpuLaunch } from './gpu-browser.mjs';
import { ownFolder, pythonPage } from './python-pages.mjs';
const web = resolve(import.meta.dirname, '..');
const output = resolve(process.env.OUT ?? ownFolder('flicker'));
const files = process.env.BENCH_DATA ? ['million.extxyz', 'run-100k-50.extxyz'] : ['structure.extxyz', 'run.extxyz'];
const data = process.env.BENCH_DATA ?? resolve(pythonPage('flicker-files', `
from ase.io import write
from pymatgen.io.ase import AseAtomsAdaptor
def cell(repeat):
    structure = Structure.from_file("tests/data/Al_0co2_empty.cif")
    structure.make_supercell([repeat] * 3)
    return AseAtomsAdaptor.get_atoms(structure)
write(out / "structure.extxyz", cell(7))
run = cell(6)
frames = []
for index in range(6):
    frame = run.copy()
    frame.positions += 0.05 * np.sin(0.3 * index + np.arange(len(run))[:, None] * np.array([0.1, 0.2, 0.3]))
    frames.append(frame)
write(out / "run.extxyz", frames)
`, 'structure.extxyz'), '..');
const steps = Number(process.env.STEPS ?? (process.env.BENCH_DATA ? 120 : 24));
mkdirSync(output, { recursive: true });
const work = mkdtempSync(join(web, '.flicker-'));
const reader = spawn(process.env.READER || process.env.CAVITAS_DESKTOP || resolve(web, '../rust/target/debug/cavitas-desktop'), [], {
  env: { ...process.env, RAYON_NUM_THREADS: '8' }, stdio: ['pipe', 'pipe', 'inherit'],
});
/** What git says of this checkout, or nothing on a machine without git. */
const git = (...asked) => { try { return execFileSync('git', asked, { cwd: web, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const pending = [];
createInterface({ input: reader.stdout }).on('line', line => {
  const next = pending.shift();
  try { const reply = JSON.parse(line); reply.error ? next.reject(new Error(reply.error)) : next.resolve(reply.ok); }
  catch (error) { next.reject(error); }
});
const rpc = request => new Promise((resolve, reject) => {
  pending.push({ resolve, reject }); reader.stdin.write(JSON.stringify(request) + '\n');
});
let server, browser;
const sessions = new Set(), results = [];
try {
  writeFileSync(join(work, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="ws" style="position:fixed;inset:0"></div><script type="module" src="./entry.ts"></script></body></html>');
  writeFileSync(join(work, 'entry.ts'), `import { start } from '../scripts/flicker-page'; void start().catch(error => { console.error(error); (window as any).startError = String(error); });`);
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss(), {
    name: 'diagnostic-burial', enforce: 'pre', transform(code, id) {
      if (process.env.BASELINE && ['/src/viewer/gl/shared.ts', '/src/workspace/workspace.css'].some(path => id.endsWith(path))) {
        const path = 'web/' + id.split('/web/').at(-1);
        return execFileSync('git', ['show', process.env.BASELINE + ':' + path], { cwd: web }).toString();
      }
      if (process.env.BURIAL === 'off' && id.endsWith('/gl/detail-plan.ts')) {
        const needle = 'const counting = ctx.buries && (price === undefined || worth.counts(shownAtoms, scale, shownQuads * price));';
        if (!code.includes(needle)) throw new Error('burial diagnostic did not find the production branch');
        return code.replace(needle, 'const counting = false;');
      }
    },
  }], resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: join(web, 'src/state/composer-worker-factory.lib.ts') }] },
    build: { target: 'es2022', outDir: join(work, 'out') }, worker: { format: 'es' }, logLevel: 'warn' });
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/open') {
        const reply = await rpc({ command: 'open', path: join(data, url.searchParams.get('file')), cache: join(output, 'cache') });
        sessions.add(reply.id); response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ id: reply.id }));
      } else if (url.pathname === '/close') {
        const id = url.searchParams.get('id'); await rpc({ command: 'close', id }); sessions.delete(id); response.end('{}');
      } else if (url.pathname.startsWith('/resource/')) {
        const reply = await rpc({ command: 'read', uri: 'cavitas://localhost/' + url.pathname.slice(10) });
        response.writeHead(reply.status, { 'Content-Type': reply.contentType }); response.end(Buffer.from(reply.bytes, 'base64'));
      } else {
        const file = resolve(work, 'out', url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
        if (!file.startsWith(join(work, 'out') + '/')) throw new Error('outside bundle');
        response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' })[extname(file)] ?? 'application/octet-stream');
        response.end(readFileSync(file));
      }
    } catch (error) { response.writeHead(500).end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  writeFileSync(join(output, 'metadata.json'), JSON.stringify({
    revision: git('rev-parse', 'HEAD'), branch: git('branch', '--show-current'),
    baseline: process.env.BASELINE ?? null, machine: hostname(), cpu: cpus()[0]?.model, load: loadavg(), node: process.version,
    launch: gpuLaunch(), steps, rounds: process.env.ROUNDS ?? 1,
    burial: process.env.BURIAL ?? 'on', dpr: process.env.DPR ?? 1,
    sources: git('ls-files', 'src', '../desktop/src').split('\n').filter(Boolean).map(file => ({ file, sha256: createHash('sha256').update(readFileSync(resolve(web, file))).digest('hex') })),
    inputs: files.map(file => ({ file,
      sha256: createHash('sha256').update(readFileSync(join(data, file))).digest('hex') })),
  }, null, 2));
  writeFileSync(join(output, 'source.patch'), git('diff', '--', 'src', '../desktop/src'));
  browser = await chromium.launch(gpuLaunch());
  for (let repeat = 0; repeat < Number(process.env.REPEATS ?? 1); repeat++) {
    const page = await browser.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
    const errors = [];
    page.on('pageerror', error => { errors.push(String(error)); console.error('PAGE', String(error)); });
    page.on('console', msg => { if (msg.text().startsWith('STEP')) console.log(msg.text()); });
    await page.exposeFunction('checkpoint', rows => appendFileSync(join(output, 'steps.ndjson'), rows.map(row => JSON.stringify({ repeat, ...row })).join('\n') + '\n'));
    await page.addInitScript(files => { window.files = files; }, files);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.flicker || window.startError, null, { timeout: 120000 });
    const startError = await page.evaluate(() => window.startError);
    if (startError) throw new Error(startError);
    const result = await page.evaluate(async ({ steps, rounds, gestures, diagnostic }) => {
      if (!diagnostic) return window.flicker(steps, rounds, gestures);
      const ids = window.handle.state().tabs.map(tab => tab.pane);
      const reports = [];
      for (const id of ids) for (const gesture of gestures) reports.push(await window.measureDrag(id, steps, gesture));
      return { reports, summary: { failures: reports.reduce((n, r) => n + r.pixels.flickers, 0) }, renderer: 'app.measure diagnostic' };
    }, {
      steps, rounds: Number(process.env.ROUNDS ?? 1), gestures: (process.env.GESTURES ?? 'rotate,pan').split(','), diagnostic: !!process.env.DIAGNOSTIC,
    });
    result.repeat = repeat; result.burial = process.env.BURIAL ?? 'on'; result.errors = errors;
    results.push(result);
    writeFileSync(join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ repeat, burial: result.burial, summary: result.summary, renderer: result.renderer }));
    await page.screenshot({ path: join(output, `workspace-${repeat}.png`) });
    await page.evaluate(() => window.handle.dispose());
    await page.close();
    if (errors.length || result.summary.failures) process.exitCode = 1;
  }
} finally {
  await browser?.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  for (const id of sessions) await rpc({ command: 'close', id });
  reader.stdin.end(); await once(reader, 'exit');
  rmSync(work, { recursive: true, force: true });
  console.log(JSON.stringify({ stopped: { reader: reader.pid }, output }));
}
