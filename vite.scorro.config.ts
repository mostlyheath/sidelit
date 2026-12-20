import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A local web client of the same package. No Tauri bootstrap, mocks or preview bridge.
export default defineConfig({
  root: "playground",
  // Running this next to the desktop dev server must not invalidate its optimized dependencies.
  cacheDir: "../node_modules/.vite-scorro",
  publicDir: "../public/licenses",
  plugins: [react()],
  // The browser decoder uses document.createElement, unavailable in the Markdown worker.
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" },
  base: "./",
  server: { port: 5192, strictPort: true },
  build: { target: "safari16", outDir: "../dist-playground", emptyOutDir: true },
});
