/**
 * Find cavities on a page Python serves, over its real session (`spec/engine/workers.md`, "The cavity search").
 *
 *   node scripts/cavity-session.check.mjs   (after pnpm build)
 *
 * A structure is searched by the panel's button, a run by an agent and then followed through its frames, and a set of
 * structures as it opens and as it is stepped, one structure at a time. Each time the page draws the cavities the view that
 * served it then holds.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const root = resolve(import.meta.dirname, '../..');
const KERNEL = `
import json, sys
import numpy as np, ase.io, cavitas
from pymatgen.io.ase import AseAtomsAdaptor
path = "sample_data/Al_0co2-1.cif"
atoms = ase.io.read(path)
moved = [atoms.positions + 0.08 * np.sin(step + np.arange(len(atoms)))[:, None] for step in range(20)]
grown = []
for step in range(3):
    frame = atoms.copy()
    frame.set_cell(frame.cell * (1 + 0.004 * step), scale_atoms=True)
    grown.append(frame)
views = {
    "structure": cavitas.View(path, cavities=False),
    "run": cavitas.View(cavitas.Trajectory(AseAtomsAdaptor.get_structure(atoms), np.stack(moved)), cavities=False),
    "set": cavitas.View(grown, cavities=False, find_cavities_on_open=True),
}
print(json.dumps({name: view.serve().url for name, view in views.items()}), flush=True)
for line in sys.stdin:
    name, *rest = line.split()
    view = views[name]
    if rest == ["find"]:
        answer = view.agent.send("view.findCavities", {})
    elif rest == ["state"]:
        answer = view.agent.send("view.state", {})["cavities"]
    else:
        documents = [view.document] if view.selection is None else view.selection["documents"]
        answer = [[cavity["label"] for cavity in document["cavities"]] for document in documents]
    print(json.dumps(answer), flush=True)
`;

const kernel = spawn(process.env.PYTHON ?? 'python', ['-c', KERNEL], { cwd: root, env: { ...process.env, PYTHONPATH: root, PYTHONWARNINGS: 'ignore' }, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: kernel.stdout })[Symbol.asyncIterator]();
const heard = async () => { for (;;) { const { value, done } = await lines.next(); if (done) throw new Error('the kernel ended'); if (/^[[{]/.test(value)) return JSON.parse(value); } };
const ask = (question) => { kernel.stdin.write(`${question}\n`); return heard(); };
const browser = await chromium.launch(gpuLaunch());
try {
  const urls = await heard();
  const opened = async (name) => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    page.errors = [];
    page.on('pageerror', (error) => page.errors.push(error.message));
    await page.goto(urls[name]);
    await page.waitForFunction(() => window.cavitas?.points().length > 0, null, { timeout: 30_000 });
    return page;
  };
  /** The first state of `name` in which its cavities are `fits`. */
  const until = async (page, name, fits) => {
    for (const end = Date.now() + 60_000; ;) {
      const cavities = await ask(`${name} state`);
      if (fits(cavities)) return cavities;
      assert.ok(Date.now() < end, `${name} still says ${JSON.stringify(cavities)}\n${page.errors.join('\n')}`);
      await page.waitForTimeout(150);
    }
  };
  const drawn = (page) => page.evaluate(() => { window.cavitas.setSettings({ showCavities: true }); return window.cavitas.settled().then(() => Object.keys(window.cavitas.markers()).sort()); });

  const structure = await opened('structure');
  await structure.evaluate(() => window.cavitas.setPanel(true, 'cavities'));
  assert.equal((await ask('structure state')).count, 0);
  await structure.locator('button:has-text("Find cavities")').first().click({ timeout: 8000 }).catch(async (error) => { throw new Error(`${error.message}\n${await structure.locator('.panel-pane').innerText()}`); });
  await until(structure, 'structure', ({ count, running }) => count > 0 && !running);
  const [held] = await ask('structure labels');
  assert.ok(held.length > 0);
  assert.deepEqual(await drawn(structure), [...held].sort());
  console.log(`structure: ${held.join(' ')}`);

  const run = await opened('run');
  assert.equal((await ask('run find')).started, true);
  const followed = await until(run, 'run', ({ followed, following }) => followed && !following);
  await run.evaluate(() => window.cavitas.setFrame(7));
  assert.ok((await drawn(run)).length > 0);
  console.log(`run: ${JSON.stringify(followed)}`);

  const set = await opened('set');
  await until(set, 'set', ({ count, running }) => count > 0 && !running);
  await set.keyboard.press('ArrowDown');
  await set.waitForTimeout(500);
  await until(set, 'set', ({ count, running }) => count > 0 && !running);
  const members = await ask('set labels');
  assert.ok(members[0].length > 0 && members[1].length > 0, 'the structures shown are searched');
  assert.deepEqual(members[2], [], 'one nobody opened is not');
  console.log(`set: ${JSON.stringify(members)}`);
  for (const page of [structure, run, set]) assert.deepEqual(page.errors, []);
} finally {
  await browser.close();
  kernel.kill();
}
