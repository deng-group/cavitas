/**
 * A feature's Python, called from a page.
 *
 * - `served`: a feature on a page Python serves asks for the mean squared displacement of 10,000 atoms over 1,000 frames,
 *   hears it advance, gets its array and draws the layer that came with it; a second is cancelled and Python stops.
 * - `app`: the app's own page over the headless app: Find cavities answers, a run's cavities are followed through its
 *   frames, fixed cell and changing cell.
 *   node scripts/feature-python.check.mjs [served|app ...]
 *   (SHOT=PREFIX keeps the app's pictures; after pnpm build; for `app`, pnpm build:desktop and cargo build -p cavitas-desktop, its binary in CAVITAS_DESKTOP)
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const root = resolve(import.meta.dirname, '../..'), python = process.env.PYTHON ?? 'python';
const asked = process.argv.slice(2), wants = (name) => !asked.length || asked.includes(name);
const temp = mkdtempSync(join(tmpdir(), 'cavitas-feature-python-'));
const environment = { ...process.env, PYTHONPATH: root, PYTHONWARNINGS: 'ignore' };

const SERVED = `
import sys, time
import numpy as np
from ase import Atoms
import cavitas
from cavitas import shapes
from cavitas.feature import command

@command
def msd(run, job, sites):
    values = np.zeros(len(run.frames))
    for lag in range(1, len(run.frames)):
        starts = range(0, len(run.frames) - lag, 25)
        for start in starts:
            step = run.positions[start + lag, sites] - run.positions[start, sites]
            values[lag] += (step ** 2).sum(axis=1).mean() / len(starts)
        job.progress(lag, len(run.frames) - 1)
    return {"arrays": {"msd": values.astype(np.float32)}, "values": {"sites": len(sites)}, "layers": {"start": shapes.spheres(run.positions[0, :3], radius=1.0, color="#ff00ff")}}

@command
def endless(run, job):
    try:
        while True:
            job.progress(1, 2)
            time.sleep(0.01)
    finally:
        print("stopped", flush=True)

sites, frames = 10_000, 1_000
rng = np.random.default_rng(0)
start = np.stack(np.meshgrid(*[np.arange(22)] * 3), axis=-1).reshape(-1, 3)[:sites] * 5.0
drift = np.cumsum(rng.normal(0, 0.02, (frames, sites, 3)), axis=0).astype(np.float32)
atoms = Atoms("Ar" * sites, positions=start, cell=[110] * 3, pbc=True)
view = cavitas.View(cavitas.Trajectory(atoms, start.astype(np.float32) + drift), cavities=False).serve()
print("ready", view.url, float(((drift[-1] - drift[0]) ** 2).sum(axis=1).mean()), flush=True)
sys.stdin.read()
view.stop()
`;

const FEATURE = `{
  id: 'org.example.msd', name: 'MSD', engineApi: '>=0.2 <0.3',
  async activate(api) {
    const told = [], sites = Array.from({ length: api.run.symbols.length }, (_, site) => site);
    const answer = await api.compute('msd', { sites }, { progress: (done, total) => told.push(done / total) });
    await api.layers.set('start', answer.layers.start);
    const stop = new AbortController();
    const cancelled = api.compute('endless', {}, { signal: stop.signal, progress: () => stop.abort(new Error('no longer wanted')) }).catch((error) => error.message);
    const missing = api.compute('none', {}).catch((error) => error.message);
    globalThis.outcome = { told, last: answer.arrays.msd.data.at(-1), kind: answer.arrays.msd.data.constructor.name, shape: answer.arrays.msd.shape, values: answer.values, cancelled: await cancelled, missing: await missing };
  },
}`;

const browser = await chromium.launch(gpuLaunch());
const ends = [() => browser.close(), () => rmSync(temp, { recursive: true, force: true })];
try {
  if (wants('served')) {
    const kernel = spawn(python, ['-c', SERVED], { cwd: root, env: environment, stdio: ['pipe', 'pipe', 'inherit'] });
    ends.unshift(() => kernel.kill());
    const lines = createInterface({ input: kernel.stdout });
    const said = (start) => new Promise((found) => lines.on('line', (line) => { if (line.startsWith(start)) found(line.split(' ')); }));
    const stopped = said('stopped'), [, url, expected] = await said('ready');
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(`window.__CAVITAS_FEATURES__ = [${FEATURE}];`);
    await page.goto(url);
    const outcome = await page.waitForFunction(() => globalThis.outcome, null, { timeout: 60_000 }).then((held) => held.jsonValue())
      .catch(async (error) => { throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`); });
    assert.ok(Math.abs(outcome.last / expected - 1) < 0.01, `the page has ${outcome.last}, Python worked out ${expected}`);
    assert.deepEqual([outcome.kind, outcome.shape, outcome.values], ['Float32Array', [1000], { sites: 10000 }]);
    assert.ok(outcome.told.length > 1 && outcome.told.at(-1) === 1, 'its progress advanced to the end');
    assert.ok(outcome.told.every((share, at) => !at || share >= outcome.told[at - 1]), 'and never went back');
    assert.equal(outcome.cancelled, 'no longer wanted');
    assert.match(outcome.missing, /no command "none" here; the commands are: endless, msd/);
    await Promise.race([stopped, new Promise((_, late) => setTimeout(() => late(new Error('Python did not stop the cancelled function')), 5000).unref())]);
    assert.deepEqual(errors, []);
    console.log(`served: ${outcome.told.length} reports, the array and its layer arrived, a cancelled function stopped`);
    await page.close();
  }

  if (wants('app')) {
    execFileSync(python, ['-c', `
import numpy as np
from ase.io import read, write
atoms = read("sample_data/Al_0co2-1.cif")
for name, growth in (("fixed", 0.0), ("growing", 0.004)):
    frames = []
    for step in range(20):
        frame = atoms.copy()
        frame.positions += 0.02 * np.sin(step + np.arange(len(atoms)))[:, None]
        frame.set_cell(atoms.cell.array * (1 + growth * step), scale_atoms=True)
        frames.append(frame)
    write(f"${temp}/{name}.extxyz", frames)
`], { cwd: root, env: environment });
    const binary = process.env.CAVITAS_DESKTOP ?? join(root, 'rust/target/debug/cavitas-desktop');
    const native = spawn(binary, [], { env: { ...environment, CAVITAS_PYTHON: execFileSync(python, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim() }, stdio: ['pipe', 'pipe', 'inherit'] });
    ends.unshift(() => native.stdin.end());
    const waiting = [];
    createInterface({ input: native.stdout }).on('line', (line) => {
      const { done, failed } = waiting.shift(), answer = JSON.parse(line);
      if (answer.error) failed(new Error(answer.error));
      else done(answer.ok);
    });
    const call = (request) => new Promise((done, failed) => { waiting.push({ done, failed }); native.stdin.write(`${JSON.stringify(request)}\n`); });
    const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };
    const server = createServer((request, response) => {
      const path = new URL(request.url, 'http://here').pathname;
      try {
        const body = readFileSync(join(root, 'desktop/dist', path === '/' ? 'index.html' : path));
        response.writeHead(200, { 'Content-Type': types[extname(path || '.html')] ?? 'text/html' }).end(body);
      } catch { response.writeHead(404).end(); }
    }).listen(0, '127.0.0.1');
    ends.unshift(() => server.close());
    await once(server, 'listening');
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    await context.route('http://cavitas.localhost/**', async (route) => {
      const { status, contentType, bytes } = await call({ command: 'read', uri: route.request().url() });
      await route.fulfill({ status, headers: { 'Content-Type': contentType, 'Access-Control-Allow-Origin': '*' }, body: Buffer.from(bytes, 'base64') });
    });
    const page = await context.newPage(), errors = [], commands = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.exposeFunction('nativeCommand', async (command, args = {}) => {
      if (command === 'open_file') return call({ command: 'open', path: args.path, cache: join(temp, 'store') });
      if (command === 'seek_file') return call({ command: 'seek', ...args });
      if (command === 'close_file') return call({ command: 'close', id: args.id });
      if (command === 'feature_compute') { commands.push(args.request.command); return call({ command: 'compute', ...args }); }
      if (command === 'file_identity') return { run: null, pending: false, cacheRefused: null };
      if (['take_handed', 'take_pending_paths', 'recent_files'].includes(command)) return [];
      if (command === 'warm_file') throw new Error('nothing to warm');
      return null;
    });
    await page.addInitScript(() => {
      const heard = window.heard = {}, replies = window.replies = new Map();
      window.__TAURI__ = {
        core: {
          convertFileSrc: (id) => `http://cavitas.localhost/${id}`,
          async invoke(command, args) {
            if (command === 'agent_reply') return void replies.get(args.id)?.(args.answer);
            const answer = await window.nativeCommand(command, args);
            return command === 'feature_compute' ? Uint8Array.from(atob(answer.bytes), (letter) => letter.charCodeAt(0)).buffer : answer;
          },
        },
        event: { listen: async (type, told) => { heard[type] = told; return () => delete heard[type]; } },
        window: { getCurrentWindow: () => ({ label: 'main', isFullscreen: async () => false, onResized: async () => () => {} }) },
      };
      let asked = 0;
      window.agent = (route, body) => new Promise((done) => {
        const id = asked += 1;
        replies.set(id, done);
        heard['agent-request']({ payload: { id, route, body } });
      });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.heard['agent-request']);
    const agent = (method) => page.evaluate((named) => window.agent('call', { method: named }), method);
    /** The first answer of `method` that `fits`, asked again until it comes. */
    const until = async (method, fits, seconds) => {
      for (let answer, end = Date.now() + 1000 * seconds; ;) {
        if (fits(answer = await agent(method))) return answer.result;
        if (Date.now() > end) throw new Error(`${method} still says ${JSON.stringify(answer.result?.cavities ?? answer)}\n${errors.join('\n')}`);
        await page.waitForTimeout(200);
      }
    };
    for (const [name, frames] of [['fixed', 20], ['growing', 20]]) {
      commands.length = 0;
      const opened = await page.evaluate((path) => window.agent('app', { method: 'tab.open', params: { path } }), join(temp, `${name}.extxyz`));
      assert.ok(opened.ok, JSON.stringify(opened));
      await until('view.findCavities', ({ ok }) => ok, 60);
      const { cavities } = await until('view.state', ({ result }) => result?.cavities.count && !result.cavities.running && result.cavities.followed, 120);
      assert.equal(commands[0], 'search');
      assert.equal(commands.filter((command) => command === 'follow').length, Math.ceil(frames / 16));
      assert.equal(commands.at(-1), 'link');
      assert.equal(cavities.count, 8);
      console.log(`app, ${name}: ${JSON.stringify(cavities)}`);
      if (process.env.SHOT) writeFileSync(`${process.env.SHOT}-${name}.png`, Buffer.from((await agent('view.capture')).result.png, 'base64'));
    }
    assert.deepEqual(errors, []);
  }
} finally {
  for (const end of ends) await end();
}
