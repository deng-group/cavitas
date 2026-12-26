/**
 * What is kept between draws is made again when the view, the picture or the frame changes (`spec/figure/picture.md`):
 * a layer's field surface, opaque and seen through, a density as surfaces, contours and dots, cavity regions, channels
 * and badges, a layer's text, key and ribbons, translucent polyhedra, the contour and ambient occlusion. After a camera
 * set from code, a jump of frames, a layer set on a later frame, a run played and stopped, and a capture at 1x, at 2x
 * and in tiles, the screen is what drawing it again gives; a capture shows what the screen does, whole as in tiles.
 *   node scripts/kept-images.check.mjs [folder]   (KINDS=field,regions BACKENDS=webgl CANVASES=own run a part; the pictures that fail go into `folder`)
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { chromium } from 'playwright';
import { build } from 'vite';
import { gpuLaunch, logAdapter } from './gpu-browser.mjs';
import { DENSITIES, FRAMES, LANE, writePage } from './kept-images-page.mjs';
import { libraryWorkers } from './library-workers.mjs';

const web = resolve(import.meta.dirname, '..'), folder = process.argv[2] && resolve(process.argv[2]);
if (folder) mkdirSync(folder, { recursive: true });
const asked = (name, all) => process.env[name]?.split(',') ?? all;
const work = mkdtempSync(join(web, '.kept-images-')), input = writePage(work);
const bare = { showCavities: false, showVolume: false };
/** Each kind of kept image: the settings that draw it, and the layer that does, if one. */
const kinds = {
  field: { style: bare, layer: 'field', opacity: 0.6 }, 'opaque field': { style: bare, layer: 'field', opacity: 1 },
  density: { style: { ...bare, showVolume: true, volumeMode: 'surface' } }, contours: { style: { ...bare, showVolume: true, volumeMode: 'contours' } },
  cloud: { style: { ...bare, showVolume: true, volumeMode: 'cloud' } },
  regions: { style: { ...bare, showCavities: true, cavityMode: 'regions' } }, channels: { style: { ...bare, showCavities: true, cavityMode: 'channels' } },
  'regions at full resolution': { style: { ...bare, showCavities: true, cavityMode: 'regions' }, full: true },
  'channels at full resolution': { style: { ...bare, showCavities: true, cavityMode: 'channels' }, full: true },
  badges: { style: { ...bare, showCavities: true, cavityMode: 'spheres', labelCavities: true } },
  'text and key': { style: bare, layer: 'text' }, ribbon: { style: bare, layer: 'ribbon' },
  colours: { style: bare, layer: 'colours' }, words: { style: bare, layer: 'words' },
  ...Object.fromEntries(['field', 'colours', 'meshes', 'tubes', 'labels', 'spheres', 'arrows'].map((of) => [`${of} set again`, { style: bare, again: of }])),
  'densities set again': { style: { ...bare, showVolume: true, volumeMode: 'surface' }, docs: 'densities' }, 'contours set again': { style: { ...bare, showVolume: true, volumeMode: 'contours' }, docs: 'densities' },
  together: { style: bare, layer: 'lane' },
  polyhedra: { style: { ...bare, showPolyhedra: true, polyhedraOpacity: 0.5 } }, effects: { style: { ...bare, showOutline: true, ambientOcclusion: true } },
};
/** The kinds drawn in crimson, which a run is watched for while it plays. */
const tints = ['field', 'opaque field', 'density', 'contours', 'cloud', 'ribbon', 'colours', 'words'];
/** Pixels of two pictures more than \`apart\` levels from each other, and of the first that hold colour. */
const compare = async ([first, second, apart]) => {
  const read = async (url) => {
    const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  };
  const a = await read(first), b = await read(second);
  if (a.width !== b.width || a.height !== b.height) return { differ: Infinity, share: 1 };
  let differ = 0;
  for (let at = 0; at < a.data.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(a.data[at + channel] - b.data[at + channel]) > apart)) differ += 1;
  return { differ, share: (4 * differ) / a.data.length };
};

/** The pixels of a picture that hold the surface's crimson. */
const tinted = async (url) => {
  const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  let held = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at] - data[at + 1] > 40 && data[at + 2] - data[at + 1] > 20) held += 1;
  return held;
};

/** Where the gold atom and the crimson surface stand across a picture. */
const centres = async (url) => {
  const image = await createImageBitmap(await (await fetch(url)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height), sums = { atom: [0, 0], surface: [0, 0] };
  for (let at = 0; at < data.length; at += 4) {
    const [red, green, blue] = data.subarray(at, at + 3), of = red - green > 40 && blue - green > 20 ? sums.surface : red - blue > 60 && green - blue > 30 ? sums.atom : null;
    if (of) { of[0] += (at / 4) % image.width; of[1] += 1; }
  }
  return { atom: sums.atom[0] / sums.atom[1], surface: sums.surface[0] / sums.surface[1] };
};

let server, browser;
const failures = [];
const fail = (what) => { failures.push(what); console.log(`FAIL  ${what}`); };
try {
  await build({ configFile: false, root: work, plugins: [react(), tailwindcss()], resolve: { alias: [libraryWorkers] },
    build: { outDir: join(work, 'out'), rollupOptions: { input } }, worker: { format: 'es' }, logLevel: 'error' });
  server = createServer((request, response) => {
    const file = resolve(work, 'out', request.url === '/' ? 'index.html' : request.url.split('?')[0].slice(1));
    if (!file.startsWith(join(work, 'out') + '/')) return response.writeHead(404).end();
    try {
      response.setHeader('Content-Type', { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' }[extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  browser = await chromium.launch(gpuLaunch());

  for (const backend of asked('BACKENDS', ['webgl', 'webgpu'])) for (const canvas of asked('CANVASES', ['own', 'shared'])) for (const kind of asked('KINDS', Object.keys(kinds))) {
    const which = canvas === 'own' ? 0 : 1, given = kinds[kind];
    const start = async (options) => {
      const page = await browser.newPage({ viewport: { width: 480, height: 360 * (which + 1) } });
      page.on('pageerror', (error) => fail(`${kind}, ${backend}, ${canvas}: ${error}`));
      page.on('console', (message) => { if (/GL_INVALID|WebGL: INVALID/.test(message.text())) fail(`${kind}, ${backend}, ${canvas}: ${message.text().slice(0, 160)}`); });
      await page.addInitScript((backend) => { window.__CAVITAS_RENDERER__ = backend; }, backend);
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.open && window.viewers);
      if (backend === 'webgpu') await logAdapter(page);
      await page.evaluate(([options, count]) => window.open(options, count), [options, which + 1]);
      return page;
    };
    let page = await start(given), seen = 0;
    const on = (work, ...rest) => page.evaluate(([source, which, rest]) => new Function(`return (${source})`)()(window.viewers[which], window.viewers[which].automation(), ...rest), [work.toString(), which, rest]);
    const screen = async () => `data:image/png;base64,${(await page.locator('.host').nth(which).screenshot()).toString('base64')}`;
    const again = () => on(async (_, cavitas) => {
      for (let draw = 0; draw < 4; draw += 1) { cavitas.renderer().draw(); await new Promise((done) => requestAnimationFrame(done)); }
      await cavitas.settled();
    });
    // WebGPU marches the screen's regions at half or at full resolution by the frames before (`spec/rendering/surface-resolve.md`), which moves their lines by part of a pixel; the kinds at full resolution are held to the pixel.
    const either = backend === 'webgpu' && ['regions', 'channels'].includes(kind);
    const same = async (what, first, second, { apart = either ? 40 : 1, most = either ? 0.003 * 480 * 360 : 8 } = {}) => {
      const { differ, share } = await page.evaluate(`(${compare})(${JSON.stringify([first, second, apart])})`);
      seen += 1;
      if (differ <= most) return;
      fail(`${kind}, ${backend}, ${canvas}: ${what}: ${differ} pixels (${(100 * share).toFixed(1)} %)`);
      if (folder) for (const [side, url] of [['is', first], ['ought', second]]) writeFileSync(join(folder, `${[kind, backend, canvas, what, side].join('-').replaceAll(/[^\w-]+/g, '_')}.png`), Buffer.from(url.split(',')[1], 'base64'));
    };
    /** The screen after \`what\`, against the screen once it has been drawn again. */
    const holds = async (what) => {
      await on((_, cavitas) => cavitas.settled());
      const at = await screen();
      await again();
      const later = await screen();
      await same(what, at, later);
      return later;
    };
    const jump = (frame) => on(async (_, cavitas, frame) => { cavitas.setFrame(frame); }, frame);
    const turn = (angles, zoom, offset) => on((_, cavitas, camera) => cavitas.setCamera(camera), { angles, zoom, offset });

    const { again: of, docs } = given;
    /** Every step from one of `count` to another, each taken once. */
    const steps = (count) => {
      const order = [];
      for (let one = 0; one < count; one += 1) for (let other = one + 1; other < count; other += 1) order.push(one, other);
      return [...order, 0];
    };
    const settle = () => on((_, cavitas) => cavitas.settled());
    if (of) {
      const names = await page.evaluate((of) => window.variants(of), of), set = (name) => on((handle, _, of, name) => window.again(handle, of, name), of, name);
      const walk = async (where) => {
        const afresh = [];
        for (const name of names) {
          await on((handle) => handle.layers.remove('kept'));
          await set(name);
          await settle();
          afresh.push(await screen());
          const held = await page.evaluate(`(${tinted})(${JSON.stringify(afresh.at(-1))})`);
          if (held < 30) fail(`${kind}, ${backend}, ${canvas}${where}: ${name}: shows ${held} pixels`);
        }
        let last = names.length - 1;
        for (const now of steps(names.length)) {
          await set(names[now]);
          await settle();
          await same(`${names[now]}, set over ${names[last]}${where}`, await screen(), afresh[now]);
          last = now;
        }
      };
      await walk('');
      await page.close();
      if (of === 'field' || of === 'tubes') {
        page = await start({ ...given, changing: true });
        await jump(0);
        await set(names[0]);
        await jump(5);
        await settle();
        const over = await screen();
        await on((handle) => handle.layers.remove('kept'));
        await set(names[0]);
        await settle();
        await same('a cell that changed under it', over, await screen());
        await walk(', in another cell');
        await page.close();
      }
      console.log(JSON.stringify({ kind, backend, canvas, compared: seen, failures: failures.length }));
      continue;
    }
    if (docs) {
      const count = DENSITIES, afresh = [];
      await page.close();
      for (let first = 0; first < count; first += 1) {
        page = await start({ ...given, first });
        afresh.push(await screen());
        const held = await page.evaluate(`(${tinted})(${JSON.stringify(afresh.at(-1))})`);
        if (held < 100) fail(`${kind}, ${backend}, ${canvas}: density ${first} shows ${held} pixels`);
        await page.close();
      }
      page = await start(given);
      let last = 0;
      for (const now of steps(count).slice(1)) {
        await jump(now);
        await settle();
        await same(`density ${now} after ${last}`, await screen(), afresh[now]);
        last = now;
      }
      await page.close();
      console.log(JSON.stringify({ kind, backend, canvas, compared: seen, failures: failures.length }));
      continue;
    }
    if (kind === 'together') {
      await page.close();
      for (const docs of [undefined, 'laneCells']) {
        page = await start({ ...given, layer: docs ? undefined : 'lane', docs });
        const at = async () => page.evaluate(`(${centres})(${JSON.stringify(await screen())})`);
        const put = (how) => on((handle, _, how) => window.put(handle, 'lane', 1, how), how);
        await on((handle) => handle.set({ settings: { ...handle.snapshot().settings, transition: 'cut' } }));
        await put({});
        await jump(0); await settle();
        const start0 = await at();
        await jump(LANE - 1); await settle();
        const end0 = await at(), pace = (end0.atom - start0.atom) / (LANE - 1), offset = (end0.surface - end0.atom + start0.surface - start0.atom) / 2;
        const lagOf = ({ atom, surface }) => (atom - (surface - offset)) / pace;
        for (const [values, how] of [['an array', {}], ['a function', { read: true }], ['a slow function', { read: true, wait: 120 }]]) for (const busy of [0, 250]) for (const fps of [12, 60]) {
          await jump(0);
          await put(how);
          await settle();
          await page.evaluate((busy) => { window.block = busy && setInterval(() => { const until = performance.now() + busy; while (performance.now() < until); }, busy + 60); }, busy);
          const lags = [], frames = new Set();
          await page.evaluate(([which, fps]) => window.play(which, fps), [which, fps]);
          for (let sample = 0; sample < 20; sample += 1) {
            const seenNow = await at();
            lags.push(lagOf(seenNow));
            frames.add(Math.round((seenNow.atom - start0.atom) / pace));
          }
          await page.evaluate((which) => { clearInterval(window.block); window.play(which, 0); }, which);
          const worst = lags.reduce((most, lag) => (Math.abs(lag) > Math.abs(most) ? lag : most), 0);
          const said = `played from ${values} at ${fps} fps${busy ? ' on a busy page' : ''}, ${docs ? 'its cell changing' : 'its cell fixed'}`;
          console.log(`${kind}, ${backend}, ${canvas}: ${said}: ${frames.size} frames seen, the surface at most ${worst.toFixed(1)} frames behind the atom, ${lags.filter((lag) => Math.abs(lag) > 0.5).length} of ${lags.length} apart`);
          if (!(Math.abs(worst) < 0.5)) fail(`${kind}, ${backend}, ${canvas}: ${said}: the surface is ${worst.toFixed(1)} frames behind the atom`);
          if (frames.size < 3) fail(`${kind}, ${backend}, ${canvas}: ${said}: stood on ${[...frames]}`);
          seen += lags.length;
        }
        await put({});
        for (const to of [30, 3, 18]) {
          await new Promise((done) => setTimeout(done, 400));
          await jump(to);
          const lags = [];
          for (let sample = 0; sample < 4; sample += 1) lags.push(lagOf(await at()));
          if (lags.some((lag) => !(Math.abs(lag) < 0.5))) fail(`${kind}, ${backend}, ${canvas}: right after a jump, ${docs ? 'its cell changing' : 'its cell fixed'}: the surface is ${lags.map((lag) => lag.toFixed(1))} frames behind the atom`);
        }
        await page.close();
      }
      console.log(JSON.stringify({ kind, backend, canvas, compared: seen, failures: failures.length }));
      continue;
    }

    await holds('opened');
    for (const [name, ...camera] of [['turned', [20, 35, 0], 1.2, [0, 0, 0]], ['moved aside', [20, 35, 0], 1.2, [2.5, 1.5, 0]], ['far away', [80, -40, 10], 0.5, [0, 0, 0]], ['near', [10, 25, 0], 1.6, [0, 0, 0]]]) {
      await turn(...camera);
      await holds(`the camera ${name}`);
    }
    // The picture stands aside for a panel (`viewer/lens.ts`), which a capture does not.
    await on((_, cavitas) => cavitas.renderer().setLens({ scale: 1, x: 0.35, y: 0.1 }));
    const before = await holds('at rest beside a panel');
    const take = (options) => on((_, cavitas, options) => cavitas.capture({ crop: false, margin: 0, transparent: false, density: 1, part: 'scene', ...options }), options);
    const taken = {};
    for (const [name, options] of Object.entries({ '1x': { scale: 1 }, '2x': { scale: 2 }, 'tiles at 2x': { scale: 2, tileSize: 200 }, 'twice the density': { scale: 1, density: 2 } })) {
      taken[name] = await take(options);
      await on((_, cavitas) => cavitas.settled());
      await same(`the screen after a capture, ${name}`, await screen(), before);
      await same(`a capture taken again, ${name}`, await take(options), taken[name], { apart: 1, most: 8 });
      await again();
    }
    await on((_, cavitas) => cavitas.renderer().setLens({ scale: 1, x: 0, y: 0 }));
    // Text is laid over a picture afresh, so the screen and the picture agree but for its edges.
    await same('a capture against the screen', taken['1x'], await holds('the panel gone'), { apart: 60, most: 0.012 * 480 * 360 });
    await same('tiles against the whole', taken['tiles at 2x'], taken['2x'], { apart: 1, most: 0.0005 * 4 * 480 * 360 });
    await same('the density against the enlargement', taken['twice the density'], taken['2x'], { apart: 60, most: 0.002 * 4 * 480 * 360 });

    await jump(6);
    const later = await holds('a jump to a distant frame');
    if (given.layer) {
      await on((handle, _, layer, opacity) => window.put(handle, layer, opacity), given.layer, given.opacity);
      await holds('the layer set again on a later frame');
      await same('the layer set again draws what it did', await screen(), later);
      await on((handle) => handle.layers.remove('kept'));
      await on((_, cavitas) => cavitas.settled());
      const { differ } = await page.evaluate(`(${compare})(${JSON.stringify([await screen(), later, 24])})`);
      if (differ < 400) fail(`${kind}, ${backend}, ${canvas}: the layer draws ${differ} pixels at frame 6`);
    }
    await page.close();

    page = await start({ ...given, autoplay: true });
    await turn([10, 25, 0], 1.6, [0, 0, 0]);
    await new Promise((done) => setTimeout(done, 1500));
    await jump(6);
    await same('a run played, stopped at the frame', await holds('a run played and stopped'), later, { most: 40 });
    const drawnBy = await on((_, cavitas) => cavitas.renderedBy().backend);
    if (drawnBy !== backend && kind !== 'cloud') fail(`${kind}, ${canvas}: drawn by ${drawnBy}, not ${backend}`);
    await page.close();

    for (const changing of tints.includes(kind) ? [false, true] : []) {
      if (changing && !given.layer) continue;
      page = await start({ ...given, changing });
      const tint = async () => page.evaluate(`(${tinted})(${JSON.stringify(await screen())})`);
      const rest = [], rates = [];
      for (let frame = 0; frame < FRAMES; frame += 1) { await jump(frame); await on((_, cavitas) => cavitas.settled()); rest.push(await tint()); }
      const least = Math.min(...rest);
      if (least < 100) fail(`${kind}, ${backend}, ${canvas}: at rest a frame shows ${rest} pixels of it`);
      /** The screen in the frames right after `what` on a scene at rest: the surface held until the next one is whole. */
      const follows = async (what, act) => {
        await new Promise((done) => setTimeout(done, 400));
        await act();
        const held = [];
        for (let sample = 0; sample < 5; sample += 1) held.push(await tint());
        seen += held.length;
        if (Math.min(...held) < 0.6 * least) fail(`${kind}, ${backend}, ${canvas}: after ${what}, ${changing ? 'its cell changing' : 'its cell fixed'}: shows ${held} pixels of it, at rest ${least} or more`);
      };
      await follows('a jump of frames', () => jump(2));
      await follows('a jump back', () => jump(5));
      await follows('a camera set', () => turn([15, 25, 0], 1, [0, 0, 0]));
      await follows('a capture', () => on(async (_, cavitas) => { await cavitas.capture({ scale: 2, crop: false }); }));
      await page.evaluate((which) => {
        let angle = 0;
        const step = () => { if (angle === null) return; window.viewers[which].automation().setCamera({ angles: [15, angle += 1, 0] }); requestAnimationFrame(step); };
        window.rest = () => { angle = null; };
        step();
      }, which);
      await follows('a camera begun to turn', () => {});
      await page.evaluate(() => window.rest());
      await turn([0, 0, 0], 1, [0, 0, 0]);
      for (const [values, how] of given.layer && !['text', 'ribbon'].includes(given.layer) ? [['an array', {}], ['a function', { read: true }], ['a slow function', { read: true, wait: 120 }]] : [['an array', {}]]) {
        for (const [fps, transition] of [[12, 'morph'], [12, 'cut'], [60, 'morph'], [60, 'cut']]) {
          await on((handle, _, transition) => handle.set({ settings: { ...handle.snapshot().settings, transition } }), transition);
          await jump(0);
          if (given.layer) await on((handle, _, layer, opacity, how) => window.put(handle, layer, opacity, how), given.layer, given.opacity, how);
          await on((_, cavitas) => cavitas.settled());
          await page.evaluate(([which, fps]) => { window.play(which, fps); }, [which, fps]);
          const held = [], frames = new Set();
          await page.evaluate(() => { window.ticks = []; const tick = (now) => { window.ticks?.push(now); if (window.ticks) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
          for (let sample = 0; sample < 12; sample += 1) {
            await new Promise((done) => setTimeout(done, 30 + 17 * (sample % 5)));
            held.push(await tint());
            frames.add(await on((handle) => handle.snapshot().frame));
          }
          const drawn = await page.evaluate((which) => { window.play(which, 0); const { ticks } = window; window.ticks = null; return Math.round((ticks.length - 1) / (ticks.at(-1) - ticks[0]) * 1000); }, which);
          rates.push(drawn);
          const played = `played from ${values} at ${fps} fps, ${transition}, ${changing ? 'its cell changing' : 'its cell fixed'}`;
          if (frames.size < 3) fail(`${kind}, ${backend}, ${canvas}: ${played}: it stood on ${[...frames]}`);
          if (Math.min(...held) < 0.6 * least) fail(`${kind}, ${backend}, ${canvas}: ${played}: shows ${held} pixels of it, at rest ${least} or more`);
          seen += held.length;
        }
      }
      console.log(`${kind}, ${backend}, ${canvas}, ${changing ? 'cell changing' : 'cell fixed'}: at rest ${least} pixels or more; display frames a second while played ${rates}`);
      await page.close();
    }
    console.log(JSON.stringify({ kind, backend, canvas, compared: seen, failures: failures.length }));
  }
} finally {
  await browser?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(failures, []);
