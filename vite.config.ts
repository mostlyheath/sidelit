import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  // Tauri supplies the build target, which may differ from the build machine.
  // Ordinary browser tests simulate the shipping Mac desktop.
  define: { "import.meta.env.SIDELIT_PLATFORM": JSON.stringify(process.env.TAURI_ENV_PLATFORM ?? "darwin") },
  // The browser decoder uses document.createElement, unavailable in the Markdown worker.
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  // Neither Rust artifacts nor saved Playwright reports are app entry points.
  cacheDir: process.env.BROWSER_PORT ? "node_modules/.vite-" + Number(process.env.BROWSER_PORT) : undefined,
  optimizeDeps: { entries: ["index.html", "playground/index.html"] },
  server: {
    port: 1420, strictPort: true,
    watch: { ignored: ["**/target/**", "**/test-results/**"] },
  },
  worker: { format: "es" },
  build: { target: "safari16" },
});
