/** Generate (or verify) the proposed wire schemas without importing the viewer. */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";

const web = resolve(import.meta.dirname, "..");
const output = resolve(web, "../cavitas/studio/assets");
const check = process.argv.includes("--check");
const bundle = await build({
  configFile: false, logLevel: "error",
  build: { write: false, minify: false, lib: { entry: resolve(web, "src/engine/layers/json.ts"), formats: ["es"] } },
});
const result = Array.isArray(bundle) ? bundle[0] : bundle;
const module = await import(`data:text/javascript;base64,${Buffer.from(result.output[0].code).toString("base64")}`);
let stale = false;
for (const [name, content] of Object.entries(module.layerJsonSchemas())) {
  const path = resolve(output, name);
  if (!check) writeFileSync(path, content);
  else {
    let existing;
    try { existing = readFileSync(path, "utf8"); } catch { /* Missing is stale too. */ }
    if (existing !== content) { console.error(`${name}: stale; run pnpm schema:layers`); stale = true; }
  }
}
if (stale) process.exitCode = 1;
else console.log(`Layer schemas ${check ? "are current" : "generated"} (review candidate).`);
