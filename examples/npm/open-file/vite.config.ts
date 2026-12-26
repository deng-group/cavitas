import { defineConfig } from "vite";
// The development server would bundle these two away from the worker and WebAssembly files they load.
export default defineConfig({ base: "./", build: { target: "esnext" }, optimizeDeps: { exclude: ["cavitas/io", "cavitas"] } });
