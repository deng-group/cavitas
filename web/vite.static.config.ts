import { renameSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  base: "./",
  // Written in ASCII, a page's script is kept by the browser at one byte a letter; a single other letter makes it two.
  esbuild: { charset: "ascii" },
  plugins: [react(), tailwindcss(), viteSingleFile(), {
    name: "cavitas:static-player",
    closeBundle() {
      const assets = resolve(import.meta.dirname, "../cavitas/studio/assets");
      renameSync(resolve(assets, "static.html"), resolve(assets, "cavitas-static.html"));
    },
  }],
  build: {
    outDir: "../cavitas/studio/assets", emptyOutDir: false,
    assetsInlineLimit: 100_000_000, cssCodeSplit: false,
    rollupOptions: { input: "static.html", output: { inlineDynamicImports: true } },
  },
});
