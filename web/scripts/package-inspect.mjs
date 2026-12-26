import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export function inspectPackages() {
  const release = readFileSync(resolve(import.meta.dirname, '../../cavitas/__init__.py'), 'utf8').match(/^__version__ = "(.+)"$/m)[1];
  const tarball = resolve(import.meta.dirname, '../artifacts/cavitas.tgz');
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
          if (path.endsWith('.js')) assert(!/""\s*\+\s*new URL\(/.test(bytes.toString()), `${path}: a worker's address nested in another, which a host's bundler inlines`);
          for (const forbidden of ['/home/', 'codex-npm', 'file:///']) assert(!bytes.includes(forbidden), `${path}: ${forbidden}`);
        }
      }
    }
    scan(temporary);
    const manifest = JSON.parse(readFileSync(join(temporary, 'package/package.json'), 'utf8'));
    assert.equal(manifest.version, release); assert.equal(manifest.type, 'module'); assert.equal(manifest.license, 'Apache-2.0');
    assert.equal(manifest.sideEffects, false); assert.equal(manifest.dependencies, undefined);
    assert.deepEqual(Object.keys(manifest.exports), ['.', './core', './io', './react']);
    for (const entry of Object.values(manifest.exports)) for (const file of [entry.types, entry.import]) assert(contents.includes(`package/${file.slice(2)}`), file);
    assert(contents.includes('package/dist/io/cavitas.wasm'));
    assert.deepEqual(manifest.peerDependencies, { react: '>=18' }); assert(manifest.peerDependenciesMeta.react.optional);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  return [{ name: 'cavitas', bytes: statSync(tarball).size, contents }];
}
if (process.argv[1] === import.meta.filename) console.log(JSON.stringify(inspectPackages(), null, 2));
