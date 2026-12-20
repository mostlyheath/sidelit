import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  // The browser decoder uses document.createElement, unavailable in the Markdown worker.
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  server: { port: 1420, strictPort: true },
  worker: { format: "es" },
  build: { target: "safari16" },
});
