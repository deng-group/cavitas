import { defineConfig } from "vite";

/** Cloud cavitas, built as one Node program for the login node: `node dist-cloud/cavitas-cloud.mjs`. */
export default defineConfig({
  build: {
    ssr: "src/cloud/main.ts",
    outDir: "dist-cloud",
    target: "node20",
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "cavitas-cloud.mjs", format: "es" } },
  },
  ssr: { noExternal: true },
});
