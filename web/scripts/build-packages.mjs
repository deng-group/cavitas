// Bundle the existing entries, with one runtime-neutral core boundary.
import { build, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { rollup } from 'rollup';
import { dts } from 'rollup-plugin-dts';
import { libraryWorkers, plainWorkerAddresses } from './library-workers.mjs';
import { buildReader } from './build-reader.mjs';

process.chdir(resolve(import.meta.dirname, '..'));
const root = process.cwd();
const coreModules = new Map([
  ['src/core/index.ts', 'cavitas:core'],
  ['src/core/validation.ts', 'cavitas:core'],
  ['src/core/manifest.ts', 'cavitas:core'],
  ['src/library/source.ts', 'cavitas:core'],
].map(([path, name]) => [resolve(path), name]));
/** One package, a folder of `dist` for each entry; one entry finds another beside its own folder. */
const paths = { 'cavitas:core': '../core/index.js', 'cavitas:studio': '../studio/index.js' };
/**
 * A page keeps the text of its scripts for as long as it lives, at two bytes a letter where one letter is past ASCII. So
 * the packages go out without comments and spare whitespace, which vite leaves in a library, and in plain ASCII.
 */
const compact = {
  name: 'cavitas-compact', enforce: 'post',
  async generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type === 'chunk') file.code = (await transformWithEsbuild(file.code, file.fileName, { minifyWhitespace: true, charset: 'ascii', sourcemap: false })).code;
    }
  },
};
const place = (name) => `packages/cavitas/dist/${name}`;
for (const name of ['core', 'io', 'studio', 'react']) {
  const entry = { core: 'src/core/index.ts', io: 'src/io/index.ts', studio: 'src/index.ts', react: 'src/react/index.ts' }[name];
  const boundary = {
    name: 'cavitas-package-boundary', enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return;
      const path = resolve(importer.split('?')[0], '..', source + (source.endsWith('.ts') ? '' : '.ts'));
      if (name !== 'core' && coreModules.has(path)) return { id: coreModules.get(path), external: true };
      if (name === 'react' && path === resolve('src/library/element.ts')) return { id: 'cavitas:studio', external: true };
    },
  };
  await build({
    configFile: false, root, base: './', define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [boundary, react(), tailwindcss(), plainWorkerAddresses, compact],
    resolve: { alias: [libraryWorkers] },
    build: {
      outDir: place(name), sourcemap: false,
      lib: { entry, formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: { external: name === 'react' ? [/^react(?:\/|$)/, /^cavitas:/] : [/^cavitas:/], output: { paths } },
    },
    worker: { format: 'es' },
  });
}
await copyFile(buildReader(), `${place('io')}/cavitas.wasm`);
// Emit once; roll declarations down to the public types, excluding private state.
execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.lib.json'], { stdio: 'inherit' });
for (const [name, entry] of [['core','core/index'], ['io','io/index'], ['studio','index'], ['react','react/index']]) {
  const typeBoundary = {
    name: 'cavitas-type-boundary',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return;
      const path = resolve(importer, '..', source + '.d.ts');
      if ((name === 'studio' || name === 'io') && ['dist-lib/types/types.d.ts', 'dist-lib/types/state/schema.d.ts', 'dist-lib/types/core/source-types.d.ts'].some((item) => path === resolve(item)))
        return { id: 'cavitas:core', external: true };
      if (name === 'react' && ['dist-lib/types/library/types.d.ts', 'dist-lib/types/workspace/types.d.ts'].some((item) => path === resolve(item)))
        return { id: 'cavitas:studio', external: true };
    },
  };
  const bundle = await rollup({ input: `dist-lib/types/${entry}.d.ts`, // The packages install no zod: the declarations its inferred types are written with travel with them.
    plugins: [typeBoundary, dts({ includeExternal: ['zod'] })], external: name === 'react' ? ['react'] : [] });
  await bundle.write({ file: `${place(name)}/index.d.ts`, format: 'es', paths });
  await bundle.close();
}
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/build.json', JSON.stringify({ version: JSON.parse(await readFile('packages/cavitas/package.json', 'utf8')).version }) + '\n');
