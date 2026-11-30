/** Validate the production region programs with naga before any browser check. */
import { build } from 'vite';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const output = resolve('artifacts/region/wgsl');
mkdirSync(output, { recursive: true });
await build({ configFile: false, logLevel: 'warn', build: { outDir: output, emptyOutDir: false,
  lib: { entry: { region: resolve('src/viewer/gpu/shader-region.ts'), edge: resolve('src/viewer/gpu/shader-region-edge.ts') }, formats: ['es'], fileName: (_format, name) => name + '.mjs' } } });
const programs = { ...await import(resolve(output, 'region.mjs')), ...await import(resolve(output, 'edge.mjs')) };
for (const name of ['REGION_PRODUCER', 'REGION_COMPUTED_COMPOSITE', 'REGION_EDGE', 'REGION_EDGE_COMPUTE']) {
  const path = resolve(output, name + '.wgsl'); writeFileSync(path, programs[name]);
  console.log(name, execFileSync('naga', [path], { encoding: 'utf8' }).trim());
}
