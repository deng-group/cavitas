#!/usr/bin/env node
/**
 * Enforce the boundary between the viewer and its features (spec/engine/README.md, "The boundary"):
 *
 * 1. No file under web/src/engine/ imports a cavity module: any file or directory under web/src whose name contains
 *    "cavit", "region" or "channel", case-insensitively.
 * 2. No file outside web/src/features/ imports a feature cavitas comes with; web/src/features/index.ts alone names them.
 * 3. A feature cavitas comes with imports its own files, packages, web/src/feature/public.ts, which `cavitas`
 *    exports whole, and web/src/feature/ui.ts, which is `api.ui`: what an outside feature gets.
 * 4. No code outside web/src/features/ names cavities, but where it reads or writes the names a saved scene, Python and an
 *    agent use. Those files are listed below with how many of their lines do: a number may fall and never rise.
 *
 * Every import form is checked: static imports, `import type`, `export ... from` and `import(...)`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(web, "src");
const engine = join(src, "engine");

const MARKERS = ["cavit", "region", "channel"];
const isCavityName = (name) => MARKERS.some((m) => name.toLowerCase().includes(m));

// Each pattern captures the module specifier in group 1.
const SPECIFIERS = [
  /import\s*\(\s*['"]([^'"]+)['"]/g, // import("./x")
  /\bimport\b[^'"()]*?from\s*['"]([^'"]+)['"]/g, // import ... from "./x" (incl. import type)
  /\bimport\s+['"]([^'"]+)['"]/g, // import "./x"
  /\bexport\b[^'"()]*?from\s*['"]([^'"]+)['"]/g, // export ... from "./x"
];

/** Blank out comments, keeping every newline, so match indexes stay on the same lines. */
function stripComments(source) {
  const out = source.split("");
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i += 1;
      while (i < n) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === ch) { i += 1; break; }
        i += 1;
      }
    } else if (ch === "/" && source[i + 1] === "/") {
      out[i] = " "; out[i + 1] = " ";
      i += 2;
      while (i < n && source[i] !== "\n") { out[i] = " "; i += 1; }
    } else if (ch === "/" && source[i + 1] === "*") {
      out[i] = " "; out[i + 1] = " ";
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] !== "\n" && source[i] !== "\r") out[i] = " ";
        i += 1;
      }
      if (i < n) { out[i] = " "; out[i + 1] = " "; }
      i += 2;
    } else {
      i += 1;
    }
  }
  return out.join("");
}

const lineOf = (source, index) => {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source[i] === "\n") line += 1;
  return line;
};

function* engineFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* engineFiles(path);
    else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) yield path;
  }
}

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

function resolveSpecifier(fromFile, specifier) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const candidate = resolve(dirname(fromFile), specifier);
  for (const attempt of [candidate, `${candidate}.ts`, `${candidate}.tsx`, join(candidate, "index.ts"), join(candidate, "index.tsx")]) {
    if (isFile(attempt)) return attempt;
  }
  return null;
}

function isCavityModule(file) {
  const rel = relative(src, file);
  if (rel.startsWith("..") || isAbsolute(rel)) return false; // outside web/src
  return rel.split(/[\\/]/).some(isCavityName);
}

/** Lines of code outside the features that name cavities, by file under src/, and the format each belongs to. */
const SCENE_NAMES = {
  // The scene's own fields and the types of what they hold.
  "document/": 18, "core/index.ts": 1,
  // What a view remembers and sends of them: colours set by hand, the tolerance's grouping, the molecules named for them.
  "state/": 74, "link/": 3, "lib/": 26,
  // The settings a scene holds, by their own names.
  "settings/": 89,
  // Python's names for a label's target and for what a coverer is.
  "viewer/covering.ts": 9, "viewer/labels.ts": 2, "viewer/mark-text.ts": 1, "viewer/mark-scene.ts": 1, "viewer/live-text.ts": 1,
  "viewer/geometry-key.ts": 1, "viewer/viewport-dispose.ts": 1, "viewer/points/device-test.ts": 1, "viewer/viewport-state.ts": 1,
  "feature/scene.ts": 2, "feature/tile-names.ts": 1,
  // Words a built-in row, a molecule's pose or a job says to a reader.
  "panels/": 10, "cloud/": 13,
};
const features = join(src, "features"), entry = join(features, "index.ts"), given = [join(src, "feature", "public.ts"), join(src, "feature", "ui.ts")];
const within = (file, folder) => { const rel = relative(folder, file); return !rel.startsWith("..") && !isAbsolute(rel); };

function* importsOf(file, stripped) {
  for (const pattern of SPECIFIERS) for (const match of stripped.matchAll(pattern)) {
    const resolved = resolveSpecifier(file, match[1]);
    if (resolved) yield { resolved, specifier: match[1], line: lineOf(stripped, match.index) };
  }
}

const offenses = [];
const named = new Map();
let count = 0, engineCount = 0;
for (const file of engineFiles(src)) {
  count += 1;
  const own = relative(src, file), stripped = stripComments(readFileSync(file, "utf8"));
  const feature = within(file, features) && file !== entry ? own.split(/[\\/]/)[1] : null;
  if (within(file, engine)) engineCount += 1;
  for (const { resolved, specifier, line } of importsOf(file, stripped)) {
    const at = `${relative(web, file)}:${line}: ${specifier}`;
    if (within(file, engine) && isCavityModule(resolved)) offenses.push(at);
    if (feature && !within(resolved, join(features, feature)) && !given.includes(resolved)) offenses.push(`${at} is private: a feature imports feature/public.ts and feature/ui.ts`);
    if (!within(file, features) && within(resolved, features) && resolved !== entry) offenses.push(`${at} names a feature: features/index.ts alone does`);
  }
  if (within(file, features)) continue;
  const lines = stripped.split("\n").filter((text) => /cavit(?!as)/i.test(text)).length;
  if (!lines) continue;
  const listed = Object.keys(SCENE_NAMES).find((place) => own === place || (place.endsWith("/") && own.startsWith(place)));
  if (listed) named.set(listed, (named.get(listed) ?? 0) + lines);
  else offenses.push(`${relative(web, file)}: ${lines} line(s) name cavities`);
}
for (const [place, lines] of named) if (lines > SCENE_NAMES[place]) offenses.push(`src/${place}: ${lines} lines name cavities, and ${SCENE_NAMES[place]} may`);
if (!/export \* from "\.\/feature\/public"/.test(readFileSync(join(src, "index.ts"), "utf8"))) offenses.push("src/index.ts: cavitas does not export feature/public.ts");
if (process.env.COUNTS) for (const [place, lines] of named) console.log(`${lines}  ${place}`);

if (offenses.length) {
  for (const offense of [...new Set(offenses)]) console.error(offense);
  console.error(`engine boundary: ${offenses.length} offence(s)`);
  process.exit(1);
}
console.log(`engine boundary: ${engineCount} files clean; ${count} files keep the features apart, and a feature's private imports are 0`);
