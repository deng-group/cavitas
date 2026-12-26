/**
 * The built packages' declarations, read as an installed copy is: complete on their own, and typing a feature.
 *   node scripts/package-types.check.mjs   (after pnpm build:packages)
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..'), example = resolve(web, '../examples/npm/element');
const work = mkdtempSync(join(tmpdir(), 'cavitas-package-types-'));
try {
  mkdirSync(join(work, 'node_modules'), { recursive: true });
  symlinkSync(join(web, 'packages/cavitas'), join(work, 'node_modules/cavitas'));
  for (const file of ['main.ts', 'feature.ts']) copyFileSync(join(example, file), join(work, file));
  copyFileSync(join(web, 'scripts/feature-types.fixture.ts'), join(work, 'main.types.ts'));
  const { compilerOptions } = JSON.parse(readFileSync(join(example, 'tsconfig.json'), 'utf8'));
  writeFileSync(join(work, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...compilerOptions, types: [], preserveSymlinks: true }, include: ['*.ts'] }));
  execFileSync(join(web, 'node_modules/.bin/tsc'), ['-p', work], { stdio: 'inherit' });
  console.log('the packages type an embedding page and a feature with nothing else installed');
} finally {
  rmSync(work, { recursive: true, force: true });
}
