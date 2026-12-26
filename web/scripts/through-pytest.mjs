import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../..");

/**
 * For a suite whose page a Python test builds and serves: started with no argument it runs that test, which starts the
 * suite again with the page's address. A test skipped for want of a browser or a package is a failure here.
 *
 * Usage: `if (!process.argv[2]) throughPytest("tests/test_viewer_streams.py", "in_the_browser");`
 */
export function throughPytest(file, tests) {
  const run = spawnSync(process.env.PYTHON ?? "python", ["-m", "pytest", file, "-k", tests, "-q", "-rs", "-s", "-p", "no:cacheprovider"],
    { cwd: REPO, env: { ...process.env, PYTHONPATH: REPO }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  console.log(run.stdout + run.stderr);
  process.exit(run.status || (/\b\d+ skipped\b/.test(run.stdout) ? 1 : 0));
}
