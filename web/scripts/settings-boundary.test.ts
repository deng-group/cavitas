/**
 * The settings component imports nothing from studio, cavity or agent
 * (`spec/settings/component.md`, "Boundaries"). They import it.
 *
 * Read off the source rather than the bundle: every import specifier in
 * `src/settings/` must stay inside that folder or name a package.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";

const HOME = resolve(import.meta.dirname, "../src/settings");
const PACKAGES_ALLOWED = new Set(["zod"]);

function specifiers(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']/g)) found.push(match[1]);
  for (const match of source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push(match[1]);
  for (const match of source.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g)) found.push(match[1]);
  return found;
}

test("the settings component imports only itself and zod", () => {
  const files = readdirSync(HOME).filter((name) => /\.tsx?$/.test(name));
  expect(files.length).toBeGreaterThan(5);
  const crossing: string[] = [];
  for (const name of files) {
    for (const specifier of specifiers(readFileSync(resolve(HOME, name), "utf8"))) {
      const local = specifier.startsWith("./") && !specifier.slice(2).includes("/");
      if (!local && !PACKAGES_ALLOWED.has(specifier)) crossing.push(`${name} -> ${specifier}`);
    }
  }
  expect(crossing, "the settings component reaches out of its folder").toEqual([]);
});

test("the check itself finds imports, so an empty answer means something", () => {
  expect(specifiers('import { a } from "../viewer/x";\nexport * from "./y";\nconst m = import("../agent/z");'))
    .toEqual(["../viewer/x", "./y", "../agent/z"]);
});
