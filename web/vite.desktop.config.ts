import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  root: resolve(import.meta.dirname, "../desktop"), base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: [{ find: "@cavitas/studio/viewer.css", replacement: resolve(import.meta.dirname, "src/library/viewer.css") }, { find: /^@cavitas\/studio$/, replacement: resolve(import.meta.dirname, "src/index.ts") }, { find: /^@cavitas\/core$/, replacement: resolve(import.meta.dirname, "src/core/index.ts") }, { find: /^react(?=\/|$)/, replacement: resolve(import.meta.dirname,"node_modules/react") }, {find:/^react-dom(?=\/|$)/,replacement:resolve(import.meta.dirname,"node_modules/react-dom")},{ find: /^\.\/composer-worker-factory$/, replacement: resolve(import.meta.dirname, "src/state/composer-worker-factory.lib.ts") }] },
  build: { outDir: "dist", emptyOutDir: true }, worker: { format: "es" },
});
