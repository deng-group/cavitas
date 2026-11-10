#!/usr/bin/env node
/**
 * Enforce the engine boundary (spec/engine/README.md, "The boundary"):
 * no file under web/src/engine/ may import a cavity module.
 *
 * A cavity module is any file or directory under web/src whose name contains
 * "cavit", "region" or "channel", case-insensitively. Every import form is
 * checked: static imports, `import type`, `export ... from` and `import(...)`.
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

const offenses = [];
let count = 0;
for (const file of engineFiles(engine)) {
  count += 1;
  const stripped = stripComments(readFileSync(file, "utf8"));
  for (const pattern of SPECIFIERS) {
    for (const match of stripped.matchAll(pattern)) {
      const resolved = resolveSpecifier(file, match[1]);
      if (resolved && isCavityModule(resolved)) {
        offenses.push(`${relative(web, file)}:${lineOf(stripped, match.index)}: ${match[1]}`);
      }
    }
  }
}

if (offenses.length) {
  for (const offense of [...new Set(offenses)]) console.error(offense);
  console.error(`engine boundary: ${offenses.length} offending import(s)`);
  process.exit(1);
}
console.log(`engine boundary: ${count} files clean`);
