// Builds the small embed's chunks into the Python package (`cavitas/studio/assets/embed/`): the core and each feature of `web/src/embed/features.json`, each bundled on its own and minified by vite's esbuild, and `manifest.json` with every chunk's characters. See `spec/library/embed.md`.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(createRequire(import.meta.url).resolve("vite"));
const esbuild = require("esbuild");
const source = resolve(root, "web/src/embed");
const out = resolve(root, "cavitas/studio/assets/embed");
const LIMIT = 16_000;
// The keys of the surface the core hands its features (`web/src/embed/api.ts`), shortened alike in every chunk through one cache. `D` and `start` stay whole: the page's own wrapper writes the one and calls the other.
const SURFACE = /^(base|copies|X0|edge|fog|bottom|cv|framed|draw|fit|look|zoomAt|rollAt|turn|lattice|before|after|press|css|icon|toggle|stepBy|playing|capsule|read|move|lift)$/;
const mangleCache = {};

const listing = JSON.parse(readFileSync(resolve(source, "features.json"), "utf8"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

function chunk(entry) {
  const result = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    write: false,
    legalComments: "none",
    mangleProps: SURFACE,
    mangleCache,
  });
  Object.assign(mangleCache, result.mangleCache);
  return result.outputFiles[0].text.trim().replace(/^"use strict";/, "");
}

const manifest = { format: "cavitas-embed/1", core: 0, order: listing.order, features: {} };
const core = chunk(resolve(source, "core.ts"));
writeFileSync(resolve(out, "core.js"), core);
manifest.core = core.length;
for (const name of listing.order) {
  const code = chunk(resolve(source, "features", `${name}.ts`));
  writeFileSync(resolve(out, `${name}.js`), code);
  manifest.features[name] = { ...listing.features[name], characters: code.length };
}
writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");

const auto = listing.order.filter((name) => ["always", "needed", "frames", "playback", "completion", "parts"].includes(listing.features[name].auto));
const most = core.length + auto.reduce((sum, name) => sum + manifest.features[name].characters, 0);
for (const name of ["core", ...listing.order]) console.log(`${name.padEnd(13)} ${name === "core" ? core.length : manifest.features[name].characters}`);
console.log(`core and every auto feature: ${most} characters`);
if (most > LIMIT) throw new Error(`the core and every auto feature come to ${most} characters, over the ${LIMIT} an embed holds`);
