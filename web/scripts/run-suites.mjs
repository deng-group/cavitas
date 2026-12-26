/**
 * Runs every browser suite (`scripts/*.test.mjs`), a few at a time, and prints one line each as it ends: PASS, FAIL with
 * the first thing that failed, or NOT RUN with what it lacks. Each suite's whole output is kept in a folder, named at the
 * end. Ends with 1 where a suite failed, and with 2 where none did and one could not run.
 *
 * Usage: node scripts/run-suites.mjs [--jobs 4] [--minutes 20] [--logs folder] [suite ...]
 *
 * Run `pnpm build`, `pnpm build:lib` and `pnpm build:packages` first: the suites open what those built. `PYTHON` names the
 * Python that has the package's requirements (`python` where it is not set).
 */
import { spawn, execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { jobs: { type: "string", default: "4" }, minutes: { type: "string", default: "20" }, logs: { type: "string" } } });
const scripts = import.meta.dirname, web = resolve(scripts, ".."), repo = resolve(web, "..");
const logs = resolve(values.logs ?? mkdtempSync(join(tmpdir(), "cavitas-suites-")));
mkdirSync(logs, { recursive: true });

/** What a suite opens beside the page's bundle, and what makes it. */
const desktop = [process.env.CAVITAS_DESKTOP || "rust/target/debug/cavitas-desktop", "the headless app: cargo build -p cavitas-desktop"];
const packages = ["web/packages/cavitas/dist/studio/index.js", "the packages: pnpm build:packages"];
const NEEDS = {
  "desktop-protocol": [desktop, packages, ["desktop/dist/index.html", "the app's page: pnpm build:desktop"]],
  flicker: [desktop],
  packages: [["web/artifacts/cavitas.tgz", "the packed packages: pnpm pack:packages"]],
  "lib-mount": [["web/dist-lib/index.js", "the library: pnpm build:lib"]],
};
/** Suites run in parts, each a line of its own. */
const PARTS = { workspace: ["light", "dark"], "points-kernel": ["static-dense", "static-disordered", "packed-dense", "packed-disordered"] };
/** The longest first, so the last to start is a short one. */
const LONG = ["points-kernel", "packed-fallback", "points-md", "position-memory", "workspace", "rotate-playback", "frame-cache", "panel-fit", "link-cost", "static-export", "frames"];

const every = readdirSync(scripts).filter((file) => file.endsWith(".test.mjs")).map((file) => basename(file, ".test.mjs"));
const unknown = positionals.filter((name) => !every.includes(name));
if (unknown.length) throw new Error(`no suite named ${unknown.join(", ")} in ${scripts}`);
const place = (name) => (LONG.includes(name) ? LONG.indexOf(name) : LONG.length);
const queue = (positionals.length ? positionals : every).sort((a, b) => place(a) - place(b))
  .flatMap((name) => (PARTS[name] ?? [""]).map((part) => ({ name, part, title: part ? `${name} ${part}` : name })));

const counts = { PASS: 0, FAIL: 0, "NOT RUN": 0 };
const say = (verdict, title, detail) => {
  counts[verdict] += 1;
  console.log(`${verdict.padEnd(7)}  ${title.padEnd(26)} ${detail}`);
};

/** The first thing a failed suite said was wrong. */
function reason(log) {
  const lines = readFileSync(log, "utf8").split("\n");
  const line = lines.find((one) => /^(E\s+)?(AssertionError: )?FAIL\b/.test(one)) ?? lines.find((one) => /Error\b/.test(one)) ?? lines.filter(Boolean).at(-1) ?? "";
  return line.trim().slice(0, 160);
}

function run({ name, part, title }) {
  const lacks = (NEEDS[name] ?? []).filter(([file]) => !existsSync(resolve(repo, file)));
  if (lacks.length) {
    say("NOT RUN", title, `needs ${lacks.map(([, what]) => what).join("; ")}`);
    return Promise.resolve();
  }
  const log = join(logs, `${title.replace(" ", "-")}.txt`), began = Date.now();
  return new Promise((done) => {
    const suite = spawn(process.execPath, [join(scripts, `${name}.test.mjs`), ...(part ? [part] : [])], { cwd: web, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const out = createWriteStream(log);
    suite.stdout.pipe(out, { end: false });
    suite.stderr.pipe(out, { end: false });
    let late = false;
    // The suite's whole group: its browser and its Python go with it.
    const timer = setTimeout(() => { late = true; process.kill(-suite.pid, "SIGKILL"); }, Number(values.minutes) * 60_000);
    suite.on("close", (code) => {
      clearTimeout(timer);
      out.end(() => {
        const took = `${Math.round((Date.now() - began) / 1000)}s`;
        if (code === 0) say("PASS", title, took);
        else say("FAIL", title, `${took}  ${late ? `stopped after ${values.minutes} minutes` : reason(log)}`);
        done();
      });
    });
  });
}

execFileSync(process.execPath, [join(scripts, "prepare-scene.mjs")], { cwd: web, stdio: "ignore" });
await Promise.all(Array.from({ length: Math.max(1, Number(values.jobs)) }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await run(next);
}));
console.log(`${counts.PASS} passed, ${counts.FAIL} failed, ${counts["NOT RUN"]} not run; logs in ${logs}`);
process.exit(counts.FAIL ? 1 : counts["NOT RUN"] ? 2 : 0);
