import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: [{ find: /^\.\/composer-worker-factory$/, replacement: resolve(import.meta.dirname, "src/state/composer-worker-factory.lib.ts") },
    { find: /^\.\/piece-fetch-worker-factory$/, replacement: resolve(import.meta.dirname, "src/state/piece-fetch-worker-factory.lib.ts") }] },
  build: {
    outDir: "dist-lib",
    lib: { entry: { index: "src/index.ts", react: "src/react/index.ts" }, formats: ["es"], fileName: (_format, name) => `${name}.js` },
    rollupOptions: { external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"] },
  },
  worker: { format: "es" },
});
