/** Validate the programs that draw a layer's pieces, and the ones that number what a pixel shows, with naga, before any browser check. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';
const output = resolve(import.meta.dirname, '../artifacts/pieces/wgsl');
mkdirSync(output, { recursive: true });
await build({ configFile: false, logLevel: 'warn', build: { outDir: output, emptyOutDir: false,
  lib: { entry: Object.fromEntries(['shader-pieces', 'number-pass', 'atom-looks-wgsl'].map((name) => [name, resolve(import.meta.dirname, `../src/viewer/gpu/${name}.ts`)])),
    formats: ['es'], fileName: (_format, name) => `${name}.mjs` } } });
const { pieceShader, numberShader, valued } = Object.assign({}, ...await Promise.all(['shader-pieces', 'number-pass', 'atom-looks-wgsl'].map((name) => import(resolve(output, `${name}.mjs`)))));
const kinds = ['sphere', 'rod', 'arrow', 'ellipsoid', 'box', 'triangle'], rows = ['atoms', 'bonds'];
const programs = Object.fromEntries([...kinds.map((kind) => [kind, pieceShader(kind)]), ...[...kinds, ...rows, 'surfaces'].map((kind) => [`${kind}-number`, numberShader(kind)]),
  ...rows.map((kind) => [`${kind}-number-valued`, valued(numberShader(kind))])]);
for (const [name, code] of Object.entries(programs)) {
  const path = resolve(output, `${name}.wgsl`);
  writeFileSync(path, code);
  console.log(name, execFileSync('naga', [path], { encoding: 'utf8' }).trim());
}
