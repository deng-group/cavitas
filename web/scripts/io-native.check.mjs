// A file opened by cavitas/io in Node against the native build's answers for it (rust/cavitas-wasm/examples/native_answers.rs):
// the scene field by field, polyhedra apart, every resource and every frame. Needs `pnpm build:packages` first.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { open } from '../packages/cavitas/dist/io/index.js';
import { resourceFor } from '../packages/cavitas/dist/core/index.js';

const root = resolve(import.meta.dirname, '../..');
const rust = join(root, 'rust');
execFileSync('cargo', ['build', '--release', '--locked', '-p', 'cavitas-wasm', '--example', 'native_answers'], { cwd: rust, stdio: 'inherit' });
const native = join(JSON.parse(execFileSync('cargo', ['metadata', '--format-version=1', '--no-deps', '--locked'], { cwd: rust })).target_directory, 'release/examples/native_answers');

/** Two machines' sines and cosines differ in the last bit, and what is computed from them with them. */
const CLOSE = 1e-12;
let furthest = 0;
function same(found, expected, path) {
  if (typeof expected === 'number' && typeof found === 'number') {
    const apart = Math.abs(found - expected) / Math.max(1, Math.abs(expected));
    furthest = Math.max(furthest, apart);
    assert(apart <= CLOSE, `${path}: ${found}, natively ${expected}`);
  } else if (expected && typeof expected === 'object') {
    assert.deepEqual(Object.keys(found ?? {}), Object.keys(expected), path);
    for (const key of Object.keys(expected)) same(found[key], expected[key], `${path}.${key}`);
  } else assert.equal(found, expected, path);
}
function sameScene(found, expected, path) {
  assert.equal(found.polyhedraBuilt, false, `${path} does not say its polyhedra are not built`);
  assert.deepEqual(found.polyhedra, []);
  for (const scene of [found, expected]) { delete scene.polyhedra; delete scene.polyhedraBuilt; }
  same(found, expected, path);
}
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const inflated = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
const signal = new AbortController().signal;

const folder = (path) => readdirSync(join(root, path), { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.endsWith('.json')).map((entry) => join(root, path, entry.name));
const given = process.argv.slice(2).map((path) => resolve(path));
const files = given.length ? given : [...folder('sample_data'), ...folder('desktop/fixtures'), ...folder('tests/data').filter((path) => path.endsWith('.cif')), ...folder('tests/data/bio').filter((path) => /\.(cif|pdb)$/.test(path))];
for (const path of files) {
  const topology = path.endsWith('.xtc') ? path.replace(/xtc$/, 'pdb') : undefined;
  const named = (file) => ({ bytes: readFileSync(file), name: file });
  const work = mkdtempSync(join(tmpdir(), 'cavitas-io-'));
  try {
    const written = spawnSync(native, [work, path, ...(topology ? [topology] : [])], { encoding: 'utf8' });
    const reading = open(readFileSync(path), path, topology ? { topology: named(topology) } : {});
    if (written.status) {
      await assert.rejects(reading, (error) => error.message === written.stderr, `${path} is refused natively: ${written.stderr}`);
      console.log(`${basename(path)}: refused in the same words`);
      continue;
    }
    const file = await reading;
    const expected = json(join(work, 'summary.json'));
    assert.equal(file.frames, expected.frames);
    assert.equal(Boolean(file.run), expected.changing);
    sameScene(file.scene, expected.scene, 'scene');
    const stored = readdirSync(work, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(work, join(entry.parentPath ?? entry.path, entry.name)).replaceAll('\\', '/'));
    let resources = 0;
    for (const name of stored.filter((name) => name.startsWith('resources/'))) {
      const key = name.slice('resources/'.length);
      const found = Buffer.from(await file.source.read(resourceFor(key), signal));
      assert(found.equals(inflated(readFileSync(join(work, name)))), `${path}: ${key} differs`);
      resources += 1;
    }
    let frames = 0;
    for (const name of stored.filter((name) => name.startsWith('frames/'))) {
      const [, frame, damping] = name.match(/^frames\/(\d+)\/(\d+)\.json$/).map(Number);
      sameScene(await file.run.scene(frame, { cellDamping: damping }), json(join(work, name)), `frame ${frame} damped ${damping}`);
      frames += 1;
    }
    file.close();
    console.log(`${basename(path)}: ${file.frames} frames, the same scene, ${resources} resources, ${frames} frame scenes`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
const words = [['notes.txt', 'nothing here is a structure'], ['run.xtc', ''], ['broken.xyz', '3\nshort\nO 0 0 0\n'], ['empty.cif', '']];
for (const [name, text] of words) {
  const work = mkdtempSync(join(tmpdir(), 'cavitas-io-'));
  try {
    writeFileSync(join(work, name), text);
    const { stderr, status } = spawnSync(native, [work, join(work, name)], { encoding: 'utf8' });
    assert.equal(status, 1, `${name} is refused natively`);
    await assert.rejects(open(new TextEncoder().encode(text), join(work, name)), (error) => error.message === stderr);
    console.log(`${name}: ${stderr}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
console.log(`io equals native; furthest apart ${furthest}`);
