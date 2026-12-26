/** The compiled readers of `cavitas/io` (`rust/cavitas-wasm`), built for the browser; the path of the module. */
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const rust = resolve(import.meta.dirname, '../../rust');
const target = 'wasm32-unknown-unknown';

export function buildReader() {
  // A refusal inside the readers names its source file: cargo's own folder is left out of that name.
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: [`--remap-path-prefix=${cargoHome}=cargo`, `--remap-path-prefix=${rust}=rust`].join('\x1f') };
  const cargo = (...args) => execFileSync('cargo', args, { cwd: rust, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    cargo('build', '--release', '--locked', '--target', target, '-p', 'cavitas-wasm');
  } catch (error) {
    throw new Error(`the readers were not built for the browser; they need Rust with its browser target: rustup target add ${target}`, { cause: error });
  }
  return join(JSON.parse(cargo('metadata', '--format-version=1', '--no-deps', '--locked')).target_directory, target, 'release/cavitas_wasm.wasm');
}
