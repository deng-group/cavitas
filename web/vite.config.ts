import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const OUT_DIR = "../cavitas/studio/assets";
const SCHEMA_PATH = resolve(import.meta.dirname, OUT_DIR, "settings.schema.json");
const THEMES_PATH = resolve(import.meta.dirname, OUT_DIR, "themes.json");
const PARAMETERS_PATH = resolve(import.meta.dirname, OUT_DIR, "python-parameters.json");
const VIEW_OPTIONS_PATH = resolve(import.meta.dirname, "../cavitas/studio/view_options.py");
const KEYWORDS_GUIDE_PATH = resolve(import.meta.dirname, "../docs/python-keywords.md");
const SCENE_PATH = resolve(import.meta.dirname, "../scene.html");
const SCENE_SCRIPT = /<script>window\.__CAVITAS_SCENE__=.*?;<\/script>/s;

/**
 * Write the settings schema out where Python can read it.
 *
 * `src/settings/schema.ts` is the registry, and it is TypeScript. Python needs the
 * same list -- `STYLE_ARGUMENTS` is one keyword per setting, and the panel
 * export needs each default as the reading for a request that names no value --
 * and it used to hold its own copy of both, which went out of step exactly as
 * often as you would expect. This is committed beside the bundle for the same
 * reason the bundle is: the wheel cannot run vite at import time.
 */
function packageSchema(): Plugin {
  return {
    name: "cavitas:package-schema",
    async closeBundle() {
      const { settingsJsonSchema } = await import("./src/settings/json");
      const schema = settingsJsonSchema();
      writeFileSync(SCHEMA_PATH, `${JSON.stringify(schema, null, 2)}\n`, "utf8");
      // The themes travel the same way, so Python's `theme=` writes the colours
      // the panel's buttons write.
      const { pythonThemes } = await import("./src/state/themes");
      writeFileSync(THEMES_PATH, `${JSON.stringify(pythonThemes(), null, 2)}\n`, "utf8");
      // Every panel control's Python keyword, typed and documented, from the same registry (`spec/panel/python-parameters.md`).
      const { pythonParametersJson, viewOptionsModule, keywordsGuide } = await import("./src/state/python-surface");
      writeFileSync(PARAMETERS_PATH, pythonParametersJson(), "utf8");
      writeFileSync(VIEW_OPTIONS_PATH, viewOptionsModule(), "utf8");
      writeFileSync(KEYWORDS_GUIDE_PATH, keywordsGuide(), "utf8");
    },
  };
}

/** Package the UI and keep the repository's generated example from going stale. */
function packageBundle(): Plugin {
  let sceneScript: string | undefined;

  return {
    name: "cavitas:package-bundle",
    buildStart() {
      if (!existsSync(SCENE_PATH)) return;

      sceneScript = readFileSync(SCENE_PATH, "utf8").match(SCENE_SCRIPT)?.[0];
      rmSync(SCENE_PATH, { force: true });
    },
    closeBundle() {
      const directory = resolve(import.meta.dirname, OUT_DIR);
      const bundlePath = resolve(directory, "cavitas-ui.html");

      rmSync(bundlePath, { force: true });
      renameSync(resolve(directory, "index.html"), bundlePath);

      if (!sceneScript) return;

      const bundle = readFileSync(bundlePath, "utf8");
      writeFileSync(SCENE_PATH, bundle.replace("<head>", `<head>${sceneScript}`), "utf8");
    },
  };
}

// The build target is one self-contained HTML file. A notebook cell has no
// server to fetch chunks from, so every stylesheet and script is inlined and
// the Python package ships the single artefact this produces.
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile(), packageBundle(), packageSchema()],
  // Written in ASCII, a page's script is kept by the browser at one byte a letter; a single other letter makes it two.
  esbuild: { charset: "ascii" },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: false,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      output: { entryFileNames: "cavitas-ui.js", inlineDynamicImports: true },
    },
  },
});
