/** Validate the production density programs with naga before any browser check. */
import { build } from 'vite';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const output = resolve('artifacts/density/wgsl');
mkdirSync(output, { recursive: true });
await build({ configFile: false, logLevel: 'warn', build: { outDir: output, emptyOutDir: false,
  lib: { entry: {shaders:resolve('src/viewer/gpu/shader-density.ts'),depth:resolve('src/viewer/gpu/shader-density-depth.ts')}, formats: ['es'], fileName: (_format,name) => name+'.mjs' } } });
const shaders = await import(resolve(output, 'shaders.mjs'));
for (const name of ['DENSITY_PRODUCER', 'DENSITY_COMPOSITE']) {
  const path = resolve(output, name + '.wgsl'); writeFileSync(path, shaders[name]);
  console.log(execFileSync('naga', [path], { encoding: 'utf8' }));
}

const {densityDepth} = await import(resolve(output,'depth.mjs'));
for(const samples of [1,4]){
 const path=resolve(output,`depth-${samples}.wgsl`);writeFileSync(path,densityDepth(samples));
 console.log(execFileSync('naga',[path],{encoding:'utf8'}));
}
