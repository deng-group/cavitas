/** Interactive LOD and exact saved-picture checks against frozen finest bundles. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { harness, hash, documents } from './march-harness.mjs';

const output = resolve(process.env.OUT ?? 'artifacts/field-detail');
mkdirSync(output, { recursive: true });
const h = await harness(), rows = [];
const rounds = Number(process.env.ROUNDS ?? 5), poses = Number(process.env.POSES ?? 5);
const fixtureNames = (process.env.FIXTURES ?? 'alf,triclinic,disordered,moving').split(',');
const metadata = { revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  driver: hash(readFileSync(import.meta.filename)), rounds, poses,
  fixtures: Object.fromEntries(fixtureNames.map(name => [name, hash(readFileSync(resolve(documents, `${name}.json`)))])) };
const save = () => writeFileSync(resolve(output, 'result.json'), JSON.stringify({ metadata, hashes: h.hashes, atomCoverage: false, rows }, null, 2));
let referenceCase = '', referencePictures = new Map(), referenceZooms;
function diff(a, b) {
  const aa = Buffer.from(a, 'base64'), bb = Buffer.from(b, 'base64');
  assert.equal(aa.length, bb.length);
  const histogram = new Array(256).fill(0);
  let different = 0, over8 = 0, over32 = 0, worst = 0, coverage = 0;
  const bg = [...aa.subarray(0, 3)];
  for (let i = 0; i < aa.length; i += 4) {
    let maximum = 0;
    for (let c = 0; c < 4; c++) maximum = Math.max(maximum, Math.abs(aa[i + c] - bb[i + c]));
    histogram[maximum]++; if (maximum) different++;
    if (maximum > 8) over8++; if (maximum > 32) over32++; worst = Math.max(worst, maximum);
    const empty = p => bg.every((v, c) => Math.abs(p[i + c] - v) <= 1);
    if (empty(aa) !== empty(bb)) coverage++;
  }
  return { different, over8, over32, worst, coverage, histogram, pixels: aa.length / 4 };
}
async function shot(page, { zoom, round = 0, pose = 0, capture = false, tiled = false }) {
  await page.bringToFront();
  return page.evaluate(async ({ zoom, round, pose, capture, tiled }) => {
    const a = window.cavitas, v = a.renderer();
    a.setCamera({ angles: [40 + pose * 13, 30 - pose * 11, round * 3], zoom, offset: [0, 0, 0] });
    if (a.frames > 1) {
      const at = (round + pose) % (a.frames - 1); a.setFrame(at); await a.settled();
      if (pose % 2 && !a.setPhase(at, at + 1, .37)) throw Error('field interpolation refused');
    }
    await a.settled(); v.draw(true);
    const actual = a.renderedBy();
    if (actual.backend !== window.__CAVITAS_RENDERER__) throw Error('wrong renderer after zoom: ' + JSON.stringify(actual));
    const levels = v.fieldDetails?.() ?? [];
    let pixels, width, height;
    if (capture) {
      const image = new Image(); image.src = await a.capture({ scale: 1, crop: false, margin: 0, ...(tiled ? { tileSize: 96 } : {}) });
      await image.decode(); const canvas = document.createElement('canvas');
      width = canvas.width = image.width; height = canvas.height = image.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0); pixels = ctx.getImageData(0, 0, width, height).data;
    } else if (a.renderedBy().backend === 'webgpu') {
      const picture = await a.webGpuPicture(true); if (!picture) throw Error('missing GPU picture');
      ({ pixels, width, height } = picture);
    } else {
      const canvas = v.getCanvas(), gl = canvas.getContext('webgl2');
      width = canvas.width; height = canvas.height; const raw = new Uint8Array(width * height * 4);
      v.draw(true); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      pixels = new Uint8Array(raw.length);
      for (let y = 0; y < height; y++) pixels.set(raw.subarray((height - y - 1) * width * 4, (height - y) * width * 4), y * width * 4);
    }
    let encoded = ''; for (let i = 0; i < pixels.length; i += 32768) encoded += String.fromCharCode(...pixels.subarray(i, i + 32768));
    return { encoded: btoa(encoded), width, height, levels, actual: actual.backend, after: v.fieldDetails?.() ?? [] };
  }, { zoom, round, pose, capture, tiled });
}
try {
  for (const name of fixtureNames)
    for (const mode of (process.env.MODES ?? 'regions,channels').split(','))
      for (const projection of (process.env.PROJECTIONS ?? 'perspective,orthographic').split(','))
        for (const backend of (process.env.BACKENDS ?? 'webgpu,webgl').split(',')) {
          const caseKey = `${name}/${mode}/${projection}`;
          if (referenceCase !== caseKey) { referenceCase = caseKey; referencePictures = new Map(); referenceZooms = undefined; }
          const density = mode.startsWith('density');
          const style = { cavityMode: density ? 'spheres' : mode, regionOutline: 'edges', projection, labelCavities: false,
            ...(density ? { showCavities: false, showVolume: true, volumeMode: mode === 'density-contours' ? 'contours' : 'surface' } : {}) };
          const options = { name, style, backend, boot: { __CAVITAS_COVERAGE__: false } };
          const a = await h.open('A', options), b = await h.open('B', options);
          try {
            const fine = await shot(b.page, { zoom: 1 });
            assert.ok(fine.levels.length, `${name}/${mode}/${backend}: missing level report`);
            assert.ok(fine.levels.every(d => d.levels.every(l => l === 0)), 'zoomed-in field must stay finest');
            let zooms;
            if (referenceZooms) zooms = referenceZooms;
            else if (process.env.ZOOMS) zooms = process.env.ZOOMS.split(',').map(Number);
            else {
              let zoom = 1, detail = fine;
              for (let i = 0; i < 14 && detail.levels.every(d => d.levels.every(l => l === 0)); i++) {
                zoom /= 2; detail = await shot(b.page, { zoom });
              }
              assert.ok(detail.levels.some(d => d.levels.some(l => l > 0)), 'zooming out never selects a coarse field');
              let low = zoom, high = zoom * 2;
              for (let i = 0; i < 5; i++) {
                const mid = (low + high) / 2, test = await shot(b.page, { zoom: mid });
                if (test.levels.some(d => d.levels.some(l => l > 0))) low = mid; else high = mid;
              }
              zooms = [low * .9, low * .45];
            }
            if (backend === 'webgpu') referenceZooms = zooms;
            let coarse = 0;
            for (let round = 0; round < rounds; round++) for (let pose = 0; pose < poses; pose++)
              for (const zoom of [1, ...zooms]) {
                const pair = [];
                for (const opened of [a, b]) pair.push(await shot(opened.page, { zoom, round, pose }));
                const comparison = diff(pair[0].encoded, pair[1].encoded);
                const referenceKey = `${round}/${pose}/${zoom}`;
                if (backend === 'webgpu') referencePictures.set(referenceKey, pair[0].encoded);
                const referenceParity = backend === 'webgl' && referencePictures.has(referenceKey)
                  ? diff(referencePictures.get(referenceKey), pair[0].encoded) : undefined;
                if (referenceParity) assert.ok(referenceParity.coverage <= referenceParity.pixels * .01, 'base rasterizer coverage exceeds its region tolerance');
                coarse += Number(pair[1].levels.some(d => d.levels.some(l => l > 0)));
                const row = { name, mode, projection, backend, actual: pair[1].actual, round, pose, zoom, levels: pair[1].levels, ...comparison, referenceParity };
                rows.push(row);
                if (zoom === 1) {
                  assert.equal(comparison.different, 0, JSON.stringify(row));
                  assert.ok(pair[1].levels.every(d => d.levels.every(l => l === 0)), 'zoomed-in report retained a coarse level');
                }
                else assert.ok(comparison.coverage <= comparison.pixels * .01, JSON.stringify(row));
              }
            assert.ok(coarse > 0, 'subpixel test did not exercise a coarse level');
            for (const tiled of [false, true]) for (const zoom of [1, zooms[0]]) {
              const pair = [];
              for (const opened of [a, b]) pair.push(await shot(opened.page, { zoom, capture: true, tiled }));
              const comparison = diff(pair[0].encoded, pair[1].encoded);
              const row = { name, mode, projection, backend, capture: true, tiled, zoom, ...comparison };
              rows.push(row); assert.equal(comparison.different, 0, JSON.stringify(row));
              // Capture restores and redraws the interactive pane before returning; compare saved pixels themselves.
            }
            assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
            save();
            console.log(JSON.stringify({ name, mode, projection, backend, zooms, coarse, rows: rows.length }));
          } finally { await a.close(); await b.close(); }
        }
} finally {
  save();
  await h.close();
}
