/**
 * No module leaves out the `runtime` a function would otherwise guess.
 *
 * A function whose last parameter is `runtime: Runtime = onlyRuntime()` works
 * in a lone viewer and throws the moment a split page holds two panes. So an
 * imported one is never called with fewer arguments than it declares, and
 * never handed on by name (`hold: beginSeek`, `onClick={togglePlay}`), where
 * whatever the caller passes first arrives as the runtime. Both slipped past
 * the type checker and were found only by driving a split in a browser.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");
const DEFAULTED = /runtime\??\s*:\s*Runtime\s*=\s*onlyRuntime\(\)/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The arguments of the call or parameter list opening at `start`, split at its own commas. */
function argumentsAt(text: string, start: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let current = "";
  for (let at = start; at < text.length; at += 1) {
    const char = text[at];
    if (char === '"' || char === "'" || char === "`") {
      const close = text.indexOf(char, at + 1);
      current += text.slice(at, close + 1);
      at = close;
      continue;
    }
    if ("([{".includes(char)) depth += 1;
    if (")]}".includes(char)) {
      if (depth === 0) {
        if (current.trim()) args.push(current);
        return args;
      }
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      args.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  return args;
}

/** The source with every comment and string's content blanked, lines kept, so a name in prose is not a use. */
function code(text: string): string {
  const pieces = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
  const blank = (piece: string) => piece.replace(/[^\n]/g, " ");
  return text.replace(pieces, (piece, quoted) => (quoted ? piece[0] + blank(piece.slice(1, -1)) + piece.at(-1) : blank(piece)));
}

const files = sources(SRC).map((path) => ({ path: relative(SRC, path), text: code(readFileSync(path, "utf-8")) }));

/** Exported functions that guess their runtime, by name: how many parameters each declares. */
const guessing = new Map<string, number>();
for (const { text } of files) {
  for (const match of text.matchAll(/export\s+(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\(/g)) {
    const parameters = argumentsAt(text, match.index + match[0].length);
    if (parameters.length && DEFAULTED.test(parameters.at(-1)!)) guessing.set(match[1], parameters.length);
  }
}

function slips(): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    const imported = new Map<string, string>();
    for (const block of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"[^"]*"/g)) {
      for (const part of block[1].split(",")) {
        const [name, alias] = part.replace(/\btype\s+/, "").trim().split(/\s+as\s+/);
        if (name && guessing.has(name)) imported.set(alias ?? name, name);
      }
    }
    for (const [local, name] of imported) {
      const declared = guessing.get(name)!;
      for (const use of text.matchAll(new RegExp(`(?<![\\w.$])${local}\\b`, "g"))) {
        const line = text.slice(0, use.index).split("\n").length;
        const after = text.slice(use.index + local.length);
        const where = `${path}:${line}: ${local}`;
        const lineStart = /(^|\n)\s*$/.test(text.slice(0, use.index));
        if (/^\s*:/.test(after)) continue;
        if (/^\s*\(/.test(after)) {
          const close = use.index + local.length + after.indexOf("(") + 1;
          const signature = lineStart && /^\)?\s*:/.test(text.slice(close + argumentsAt(text, close).join(",").length));
          if (signature) continue;
          const given = argumentsAt(text, use.index + local.length + after.indexOf("(") + 1).length;
          if (given < declared) found.push(`${where}(${given} of ${declared} arguments)`);
        } else if (!/import\s*\{[^}]*$/.test(text.slice(0, use.index)) && !/typeof\s+$/.test(text.slice(0, use.index))) {
          found.push(`${where} handed on by name`);
        }
      }
    }
  }
  return found;
}

describe("the runtime a function would guess", () => {
  it("finds the functions that guess it", () => {
    expect(guessing.size).toBeGreaterThan(50);
  });

  it("is always passed to an imported one, and none is handed on by name", () => {
    expect(slips()).toEqual([]);
  });
});
