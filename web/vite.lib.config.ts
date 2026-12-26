import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { libraryWorkers, plainWorkerAddresses } from "./scripts/library-workers.mjs";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), plainWorkerAddresses],
  resolve: { alias: [libraryWorkers] },
  build: {
    outDir: "dist-lib",
    lib: { entry: { index: "src/index.ts", react: "src/react/index.ts" }, formats: ["es"], fileName: (_format, name) => `${name}.js` },
    rollupOptions: { external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"] },
  },
  worker: { format: "es" },
});
