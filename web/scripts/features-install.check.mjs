/**
 * An installed feature in the pages Python serves, from its zip to its removal, with a features folder of the check's own.
 *
 * - The example `cavitas feature new` writes draws its path as it is, and answers a click on an atom.
 * - Settings lists it: its switch takes it away and brings it back, twenty times over with nothing left on the graphics card.
 * - A new version that throws is taken away, its folder with it, and the old one runs on; one that starts replaces the old one.
 * - Its Python runs in a process of its own; Remove leaves no folder, no tile, no layer and no process.
 * - Under a finger the switch, the fold and Remove answer within 44 px.
 * - It runs in a frame with the policy VS Code gives a notebook, in every pane of a split, and in an export that asks for it.
 * - `cavitas feature dev` starts it again when its file changes, and keeps it where the file no longer runs.
 *   node scripts/features-install.check.mjs [life|python|touch|frame|split|export|dev ...]   (after pnpm build)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const asked = process.argv.slice(2), wants = (name) => !asked.length || asked.includes(name);
const ID = 'org.example.diffusion-paths';
/** Whether the feature runs in a viewer and its layer stands: the panel names its places when asked for one it does not have. */
const stands = `(viewer) => { try { viewer.setPanel(true, '?'); } catch (error) { return ['feature:${ID}', 'layers'].map((place) => error.message.includes(place)); } }`;
/** Pixels of the path, which the check colours magenta; the fog leaves it paler. */
const magenta = (page) => page.evaluate(async () => {
  await cavitas.settled();
  const image = new Image();
  image.src = await cavitas.capture({ scale: 1, crop: false, transparent: false, margin: 0, density: 1 });
  await image.decode();
  const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  let count = 0;
  for (let at = 0; at < data.length; at += 4) if (Math.min(data[at], data[at + 2]) > data[at + 1] + 60) count += 1;
  return count;
});
const work = mkdtempSync(join(tmpdir(), 'cavitas-features-'));
const python = spawn(process.env.PYTHON ?? 'python', [join(import.meta.dirname, 'features-install-fixture.py'), work],
  { env: { ...process.env, CAVITAS_FEATURES: join(work, 'features') }, stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = [];
createInterface({ input: python.stdout }).on('line', (line) => {
  if (!line.startsWith('\x1e')) return;
  const { ok, error } = JSON.parse(line.slice(1)), { resolve: done, reject } = waiting.shift();
  if (error) reject(new Error(error)); else done(ok);
});
python.on('exit', (code) => { for (const { reject } of waiting) reject(new Error(`the Python ended: ${code}`)); });
const ask = (name, positional = [], named = {}) => new Promise((done, reject) => { waiting.push({ resolve: done, reject }); python.stdin.write(`${JSON.stringify([name, positional, named])}\n`); });

const failures = [];
const expect = (held, said) => { if (!held) { failures.push(said); console.log(`FAIL ${said}`); } };
const report = (part, values) => console.log(JSON.stringify({ part, ...values }));
let browser, server;
try {
  browser = await chromium.launch(gpuLaunch());
  const visit = async (url, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1, ...options });
    const page = await context.newPage();
    page.on('pageerror', (error) => expect(false, `page error ${error}`));
    await page.addInitScript(() => {
      const live = { buffers: 0, textures: 0 };
      window.onCard = live;
      for (const [made, gone, kind] of [['createBuffer', 'deleteBuffer', 'buffers'], ['createTexture', 'deleteTexture', 'textures']]) {
        const make = WebGL2RenderingContext.prototype[made], drop = WebGL2RenderingContext.prototype[gone];
        WebGL2RenderingContext.prototype[made] = function () { live[kind] += 1; return make.call(this); };
        WebGL2RenderingContext.prototype[gone] = function (held) { if (held) live[kind] -= 1; return drop.call(this, held); };
      }
    });
    if (url) await page.goto(url);
    return page;
  };
  const running = (page, there = true, timeout = 60000) => page.waitForFunction(`window.cavitas?.setPanel && (${stands})(cavitas)?.every((held) => held === ${there})`, null, { timeout }).then(() => true, () => false);
  const opened = async (url, options) => {
    const page = await visit(url, options);
    await page.waitForFunction(() => window.cavitas?.ready, null, { timeout: 60000 });
    await page.evaluate(async () => { await cavitas.ready(); await cavitas.settled(); });
    return page;
  };
  const place = (page, name) => page.evaluate((name) => { cavitas.setPanel(true, name); }, name);
  const row = (page) => page.locator(`[data-installed="${ID}"]`);

  if (wants('life')) {
    await ask('install', [await ask('pack', ['0.1.0'])]);
    let page = await opened(await ask('serve'));
    expect(await running(page), 'the example that `new` writes does not run');
    await page.evaluate(() => cavitas.setFrame(59));
    const path = await magenta(page);
    report('drawn', { path });
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'features-example.png') });
    expect(path > 100, 'the example that `new` writes drew nothing');
    await page.evaluate(() => cavitas.setPanel(true, 'home'));
    const tile = page.getByRole('button', { name: 'Diffusion Paths', exact: true });
    expect(await tile.count() === 1, 'the feature has no tile');
    await place(page, 'features');
    const toggle = row(page).getByRole('switch', { name: 'Diffusion Paths' });
    expect(await toggle.getAttribute('aria-checked') === 'true', 'Settings does not show the feature on');
    const card = () => page.evaluate(async () => { await cavitas.settled(); return { ...onCard, ...cavitas.webGpuBytes?.() }; });
    const after = [];
    for (let cycle = 0; cycle < 20; cycle += 1) {
      await toggle.click();
      expect(await running(page, false), `cycle ${cycle}: the path stayed after its feature was turned off`);
      after.push(await card());
      if (cycle === 0) expect((await ask('list'))[0].on === false, 'the record does not say the feature is off');
      await toggle.click();
      expect(await running(page), `cycle ${cycle}: the feature did not come back`);
    }
    report('cycles', { second: after[1], last: after.at(-1) });
    expect(after.at(-1).buffers <= after[1].buffers && after.at(-1).textures <= after[1].textures, 'the graphics card holds more after twenty cycles than after two');
    await page.context().close();

    await ask('install', [await ask('pack', ['0.2.0'], { wrong: true })]);
    page = await opened(await ask('serve'));
    expect(await running(page), 'the old version does not run after the new one failed');
    await place(page, 'features');
    await row(page).getByRole('alert').filter({ hasText: 'Diffusion Paths 0.2.0 did not start, so 0.1.0 is kept: no such shape' }).waitFor({ timeout: 30000 }).catch(() => expect(false, 'a new version that throws was not named'));
    report('kept', { folders: await ask('folders'), listed: await ask('list') });
    expect((await ask('folders')).join() === `${ID}/0.1.0`, 'the version that did not start left its folder');
    await page.context().close();

    await ask('install', [await ask('pack', ['0.3.0'])]);
    page = await opened(await ask('serve'));
    expect(await running(page), 'the new version did not run');
    await page.evaluate((id) => cavitas.setPanel(true, `feature:${id}`), ID);
    await page.getByText('Path radius 0.3.0').first().waitFor();
    await page.getByText('Version 0.3.0, by Your name').waitFor();
    expect((await ask('folders')).join() === `${ID}/0.3.0`, 'the old version left its folder');
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Diffusion Paths' }).click();
    expect(await running(page, false), 'the path stayed after its feature was removed');
    await page.getByRole('button', { name: 'Diffusion Paths', exact: true }).waitFor({ state: 'detached' });
    expect(!(await ask('folders')).length && !(await ask('list')).length, 'removing it left a folder or its record');
    await place(page, 'features');
    await page.getByText('No feature is installed.').waitFor();
    await page.context().close();
  }

  if (wants('python')) {
    await ask('install', [await ask('pack', ['1.0.0'], { python: true })]);
    const page = await opened(await ask('serve'));
    const values = await page.waitForFunction(() => globalThis.spread, null, { timeout: 60000 }).then((held) => held.jsonValue(), () => null);
    report('python', { values: values && { ...values, symbols: values.symbols?.length } });
    expect(values?.frames === 60 && values.symbols.length === 108, `the feature's Python answered ${JSON.stringify(values)?.slice(0, 200)}`);
    const alive = () => existsSync(`/proc/${values?.process}`);
    expect(alive() && values.process !== python.pid, 'its Python is not a process of its own');
    await place(page, 'features');
    await row(page).getByRole('button', { name: 'Diffusion Paths' }).click();
    await row(page).getByRole('button', { name: 'Remove', exact: true }).click();
    await row(page).getByRole('button', { name: 'Remove Diffusion Paths' }).click();
    await page.getByText('No feature is installed.').waitFor();
    expect(!alive() && !(await ask('folders')).length, 'removing it left its process, its environment or its folder');
    await page.context().close();
  }

  if (wants('touch')) {
    await ask('install', [await ask('pack', ['1.1.0'])]);
    const page = await opened(await ask('serve'), { viewport: { width: 744, height: 1133 }, hasTouch: true, isMobile: true });
    await running(page);
    await place(page, 'settings');
    const reach = (locator) => locator.evaluate((control) => {
      const box = control.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
      const answers = (dx, dy) => control.contains(document.elementFromPoint(x + dx, y + dy));
      return Math.min(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => { let far = 0; while (far < 40 && answers(dx * (far + 1), dy * (far + 1))) far += 1; return far; }));
    });
    const entry = page.getByRole('button', { name: /^Features/ });
    const reaches = { entry: await reach(entry) };
    await entry.tap();
    reaches.switch = await reach(row(page).getByRole('switch'));
    const fold = row(page).getByRole('button', { name: 'Diffusion Paths' });
    reaches.fold = await reach(fold);
    await fold.tap();
    const remove = row(page).getByRole('button', { name: 'Remove', exact: true });
    await remove.waitFor();
    // The fold opens over a moment, longest where the graphics are software.
    for (let tries = 0; tries < 40 && !((reaches.remove = await reach(remove)) >= 21); tries += 1) await page.waitForTimeout(100);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'features-touch.png') });
    await remove.tap();
    reaches.cancel = await reach(row(page).getByRole('button', { name: 'Cancel' }));
    report('touch', reaches);
    for (const [name, far] of Object.entries(reaches)) expect(far >= 21, `${name} answers ${2 * far} px of the 44 a finger needs`);
    await ask('remove', [ID]);
    await page.context().close();
  }

  if (wants('frame')) {
    await ask('install', [await ask('pack', ['1.2.0'])]);
    const loose = await ask('loose');
    await ask('remove', [ID]);
    // The policy of VS Code's notebook output, which a frame written into the page inherits.
    const policy = "default-src 'none'; script-src https://*.vscode-cdn.net 'unsafe-inline' 'unsafe-eval'; style-src https: 'unsafe-inline'; img-src https: blob: data:; font-src https: data:; connect-src https:; child-src https: data: blob:; worker-src blob:";
    server = createServer((request, response) => response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': policy })
      .end('<!doctype html><html><body style="margin:0"></body></html>'));
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    const page = await visit(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate((html) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.style.cssText = 'width:900px;height:600px;border:0';
      frame.srcdoc = html;
      document.body.append(frame);
    }, loose);
    const frame = await page.waitForFunction(() => document.querySelector('iframe')).then((held) => held.contentFrame());
    const there = await running(frame);
    expect(there, 'the feature does not run in a frame with VS Code\'s policy');
    report('frame', { there });
    await page.context().close();
  }

  if (wants('split')) {
    await ask('install', [await ask('pack', ['1.3.0'])]);
    const page = await visit(await ask('split'));
    const both = await page.waitForFunction(`window.cavitas?.panes?.length === 2 && cavitas.panes.every((pane) => pane && (${stands})(pane).every(Boolean))`, null, { timeout: 60000 }).then(() => true, () => false);
    report('split', { both });
    expect(both, 'the feature does not run in both panes of a split');
    await ask('remove', [ID]);
    await page.context().close();
  }

  if (wants('export')) {
    await ask('install', [await ask('pack', ['1.4.0'])]);
    const given = { with: await ask('export', ['with.html', true]), plain: await ask('export', ['plain.html', false]) };
    await ask('remove', [ID]);
    for (const [name, path] of Object.entries(given)) {
      const page = await visit(`file://${path}`);
      await page.waitForFunction(() => document.querySelector('#player')?.hasAttribute('data-ready'), null, { timeout: 60000 });
      const there = await running(page, true, name === 'with' ? 30000 : 3000);
      report('export', { name, there });
      expect(there === (name === 'with'), `an export ${name === 'with' ? 'that asks for its features does not run them' : 'runs a feature it did not ask for'}`);
      await page.context().close();
    }
  }

  if (wants('dev')) {
    await ask('pack', ['2.0.0']);
    const folder = join(work, 'written/diffusion-paths'), script = join(folder, 'web/index.js');
    const page = await opened(await ask('dev', [folder]));
    expect(await running(page), 'the folder\'s feature does not run');
    await page.evaluate((id) => cavitas.setPanel(true, `feature:${id}`), ID);
    await page.getByText('Path radius 2.0.0').first().waitFor();
    expect(!await page.getByRole('button', { name: 'Remove', exact: true }).count(), 'a feature that runs from its folder offers Remove');
    const text = readFileSync(script, 'utf8');
    writeFileSync(script, text.replace('Path radius 2.0.0', 'Width'));
    await page.getByText('Width', { exact: true }).first().waitFor({ timeout: 15000 }).catch(() => expect(false, 'a changed file did not start the feature again'));
    writeFileSync(script, `${text}\nconst = 1;`);
    await page.getByRole('alert').filter({ hasText: 'SyntaxError' }).waitFor({ timeout: 15000 }).catch(() => expect(false, 'a file that cannot be read was not named'));
    expect(await running(page), 'a file that cannot be read took the feature away');
    writeFileSync(script, text);
    await page.getByText('Path radius 2.0.0').first().waitFor({ timeout: 15000 }).catch(() => expect(false, 'the feature did not come back once its file was right'));
    report('dev', { folders: await ask('folders') });
    await page.context().close();
  }
} finally {
  await browser?.close();
  if (server) await new Promise((closed) => server.close(closed));
  python.stdin.end();
  await new Promise((done) => { if (python.exitCode !== null) done(); else python.once('exit', done); });
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
console.log('an installed feature runs, is switched, updated, kept, and removed with nothing left');
