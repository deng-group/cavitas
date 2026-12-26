/**
 * A feature as somebody outside writes one, run through the public interface alone.
 *
 * - On the page Python makes, in both renderers, with the panel closed: clicks at random pixels report the atom, the
 *   piece or the nothing drawn there; hover answers while a feature listens; the pointer still turns the scene.
 * - In a page that imports only `cavitas`: the feature's tile, page, eye, settings, search, widget, command,
 *   chart and own element; its slider changes the picture; twenty additions and removals leave nothing, on the page or
 *   on the graphics card; one that is refused or throws is named and the viewer goes on.
 * - At 744 x 1133 under a finger: the tile, the eye and the way home answer within 44 px.
 * - The five CSS properties of the host reach the panel, and each one left out keeps the value it had.
 * - A run whose cell changes plays, seeks and is read through `run: { frames, scene }`.
 * - The same feature object runs in the Workspace.
 *   node scripts/feature-api.check.mjs [clicks|page|touch|look|run|workspace ...]   (after pnpm build and pnpm build:lib)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';
import { gpuLaunch } from './gpu-browser.mjs';

const web = resolve(import.meta.dirname, '..'), root = resolve(web, '..');
const asked = process.argv.slice(2), wants = (name) => !asked.length || asked.includes(name);
const CLICKS = Number(process.env.CLICKS ?? 1000);
const work = mkdtempSync(join(web, '.feature-api-'));
const fixture = JSON.parse(execFileSync(process.env.PYTHON ?? 'python', ['-c', `
import json, warnings
warnings.simplefilter("ignore")
import numpy as np
from ase import Atoms
import cavitas
places = np.array([[0.25, 0.3, 0.5], [0.72, 0.64, 0.5], [0.5, 0.15, 0.2], [0.15, 0.85, 0.75]])
def frame(index, length=8.0):
    moved = places.copy()
    moved[0] += [0.04 * index, 0.05 * np.sin(index), 0]
    return Atoms("AuCuO2", scaled_positions=moved, cell=np.diag([length, 1.1 * length, length]), pbc=True)
quiet = {"find_cavities_on_open": False}
run = cavitas.View([frame(index) for index in range(12)], **quiet)
growing = cavitas.View([frame(index, 8.0 + 0.5 * index) for index in range(6)], **quiet)
run.document["frames"]["start"] = 11
print(json.dumps({"run": run.document, "growing": growing.selection["documents"]}))
`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').at(-1));

/** The feature: one file with no build tools, which imports nothing. */
const FEATURE = `{
  id: "org.example.diffusion-paths",
  name: "Diffusion Paths",
  engineApi: ">=0.2 <0.3",
  async activate(api) {
    const settings = api.settings({
      radius: { type: "number", default: 0.35, minimum: 0.02, maximum: 1, label: "Path radius" },
      before: { type: "integer", default: 200, minimum: 1, maximum: 5000, label: "Frames shown" },
    });
    const points = [], frames = [];
    for (let frame = 0; frame < api.run.frames; frame += 1) {
      const positions = await api.run.positions(frame);
      points.push([positions[0], positions[1], positions[2]]);
      frames.push(frame);
    }
    const path = api.shapes.tube(points, { frames, radius: settings.radius, before: settings.before, periodicity: "unwrapped", color: "#ff00ff" });
    path.charts = [{ id: "x", label: "Along a", xLabel: "Frame", yLabel: "x", unit: "Å", points: points.map(([x], frame) => ({ x: frame, y: x })) }];
    await api.layers.set("path", path);
    const told = (globalThis.told ??= { click: [], hover: [], frame: [], time: [], setting: [] });
    for (const event of Object.keys(told)) api.on(event, (value) => told[event].push(value));
    globalThis.near = Array.from((await api.run.neighbours(0, 6)).starts);
    api.command("Count frames", () => { globalThis.counted = api.run.frames; });
    api.panel((element) => { element.textContent = "Drawn by the feature"; });
  },
}`;

const boot = { __CAVITAS_SCENE__: { ...fixture.run, style: { ...fixture.run.style, panelOpen: false, showChrome: false, showPanelToggle: false, showTitle: false, axes: { ...fixture.run.style?.axes, show: false } } } };
writeFileSync(join(work, 'studio.html'), '<html><body style="margin:0"><div id="view" style="width:100vw;height:100vh"></div><script type="module" src="./entry.js"></script></body></html>');
writeFileSync(join(work, 'entry.js'), `import { mount, mountWorkspace } from 'cavitas';
const fixture = ${JSON.stringify(fixture)};
const how = new URL(location.href).searchParams.get('how');
const view = document.querySelector('#view');
window.feature = ${FEATURE};
window.errors = [];
window.asked = [];
const open = { settings: { panelOpen: true, transition: 'cut' } };
if (how === 'workspace') {
  window.handle = mountWorkspace(view, { open: async (path) => ({ id: path, title: path, scene: structuredClone(fixture.run) }), close() {} }, { features: [window.feature] });
  window.opened = handle.ready.then(() => handle.open('/one.traj'));
} else if (how === 'run') {
  window.handle = mount(view, fixture.growing[0], { ...open, run: { frames: fixture.growing.length, scene: async (frame) => {
    window.asked.push(frame);
    await new Promise((done) => setTimeout(done, 150));
    return structuredClone(fixture.growing[frame]);
  } } });
} else {
  window.handle = mount(view, fixture.run, { ...open, features: how === 'bare' ? [] : [window.feature], ...(how === 'tiles' ? { tiles: ['org.example.diffusion-paths', 'export', 'structure'] } : {}) });
}
handle.on('error', (error) => window.errors.push(String(error?.message ?? error)));`);

const ui = readFileSync(resolve(root, 'cavitas/studio/assets/cavitas-ui.html'), 'utf8');
const uiPage = (backend) => ui.replace('<head>', `<head><script>Object.assign(window,${JSON.stringify({ ...boot, __CAVITAS_RENDERER__: backend }).replace(/</g, '\\u003c')});window.__CAVITAS_FEATURES__=[${FEATURE}];</script>`);

/** Every pixel of a capture as RGBA rows, worked out in the page. */
const pixels = (url) => new Promise((done, fail) => {
  const image = new Image();
  image.onload = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    done({ width: image.width, height: image.height, data: Array.from(context.getImageData(0, 0, image.width, image.height).data) });
  };
  image.onerror = fail;
  image.src = url;
});
const magenta = ({ data }) => { let count = 0; for (let at = 0; at < data.length; at += 4) if (data[at] > 120 && data[at + 1] < 90 && data[at + 2] > 120) count += 1; return count; };

const failures = [];
const expect = (held, said) => { if (!held) { failures.push(said); console.log(`FAIL ${said}`); } };
const report = (part, values) => console.log(JSON.stringify({ part, ...values }));

let server, browser;
try {
  await build({ configFile: false, root: work, resolve: { alias: { 'cavitas': join(web, 'dist-lib/index.js') } },
    build: { outDir: 'out', rollupOptions: { input: join(work, 'studio.html') } }, logLevel: 'warn' });
  server = createServer((request, response) => {
    const path = request.url.split('?')[0].slice(1);
    if (path.startsWith('ui-')) return response.writeHead(200, { 'Content-Type': 'text/html' }).end(uiPage(path.slice(3)));
    const file = resolve(work, 'out', path);
    if (!file.startsWith(join(work, 'out') + '/')) return response.writeHead(403).end();
    try {
      response.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const address = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(gpuLaunch());
  const visit = async (path, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1, ...options });
    const page = await context.newPage();
    page.on('pageerror', (error) => expect(false, `${path}: page error ${error}`));
    await page.addInitScript(() => {
      // What stands on the card: every buffer and texture made and not deleted.
      const live = { buffers: 0, textures: 0 };
      window.onCard = live;
      for (const [made, gone, kind] of [['createBuffer', 'deleteBuffer', 'buffers'], ['createTexture', 'deleteTexture', 'textures']]) {
        const make = WebGL2RenderingContext.prototype[made], drop = WebGL2RenderingContext.prototype[gone];
        WebGL2RenderingContext.prototype[made] = function () { live[kind] += 1; return make.call(this); };
        WebGL2RenderingContext.prototype[gone] = function (held) { if (held) live[kind] -= 1; return drop.call(this, held); };
      }
    });
    await page.goto(`${address}/${path}`);
    return page;
  };
  const studio = async (how, options) => {
    const page = await visit(`studio.html?how=${how}`, options);
    await page.evaluate(async () => { await handle.ready; await handle.automation?.().ready(); });
    return page;
  };
  const drawn = (page) => page.evaluate(async () => {
    await handle.automation().settled();
    return handle.automation().capture({ scale: 1, crop: false, transparent: false, margin: 0, density: 1 });
  }).then((url) => page.evaluate(pixels, url));

  if (wants('clicks')) for (const backend of ['webgl', 'webgpu']) {
    const page = await visit(`ui-${backend}`);
    await page.waitForFunction(() => window.cavitas?.renderer?.() && window.told, null, { timeout: 120000 });
    await page.evaluate(async () => { await cavitas.ready(); await cavitas.settled(); });
    await page.waitForFunction((wanted) => cavitas.renderedBy().backend === wanted, backend, { timeout: 60000 });
    const picture = await page.evaluate(pixels, await page.evaluate(() => cavitas.capture({ scale: 1, crop: false, transparent: false, margin: 0, density: 1 })));
    const kindAt = (x, y) => {
      const at = 4 * (y * picture.width + x), [r, g, b] = picture.data.slice(at, at + 3);
      if (r > 100 && b > 100 && g < Math.min(r, b) * 0.75) return 'piece';
      if (Math.min(r, g, b) > 235) return 'nothing';
      return Math.max(r, g, b) - Math.min(r, g, b) > 60 ? 'atom' : 'edge';
    };
    // A pixel whose surroundings are not all one thing is an outline or a blend of two, and says nothing.
    const plain = (x, y) => {
      const kind = kindAt(x, y);
      for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) if (kindAt(x + dx, y + dy) !== kind) return null;
      return kind === 'edge' ? null : kind;
    };
    let state = 7;
    const random = () => (state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const spots = { atom: [], piece: [], nothing: [] };
    for (let tries = 0; tries < 400000 && Object.values(spots).flat().length < CLICKS; tries += 1) {
      const x = 4 + Math.floor(random() * (picture.width - 8)), y = 4 + Math.floor(random() * (picture.height - 8)), kind = plain(x, y);
      if (kind && spots[kind].length < Math.ceil(CLICKS / 3)) spots[kind].push([x, y]);
    }
    const before = await page.evaluate(() => JSON.stringify(cavitas.camera()));
    const told = { right: 0, wrong: [] };
    for (const [kind, listed] of Object.entries(spots)) for (const [x, y] of listed) {
      const count = await page.evaluate(() => told.click.length);
      await page.mouse.click(x, y);
      const hit = await page.waitForFunction((had) => told.click.length > had && { hit: told.click.at(-1) }, count, { timeout: 5000 }).then((found) => found.jsonValue()).then(({ hit }) => hit, () => 'none told');
      const got = hit === 'none told' ? hit : hit?.kind ?? 'nothing';
      if (got === kind && (kind !== 'piece' || hit.layer === 'path')) told.right += 1;
      else told.wrong.push({ x, y, drawn: kind, told: got, over: await page.evaluate(([x, y]) => document.elementFromPoint(x, y).outerHTML.slice(0, 200), [x, y]) });
    }
    report('clicks', { backend, atom: spots.atom.length, piece: spots.piece.length, nothing: spots.nothing.length, right: told.right, wrong: told.wrong.length, first: told.wrong.slice(0, 5) });
    expect(!told.wrong.length && spots.atom.length && spots.piece.length, `${backend}: ${told.wrong.length} clicks did not report what is drawn`);
    expect(before === await page.evaluate(() => JSON.stringify(cavitas.camera())), `${backend}: a click moved the picture`);
    await page.mouse.move(...spots.nothing[0]);
    await page.mouse.move(...spots.atom[0], { steps: 4 });
    const over = await page.waitForFunction(() => told.hover.some((hit) => hit?.kind === 'atom'), null, { timeout: 5000 }).then(() => true, () => false);
    expect(over, `${backend}: hover did not report the atom under the pointer`);
    await page.mouse.move(...spots.nothing[1]);
    await page.mouse.down();
    await page.mouse.move(spots.nothing[1][0] + 60, spots.nothing[1][1], { steps: 5 });
    await page.mouse.up();
    const clicks = await page.evaluate(() => told.click.length);
    expect(before !== await page.evaluate(() => JSON.stringify(cavitas.camera())), `${backend}: a drag did not turn the scene`);
    expect(clicks === await page.evaluate(() => told.click.length), `${backend}: a drag was told as a click`);
    await page.context().close();
  }

  const tile = (page) => page.getByRole('button', { name: 'Diffusion Paths', exact: true });
  if (wants('page')) {
    const page = await studio('mount');
    await tile(page).waitFor();
    expect(await page.locator('.home-tile').last().innerText() === 'Diffusion Paths', 'the feature has no tile on home');
    await tile(page).click();
    await page.getByText('Drawn by the feature').waitFor();
    await page.getByText('Along a').waitFor();
    expect(await page.locator('.panel-title').innerText() === 'Diffusion Paths', 'the page is not named after its feature');
    const near = await page.evaluate(() => ({ starts: globalThis.near, worker: performance.getEntriesByType('resource').some(({ name }) => name.includes('neighbours')) }));
    expect(near.starts?.length === 5 && near.starts[4] > 0 && near.worker, `the neighbours were not found by a worker of their own: ${JSON.stringify(near)}`);
    const thin = magenta(await drawn(page));
    const radius = page.locator('[data-setting="org.example.diffusion_paths.radius"]');
    await radius.locator('input[type="range"]').fill('0.7');
    const thick = magenta(await drawn(page));
    report('slider', { thin, thick });
    expect(thin > 200 && thick > thin * 1.3, `the slider did not change the picture: ${thin} then ${thick} pixels`);
    expect((await page.evaluate(() => told.setting.at(-1)))?.value === 0.7, 'the feature did not hear its setting');
    expect((await page.evaluate(() => handle.snapshot().layers['org.example.diffusion-paths:path'].settings.values.radius)) === 0.7, 'the saved layer does not hold the value on screen');
    await page.getByRole('button', { name: 'Hide Path', exact: true }).click();
    const hidden = magenta(await drawn(page));
    await page.getByRole('button', { name: 'Show Path', exact: true }).click();
    expect(hidden === 0 && magenta(await drawn(page)) === thick, `the eye left ${hidden} pixels, or did not bring the path back`);
    await page.getByRole('button', { name: 'Count frames' }).click();
    expect(await page.evaluate(() => globalThis.counted) === 12, 'the command did not run');
    await radius.hover();
    await radius.getByRole('button', { name: 'Show Path radius on the scene' }).click();
    const widget = page.locator('.widget-layer [data-setting="org.example.diffusion_paths.radius"]');
    expect((await widget.innerText()).includes('0.70'), 'the widget does not show its value');
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await page.getByRole('button', { name: 'Search all settings' }).click();
    await page.getByRole('searchbox', { name: 'Search all settings' }).fill('path radius');
    expect(await page.locator('.settings-matches [data-setting="org.example.diffusion_paths.radius"]').count() === 1, 'the panel\'s search does not find the setting');
    await page.keyboard.press('Escape');
    await page.evaluate(() => handle.seek(5));
    expect((await page.evaluate(() => told.frame.at(-1))) === 5, 'the feature did not hear the frame');

    // Whatever it registered goes with it, twenty times over.
    await page.evaluate(() => handle.features.remove('org.example.diffusion-paths'));
    const state = () => page.evaluate(async () => {
      await handle.automation().settled();
      const { shadowRoot } = document.querySelector('#view');
      const card = { ...onCard, ...handle.automation().webGpuBytes() };
      return { card, drawnBy: handle.automation().renderedBy().backend, tiles: shadowRoot.querySelectorAll('.home-tile').length, rows: shadowRoot.querySelectorAll('[data-setting^="org.example"]').length,
        layers: Object.keys(handle.snapshot().layers ?? {}).length, elements: shadowRoot.querySelectorAll('*').length };
    });
    const empty = await state(), bare = await drawn(page);
    const after = [];
    let during;
    for (let cycle = 0; cycle < 20; cycle += 1) {
      await page.evaluate(() => handle.features.add(feature));
      if (!cycle) during = await state();
      if (!cycle) expect(JSON.stringify(during.card) !== JSON.stringify(empty.card) && during.elements > empty.elements, 'the counts of the card and the page do not see a feature at all');
      await page.evaluate(() => handle.features.remove(feature.id));
      after.push(await state());
    }
    report('cycles', { during, empty, second: after[1], last: after.at(-1) });
    const { card, ...parts } = after.at(-1), { card: _empty, ...emptyParts } = empty;
    expect(JSON.stringify(parts) === JSON.stringify(emptyParts), 'something of the feature stayed on the page after twenty cycles');
    expect(card.buffers <= after[1].card.buffers && card.textures <= after[1].card.textures , 'the graphics card holds more after twenty cycles than after two');
    expect(JSON.stringify((await drawn(page)).data) === JSON.stringify(bare.data), 'the picture is not what it was before the feature');
    expect(magenta(bare) === 0, 'the path stayed after its feature was removed');

    for (const [change, said] of [['engineApi: ">=9 <10"', 'requires engineApi >=9 <10; running engineApi is 0.2.0'], ['activate() { throw new Error("no such atom"); }', 'failed in activate: no such atom']]) {
      const refused = await page.evaluate(`handle.features.add({ ...feature, ${change} }).then(() => 'taken', (error) => error.message)`);
      expect(refused.includes('Diffusion Paths') && refused.includes(said), `a feature that cannot run was answered with: ${refused}`);
    }
    await page.evaluate(() => handle.features.add({ id: 'org.example.broken', name: 'Broken', engineApi: '0.2', activate(api) { api.on('frame', () => { throw new Error('broken handler'); }); } }));
    await page.evaluate(() => handle.seek(2));
    expect((await page.evaluate(() => errors.join())).includes('Broken (org.example.broken) failed in its frame handler: broken handler'), 'a handler that threw was not named');
    expect((await page.evaluate(() => handle.snapshot().frame)) === 2, 'the viewer stopped after a handler threw');
    await page.context().close();

    const chosen = await studio('tiles');
    await tile(chosen).waitFor();
    expect((await chosen.locator('.home-tile').allInnerTexts()).join() === 'Diffusion Paths,Export,Structure', 'the host\'s tiles are not the ones it chose, in its order');
    await chosen.context().close();
  }

  if (wants('touch')) {
    const page = await studio('mount', { viewport: { width: 744, height: 1133 }, hasTouch: true, isMobile: true });
    if (!await tile(page).isVisible()) await page.getByRole('button', { name: 'Open the panel (P)' }).tap();
    /** How far from its middle a control still answers, in CSS px each way: the least of the four. */
    const reach = (locator) => locator.evaluate((control) => {
      const box = control.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2, tree = control.getRootNode();
      const answers = (dx, dy) => control.contains(tree.elementFromPoint(x + dx, y + dy));
      return Math.min(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => { let far = 0; while (far < 40 && answers(dx * (far + 1), dy * (far + 1))) far += 1; return far; }));
    });
    const reaches = { tile: await reach(tile(page)) };
    await tile(page).tap();
    await page.getByText('Drawn by the feature').waitFor();
    reaches.eye = await reach(page.getByRole('button', { name: 'Hide Path', exact: true }));
    reaches.command = await reach(page.getByRole('button', { name: 'Count frames' }));
    reaches.home = await reach(page.getByRole('button', { name: 'Home', exact: true }));
    reaches.slider = await reach(page.locator('[data-setting="org.example.diffusion_paths.radius"] input[type="range"]'));
    report('touch', reaches);
    for (const [name, far] of Object.entries(reaches)) expect(far >= 21, `the ${name} answers ${2 * far} px of the 44 a finger needs`);
    await page.getByRole('button', { name: 'Hide Path', exact: true }).tap();
    expect(magenta(await drawn(page)) === 0, 'the eye did not answer a tap');
    await page.context().close();
  }

  if (wants('look')) {
    const page = await studio('mount');
    await tile(page).waitFor();
    const look = () => page.evaluate(() => {
      const { shadowRoot } = document.querySelector('#view'), of = (selector) => getComputedStyle(shadowRoot.querySelector(selector));
      const paint = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      /** A colour as the screen has it, however the browser writes it. */
      const seen = (color) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data; return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgb(${r}, ${g}, ${b}, ${(a / 255).toFixed(2)})`; };
      return { ink: of('.home-label').color, panel: seen(of('.panel-pane').backgroundColor), line: getComputedStyle(shadowRoot.querySelector('.panel-pane')).getPropertyValue('--color-line').trim(), font: of('.home-label').fontFamily, radius: of('.panel-pane').borderTopLeftRadius, muted: of('.panel-pane').getPropertyValue('--color-ink-muted').trim() };
    });
    const set = (values) => page.evaluate((given) => { const { style } = document.querySelector('#view'); for (const [name, value] of Object.entries(given)) value ? style.setProperty(name, value) : style.removeProperty(name); }, values);
    const own = await look();
    const asked = { '--cavitas-ink': 'rgb(200, 0, 0)', '--cavitas-panel': 'rgb(250, 240, 200)', '--cavitas-line': 'rgb(0, 0, 200)', '--cavitas-font': 'monospace', '--cavitas-radius': '6px' };
    const part = { '--cavitas-ink': 'ink', '--cavitas-panel': 'panel', '--cavitas-line': 'line', '--cavitas-font': 'font', '--cavitas-radius': 'radius' };
    for (const [name, value] of Object.entries(asked)) {
      await set({ [name]: value });
      const now = await look();
      report('look', { name, was: own[part[name]], is: now[part[name]] });
      expect(now[part[name]] === value, `${name}: asked for ${value} and got ${now[part[name]]}`);
      for (const [other, key] of Object.entries(part)) if (other !== name) expect(now[key] === own[key], `${name} also changed ${other}`);
      expect((now.muted === own.muted) === (name !== '--cavitas-ink'), `${name}: the softer ink is ${now.muted}`);
      await set({ [name]: null });
      expect(JSON.stringify(await look()) === JSON.stringify(own), `${name}: the look did not come back once it was left out`);
    }
    await page.evaluate(() => handle.set({ settings: { ...handle.snapshot().settings, background: '#101010' } }));
    await set({ '--cavitas-ink': asked['--cavitas-ink'] });
    expect((await look()).ink === asked['--cavitas-ink'], 'a new background wrote over the host\'s ink');
    await page.context().close();
  }

  if (wants('run')) {
    const page = await studio('run');
    const cell = () => page.evaluate(() => handle.automation().cellBox()).then((box) => Math.round(box.right - box.left));
    await page.evaluate(() => handle.features.add({ id: 'org.example.cells', name: 'Cells', engineApi: '0.2', async activate(api) {
      const cells = [];
      for (let frame = 0; frame < api.run.frames; frame += 1) cells.push((await api.run.cell(frame))[0][0]);
      globalThis.cells = cells;
      api.on('frame', (frame) => (globalThis.stepped ??= []).push(frame));
    } }));
    expect((await page.evaluate(() => cells.map((edge) => edge.toFixed(1)).join())) === '8.0,8.5,9.0,9.5,10.0,10.5', 'the feature did not read the changing cell');
    const first = await cell();
    await page.evaluate(() => handle.seek(4));
    await page.evaluate(() => handle.automation().settled());
    const later = await cell();
    await page.evaluate(() => { globalThis.stepped = []; });
    await page.getByRole('button', { name: /^Play/ }).first().click();
    const played = await page.waitForFunction(() => new Set(globalThis.stepped).size >= 6, null, { timeout: 30000 }).then(() => true, () => false);
    report('run', { first, later, asked: await page.evaluate(() => asked.length), stepped: await page.evaluate(() => stepped.slice(0, 8)), errors: await page.evaluate(() => errors) });
    expect(later > first, `the cell on frame 4 (${later} px) is not wider than on the first (${first} px)`);
    expect(played, 'the run did not play through its frames');
    await page.context().close();
  }

  if (wants('workspace')) {
    const page = await visit('studio.html?how=workspace');
    const pane = await page.evaluate(() => window.opened);
    await page.evaluate(async (name) => { await handle.pane(name).seek(11); await handle.pane(name).automation().ready(); }, pane);
    await page.waitForFunction((name) => handle.pane(name).snapshot().layers?.['org.example.diffusion-paths:path'], pane, { timeout: 30000 });
    const picture = await page.evaluate(async (name) => { const a = handle.pane(name).automation(); a.setPanel(true, 'home'); await a.settled(); return a.capture({ scale: 1, crop: false, transparent: false, margin: 0, density: 1 }); }, pane);
    const count = magenta(await page.evaluate(pixels, picture));
    const tiles = await tile(page).count();
    await page.evaluate(() => handle.features.remove('org.example.diffusion-paths'));
    const left = await page.evaluate((name) => Object.keys(handle.pane(name).snapshot().layers ?? {}).length, pane);
    report('workspace', { count, tiles, left, after: await tile(page).count() });
    expect(count > 200 && tiles === 1 && left === 0 && await tile(page).count() === 0, 'the feature did not run in, or did not leave, the Workspace');
    await page.context().close();
  }
} finally {
  await browser?.close();
  if (server) await new Promise((closed) => server.close(closed));
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
console.log('the feature runs, answers, and leaves, through the public interface alone');
