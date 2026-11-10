/** Exact RGBA comparison against saved base bundles, with every differing pixel counted.
 * BASELINE=<bundle directory> node scripts/march-pictures.check.mjs
 * Prepare fixtures with check-field-surface.sh and prepare-field-pages.py first.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { harness, hash, documents } from './march-harness.mjs';

const output = resolve(process.env.OUT ?? 'artifacts/march-pictures');
mkdirSync(output, { recursive: true });
const rounds = Number(process.env.ROUNDS ?? 5), poses = Number(process.env.POSES ?? 5);
const repeat = { a: { count: 2, mode: 'positive' }, b: { count: 1, mode: 'both' }, c: { count: 1, mode: 'both' } };
const styles = {
  'spheres-rim': { cavityMode: 'spheres', cavityBorderMode: 'rim' },
  'spheres-none': { cavityMode: 'spheres', cavityBorderMode: 'none' },
  'spheres-outline': { cavityMode: 'spheres', cavityBorderMode: 'rim', cavityOpacity: 0 },
};
for (const cavityMode of ['regions', 'channels']) for (const regionOutline of ['none', 'silhouette', 'edges']) {
  styles[`${cavityMode}-${regionOutline}`] = { cavityMode, regionOutline };
}
Object.assign(styles, {
  cut: { cavityMode: 'channels', regionOutline: 'edges', cut: { hkl: [1, 1, 0], distance: 1.5 } },
  hidden: { cavityMode: 'regions', regionOutline: 'edges' },
  repeated: { cavityMode: 'regions', regionOutline: 'edges', repeat, showPeriodicCavities: true },
  shifted: { cavityMode: 'channels', regionOutline: 'silhouette', repeat, showPeriodicCavities: true, window: { origin: [.5, -.25, .125] } },
});
const cases = [];
for (const name of ['alf', 'triclinic', 'disordered', 'moving']) for (const [mode, style] of Object.entries(styles)) {
  cases.push({ name, mode, style, hidden: mode === 'hidden' });
}
for (const name of ['alf', 'moving']) {
  cases.push({ name, mode: 'split', split: true, style: styles['regions-edges'] });
  cases.push({ name, mode: 'capture', capture: true, style: styles['regions-edges'] });
  cases.push({ name, mode: 'tiled-capture', capture: true, tiled: true, style: styles['channels-edges'] });
  cases.push({ name, mode: 'offline', offline: true });
}
const previous = process.env.RESUME === '1' ? JSON.parse(readFileSync(resolve(output, 'result.json'), 'utf8')) : null;
const rows = [], h = await harness();
const metadata = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  baseline: readFileSync(resolve(process.env.BASELINE, 'revision'), 'utf8').trim(),
  node: process.version, flags: process.env.CHROME_ARGS,
  driver: hash(readFileSync(import.meta.filename)),
  fixtures: Object.fromEntries(['alf', 'triclinic', 'disordered', 'moving'].map(name =>
    [name, hash(readFileSync(resolve(documents, `${name}.json`)))])) };
const save = () => writeFileSync(resolve(output, 'result.json'), JSON.stringify({ metadata, hashes: h.hashes, rounds, poses, rows }, null, 2));
let validated = false;
try {
  if (previous) {
    assert.deepEqual(previous.hashes, h.hashes, 'resumed viewer bundles changed');
    assert.deepEqual(previous.metadata.fixtures, metadata.fixtures, 'resumed fixtures changed');
    assert.equal(previous.metadata.baseline, metadata.baseline);
    assert.equal(previous.metadata.flags, metadata.flags);
    assert.equal(previous.rounds, rounds); assert.equal(previous.poses, poses);
    assert.ok(previous.rows.every(r => r.different === 0), 'previous picture differences must be resolved first');
    rows.push(...previous.rows);
    metadata.previousDrivers = [...(previous.metadata.previousDrivers ?? []), previous.metadata.driver];
  }
  validated = true;
  for (const item of cases.filter(c => !process.env.CASES || process.env.CASES.split(',').includes(c.mode))) {
    for (const backend of (item.offline || item.split ? ['webgl'] : (process.env.BACKENDS ?? 'webgpu,webgl').split(','))) {
      const completed = rows.filter(r => r.fixture === item.name && r.mode === item.mode && r.requestedBackend === backend);
      if (completed.length) {
        assert.equal(completed.length, rounds * poses * (item.split ? 2 : 1), 'incomplete saved picture case');
        continue;
      }
      const shots = [];
      for (const arm of ['A', 'B']) {
        const opened = await h.open(arm, { ...item, backend });
        const { page } = opened;
        try {
          const images = [];
          for (let round = 0; round < rounds; round++) for (let pose = 0; pose < poses; pose++) {
            const image = await page.evaluate(async ({ round, pose, split, capture, tiled, backend, offline }) => {
              const all = split ? window.cavitas.panes.filter(Boolean) : [window.cavitas];
              for (const a of all) {
                a.setCamera({ angles: [40 + 13 * pose, 30 - 11 * pose, round * 3], zoom: 1 + .05 * round, offset: [0, 0, 0] });
                if (a.frames > 1) { const at = (pose + round) % (a.frames - 1); a.setFrame(at); await a.settled();
                  if (pose % 2 && !a.setPhase(at, at + 1, .37)) throw Error('interpolation refused'); }
                await a.settled();
              }
              const a = all[0], actual = all.map(a => a.renderedBy().backend);
              if (!offline && actual.some(b => b !== backend)) throw Error('wrong renderer: ' + actual);
              const encoded = [];
              for (const pane of all) {
                let shot;
                if (capture || pane.renderedBy().backend !== 'webgpu') {
                  const png = await pane.capture({ scale: capture ? 1.5 : 1, crop: false, margin: 0, ...(tiled ? { tileSize: 96 } : {}) });
                  const image = new Image(); image.src = png; await image.decode();
                  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
                  const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
                  shot = { width: image.width, height: image.height, pixels: context.getImageData(0, 0, image.width, image.height).data };
                } else shot = await pane.webGpuPicture(true);
                if (!shot) throw Error('no picture');
                let text = ''; for (let i = 0; i < shot.pixels.length; i += 32768) text += String.fromCharCode(...shot.pixels.subarray(i, i + 32768));
                encoded.push({ width: shot.width, height: shot.height, pixels: btoa(text) });
              }
              return { encoded, actual };
            }, { round, pose, ...item, backend });
            images.push(image);
          }
          assert.deepEqual(opened.errors, []); assert.deepEqual(opened.outside, []);
          shots.push(images);
        } finally { await opened.close(); }
      }
      const prefix = `${item.name}-${item.mode}-${backend}`;
      for (let i = 0; i < rounds * poses; i++) for (let pane = 0; pane < shots[0][i].encoded.length; pane++) {
        const a = shots[0][i].encoded[pane], b = shots[1][i].encoded[pane];
        assert.deepEqual([a.width, a.height], [b.width, b.height]);
        const before = Buffer.from(a.pixels, 'base64'), after = Buffer.from(b.pixels, 'base64');
        assert.equal(before.length, after.length);
        let different = 0, worst = 0;
        for (let p = 0; p < before.length; p += 4) {
          let max = 0; for (let c = 0; c < 4; c++) max = Math.max(max, Math.abs(before[p + c] - after[p + c]));
          if (max) different++; worst = Math.max(worst, max);
        }
        const key = `${prefix}-${i}-pane-${pane}`;
        for (const [arm, pixels] of [['A', before], ['B', after]]) writeFileSync(resolve(output, `${key}-${arm}.rgba.gz`), gzipSync(pixels));
        rows.push({ fixture: item.name, mode: item.mode, requestedBackend: backend, actualBackend: shots[1][i].actual[pane],
          round: Math.floor(i / poses), pose: i % poses, pane, width: a.width, height: a.height, different, worst });
      }
      save();
      const found = rows.filter(r => r.fixture === item.name && r.mode === item.mode && r.requestedBackend === backend);
      console.log(JSON.stringify({ key: prefix, pictures: found.length, different: found.reduce((n, r) => n + r.different, 0) }));
    }
  }
  assert.ok(rows.length);
  assert.equal(rows.reduce((n, r) => n + r.different, 0), 0, 'march pixels changed');
} finally { if (validated) save(); await h.close(); }
