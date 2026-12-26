import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
process.chdir(resolve(import.meta.dirname, '..'));
execFileSync('pnpm', ['pack', '--out', '../../artifacts/cavitas.tgz'], { cwd: 'packages/cavitas', stdio: 'inherit' });
