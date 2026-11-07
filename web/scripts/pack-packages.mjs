import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
process.chdir(resolve(import.meta.dirname, '..'));
for (const name of ['core', 'studio', 'viewer', 'react'])
  execFileSync('pnpm', ['pack', '--pack-destination', '../../artifacts'], { cwd: `packages/${name}`, stdio: 'inherit' });
