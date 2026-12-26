/**
 * A resting density is whole when `window.cavitas.settled()` resolves (`spec/rendering/full-view.md`): on a page just
 * opened the screen, and a picture taken at once or mid-march, are what they are seconds later and after the view has
 * turned away and back, on a card that marches it in bands, on one marked slow and without antialiasing. The screen may
 * round a mixed pixel one level away, its last bands being laid over resolved pixels.
 *   DOCUMENTS=... BASELINE=... node scripts/density-rest.check.mjs   (see density-pictures.check.mjs)
 */
import assert from 'node:assert/strict';
import { setTimeout as after } from 'node:timers/promises';
import { harness } from './march-harness.mjs';

const h = await harness(), failures = [];
const both = { count: 2, mode: 'both' }, repeat = { a: both, b: both, c: both };
const capture = (page) => page.evaluate(() => window.cavitas.capture({ scale: 1, crop: false, margin: 0, transparent: false }));
const read = (page) => page.evaluate(async () => Array.from((await window.cavitas.webGpuPicture(true)).pixels).join());
const screen = async (page) => (await page.screenshot()).toString('base64');
/** The most any channel of two screenshots differs. */
const furthest = (page, first, second) => page.evaluate(async ([first, second]) => {
  const read = async (png) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [a, b] = [await read(first), await read(second)];
  return a.reduce((most, value, at) => Math.max(most, Math.abs(value - b[at])), 0);
}, [first, second]);
const turn = (page, x) => page.evaluate(async (x) => { window.cavitas.setCamera({ angles: [x, 0, 0], zoom: 1 }); await window.cavitas.settled(); }, x);
try {
  for (const name of ['triclinic', 'disordered']) for (const [kind, options] of Object.entries({
    bands: {}, repeated: { style: { repeat } }, slow: { style: { repeat }, boot: { __CAVITAS_SLOW_DENSITY__: true } },
    'slow, not antialiased': { style: { repeat }, boot: { __CAVITAS_SLOW_DENSITY__: true }, scene: { antialias: false } },
  })) {
    const { page, errors, close } = await h.open('B', { ...options, name, size: [320, 240], rest: false, style: { showCavities: false, volumeMode: 'surface', ...options.style } });
    const seen = {};
    seen['a picture before the page rests'] = [await capture(page)];
    await page.evaluate(() => window.cavitas.settled());
    seen['the screen'] = [await screen(page)];
    seen['the frame read back'] = [await read(page)];
    await after(2500);
    const look = async () => { seen['a picture before the page rests'].push(await capture(page)); await page.evaluate(() => window.cavitas.settled()); seen['the screen'].push(await screen(page)); seen['the frame read back'].push(await read(page)); };
    await look();
    await turn(page, 40);
    const away = await read(page);
    await page.evaluate(() => new Promise((drawn) => { window.cavitas.setCamera({ angles: [0, 0, 0], zoom: 1 }); requestAnimationFrame(() => requestAnimationFrame(drawn)); }));
    seen['the frame read back'].push(await read(page));
    await page.evaluate(() => window.cavitas.settled());
    await look();
    const [first, ...later] = seen['the screen'];
    delete seen['the screen'];
    for (const one of later) { const off = await furthest(page, first, one); if (off > 1) failures.push(`${name}, ${kind}: the screen is ${off} levels from what it is later`); }
    for (const [what, taken] of Object.entries(seen)) if (new Set(taken).size > 1) failures.push(`${name}, ${kind}: ${what} is not what it is later (${taken.map((one) => one === taken.at(-1))})`);
    if (away === seen['the frame read back'][0]) failures.push(`${name}, ${kind}: the view did not turn`);
    if (errors.length) failures.push(`${name}, ${kind}: ${errors}`);
    console.log(JSON.stringify({ name, kind, failures: failures.length }));
    await close();
  }
} finally {
  await h.close();
}
assert.deepEqual(failures, []);
