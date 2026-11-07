// Bundle the existing entries, with one runtime-neutral core boundary.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { rollup } from 'rollup';
import { dts } from 'rollup-plugin-dts';

process.chdir(resolve(import.meta.dirname, '..'));
const root = process.cwd();
const coreModules = new Map([
  ['src/core/index.ts', '@cavitas/core'],
  ['src/core/validation.ts', '@cavitas/core'],
  ['src/core/manifest.ts', '@cavitas/core'],
  ['src/library/source.ts', '@cavitas/core'],
].map(([path, name]) => [resolve(path), name]));
for (const name of ['core', 'studio', 'react']) {
  const entry = { core: 'src/core/index.ts', studio: 'src/index.ts', react: 'src/react/index.ts' }[name];
  const boundary = {
    name: 'cavitas-package-boundary', enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return;
      const path = resolve(importer.split('?')[0], '..', source + (source.endsWith('.ts') ? '' : '.ts'));
      if (name !== 'core' && coreModules.has(path)) return { id: coreModules.get(path), external: true };
      if (name === 'react' && path === resolve('src/library/element.ts')) return { id: '@cavitas/studio', external: true };
    },
  };
  await build({
    configFile: false, root, base: './', define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [boundary, react(), tailwindcss()],
    resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: resolve('src/state/composer-worker-factory.lib.ts') }] },
    build: {
      outDir: `packages/${name}/dist`, sourcemap: false,
      lib: { entry, formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: { external: name === 'react' ? [/^react(?:\/|$)/, /^@cavitas\//] : [/^@cavitas\//] },
    },
    worker: { format: 'es' },
  });
}
// Emit once; roll declarations down to the public types, excluding private state.
execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.lib.json'], { stdio: 'inherit' });
for (const [name, entry] of [['core','core/index'], ['studio','index'], ['react','react/index']]) {
  const typeBoundary = {
    name: 'cavitas-type-boundary',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return;
      const path = resolve(importer, '..', source + '.d.ts');
      if (name === 'studio' && ['dist-lib/types/types.d.ts', 'dist-lib/types/state/schema.d.ts', 'dist-lib/types/core/source-types.d.ts'].some((item) => path === resolve(item)))
        return { id: '@cavitas/core', external: true };
      if (name === 'react' && ['dist-lib/types/library/types.d.ts', 'dist-lib/types/workspace/types.d.ts'].some((item) => path === resolve(item)))
        return { id: '@cavitas/studio', external: true };
    },
  };
  const bundle = await rollup({ input: `dist-lib/types/${entry}.d.ts`, plugins: [typeBoundary, dts()], external: name === 'react' ? ['react'] : [] });
  await bundle.write({ file: `packages/${name}/dist/index.d.ts`, format: 'es' });
  await bundle.close();
}
// @cavitas/viewer is the studio component's retired name: a package of one line that re-exports it.
await mkdir('packages/viewer/dist', { recursive: true });
await writeFile('packages/viewer/dist/index.js', "export * from '@cavitas/studio';\n");
await writeFile('packages/viewer/dist/index.d.ts', "export * from '@cavitas/studio';\n");
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/build.json', JSON.stringify({ version: '0.2.0' }) + '\n');
