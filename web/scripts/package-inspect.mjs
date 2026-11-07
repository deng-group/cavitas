import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export function inspectPackages() {
  const reports = [];
  for (const name of ['core', 'studio', 'viewer', 'react']) {
    const tarball = resolve(import.meta.dirname, `../artifacts/cavitas-${name}-0.2.0.tgz`);
    const contents = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).trim().split('\n');
    assert(contents.includes('package/LICENSE'));
    assert(contents.includes('package/README.md'));
    assert(contents.includes('package/THIRD-PARTY.md'));
    for (const path of contents) {
      assert(!path.startsWith('/') && !path.split('/').includes('..'), path);
      assert(!/\.map$|\.test\.|\/scripts\/|\/src\//.test(path), path);
      assert(/^package\/(dist\/|package.json$|LICENSE$|README.md$|THIRD-PARTY.md$)/.test(path), path);
    }
    const temporary = mkdtempSync(join(tmpdir(), 'cavitas-pack-'));
    try {
      execFileSync('tar', ['-xzf', tarball, '-C', temporary]);
      function scan(folder) {
        for (const item of readdirSync(folder, { withFileTypes: true })) {
          const path = join(folder, item.name);
          if (item.isDirectory()) scan(path);
          else {
            const bytes = readFileSync(path);
            for (const forbidden of ['/home/', 'codex-npm', 'file:///']) assert(!bytes.includes(forbidden), `${path}: ${forbidden}`);
          }
        }
      }
      scan(temporary);
      const manifest = JSON.parse(readFileSync(join(temporary, 'package/package.json'), 'utf8'));
      assert.equal(manifest.version, '0.2.0'); assert.equal(manifest.type, 'module'); assert.equal(manifest.license, 'MIT');
      assert.equal(manifest.sideEffects, false); assert(manifest.exports['.'].types);
      if (name === 'studio') assert(!manifest.peerDependencies);
      if (name === 'react') assert.deepEqual(manifest.peerDependencies, { react: '>=18' });
    } finally { rmSync(temporary, { recursive: true, force: true }); }
    reports.push({ name: `@cavitas/${name}`, bytes: statSync(tarball).size, contents });
  }
  return reports;
}
if (process.argv[1] === import.meta.filename) console.log(JSON.stringify(inspectPackages(), null, 2));
