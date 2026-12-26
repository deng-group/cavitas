import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { libraryWorkers } from "./scripts/library-workers.mjs";
export default defineConfig({
  root: resolve(import.meta.dirname, "../desktop"), base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: [{ find: "cavitas/viewer.css", replacement: resolve(import.meta.dirname, "src/library/viewer.css") }, { find: /^cavitas$/, replacement: resolve(import.meta.dirname, "src/index.ts") }, { find: /^cavitas\/core$/, replacement: resolve(import.meta.dirname, "src/core/index.ts") }, { find: /^react(?=\/|$)/, replacement: resolve(import.meta.dirname,"node_modules/react") }, {find:/^react-dom(?=\/|$)/,replacement:resolve(import.meta.dirname,"node_modules/react-dom")},libraryWorkers] },
  build: { outDir: "dist", emptyOutDir: true }, worker: { format: "es" },
});
