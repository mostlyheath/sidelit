import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// A local web client of the same package. No Tauri bootstrap, mocks or preview bridge.
export default defineConfig({
  root: "playground",
  // Running this next to the desktop dev server must not invalidate its optimized dependencies.
  cacheDir: "../node_modules/.vite-scorro",
  publicDir: "../public/licenses",
  plugins: [react(), {
    name: "local-reading",
    apply: "build",
    transformIndexHtml() {
      return [{ tag: "meta", injectTo: "head-prepend" as const, attrs: {
        "http-equiv": "Content-Security-Policy",
        content: "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
      } }];
    },
  }],
  // The browser decoder uses document.createElement, unavailable in the Markdown worker.
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" },
  base: "./",
  server: { port: 5192, strictPort: true },
  build: { target: "safari16", outDir: "../dist-playground", emptyOutDir: true },
});
