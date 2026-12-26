import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const files = ['sample_data/Al_0co2-1.cif', 'desktop/fixtures/stream.extxyz', 'desktop/fixtures/variable.extxyz'];

// Served from an example's installed node_modules, as the disposal page is.
export const filesHTML = `<!doctype html><html><head><link rel="icon" href="data:,"><script type="importmap">{"imports":{"cavitas/io":"/modules/cavitas/dist/io/index.js","cavitas":"/modules/cavitas/dist/studio/index.js"}}</script></head><body style="margin:0"><div id="host" style="width:640px;height:480px"></div><script type="module">
import { mount } from 'cavitas';
import { open } from 'cavitas/io';
const Native = window.Worker;
const reading = new Set();
window.Worker = class extends Native {
  constructor(url, ...rest) { super(url, ...rest); if (String(url).includes('reader.worker')) reading.add(this); }
  terminate() { reading.delete(this); super.terminate(); }
};
const bytesOf = (text) => new TextEncoder().encode(text);
const drawn = async (handle) => {
  const canvas = await handle.automation().renderer().picture();
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
};
const differing = (data, other) => { let count = 0; for (let at = 0; at < data.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(data[at + channel] - other(at, channel)) > 20)) count++; return count; };
window.openAndDraw = async (text, name) => {
  const file = await open(bytesOf(text), name);
  const errors = [];
  const handle = mount(document.querySelector('#host'), file.scene, { ...file, settings: { showChrome: false, panelOpen: false } });
  handle.on('error', (error) => errors.push(error.message));
  await handle.ready;
  const first = await drawn(handle);
  const found = { name, frames: file.frames, changing: Boolean(file.run), reading: reading.size, pixels: differing(first, (at, channel) => first[channel]) };
  if (file.frames > 1) {
    found.moved = 0; found.places = {};
    for (const frame of new Set([0, Math.floor(file.frames / 4), Math.floor(3 * file.frames / 4), file.frames - 1])) {
      await handle.seek(frame);
      const seen = await drawn(handle);
      found.moved = Math.max(found.moved, differing(seen, (at, channel) => first[at + channel]));
      found.places[frame] = handle.automation().points();
    }
    found.frame = handle.snapshot().frame;
  } else {
    handle.set({ settings: { ...handle.snapshot().settings, showPolyhedra: true } });
    for (let turn = 0; turn < 100 && !errors.length; turn += 1) await new Promise(requestAnimationFrame);
  }
  handle.dispose(); file.close();
  return { ...found, errors, left: reading.size };
};
window.refusal = (text, name) => open(bytesOf(text), name).then(() => null, (error) => error.message);
window.filesReady = true;
</script></body></html>`;

/** Open a structure, a run and a run whose cell changes with the installed packages, and draw each. */
export async function openFiles(browser, url) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  try {
    await page.goto(url + '/files.html');
    await page.waitForFunction(() => window.filesReady);
    const opened = [];
    for (const path of files) opened.push(await page.evaluate(([text, name]) => window.openAndDraw(text, name), [readFileSync(join(root, path), 'utf8'), basename(path)]));
    const [structure, run, changing] = opened;
    console.log('files ' + JSON.stringify(opened.map(({ places, ...file }) => file)));
    for (const file of opened) {
      assert(file.pixels > 100, `${file.name} has no drawn atoms`);
      assert.equal(file.left, 0, `${file.name} left its reader running`);
    }
    assert.equal(structure.reading, 0, 'an open structure keeps no reader');
    assert.match(structure.errors.join(), /polyhedra .*a file opened in the browser has none/);
    assert.deepEqual([run.frame, run.changing, changing.frame, changing.changing], [run.frames - 1, false, changing.frames - 1, true]);
    // A molecule of two small atoms goes from one place of the picture and comes to another: some 100 pixels.
    for (const file of [run, changing]) { assert(file.moved > 50, `${file.name} did not move: ${file.moved} pixels`); assert.deepEqual(file.errors, []); }
    // The molecule of the run goes through two cells: at every frame each atom is drawn where the file has it, taken into the cell.
    const lines = readFileSync(join(root, files[1]), 'utf8').split('\n'), rows = Number(lines[0]) + 2, side = Number(/Lattice="([\d.]+)/.exec(lines[1])[1]);
    for (const [frame, places] of Object.entries(run.places)) for (const line of lines.slice(frame * rows + 2, (Number(frame) + 1) * rows)) {
      const at = line.trim().split(/\s+/).slice(1, 4).map((value) => ((value % side) + side) % side);
      assert(places.some((place) => Math.hypot(...place.map((value, axis) => value - at[axis])) < 0.01), `${run.name}, frame ${frame}: no atom is drawn at ${at.map((value) => value.toFixed(2))}`);
    }
    assert.match(await page.evaluate(() => window.refusal('nothing here is a structure', 'notes.txt')), /^notes\.txt: its name names no format/);
    return opened;
  } finally { await page.close(); }
}

/** Drop a CIF, and then a file that is none, on the page of `examples/npm/open-file`. */
export async function dropFiles(browser, url) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  /** Drop a file on the page; what the page then says, once it says something else. */
  const drop = async (name, text) => {
    const before = await page.locator('#said').textContent();
    await page.evaluate(([name, text]) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], name));
      dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }));
    }, [name, text]);
    await page.waitForFunction((before) => document.querySelector('#said').textContent !== before, before);
    return page.locator('#said').textContent();
  };
  try {
    await page.goto(url);
    assert.equal(await drop(basename(files[0]), readFileSync(join(root, files[0]), 'utf8')), basename(files[0]));
    await page.waitForFunction(() => { const canvas = document.querySelector('#viewer').shadowRoot?.querySelector('canvas'); return canvas?.width > 0 && canvas.height > 0; });
    assert.match(await drop('notes.txt', 'nothing here is a structure'), /names no format/);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
