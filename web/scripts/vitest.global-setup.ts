import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Rebuild the library that `library.test.ts` imports, when `dist-lib` is
 * missing or older than the sources it is built from.
 *
 * `dist-lib` is the output of `pnpm build:lib` and is not in git, so a fresh
 * checkout has no `dist-lib/index.js` or `dist-lib/react.js` until that build
 * has run. `library.test.ts` imports both, so this setup runs before the
 * tests and builds them when they are absent or stale, keeping the test
 * self-contained on any checkout.
 */
export function setup(): void {
  const web = resolve(import.meta.dirname, "..");
  const outputs = [join(web, "dist-lib", "index.js"), join(web, "dist-lib", "react.js")];
  const missing = outputs.some((path) => !existsSync(path));
  const sources = [...walk(join(web, "src")), join(web, "vite.lib.config.ts"), join(web, "tsconfig.lib.json")];
  if (missing || newest(outputs) < newest(sources)) {
    console.log("vitest: building dist-lib (missing or older than its sources)");
    execFileSync("pnpm", ["build:lib"], { cwd: web, stdio: "inherit" });
  }
}

function walk(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function newest(paths: string[]): number {
  return Math.max(0, ...paths.map((path) => statSync(path).mtimeMs));
}
