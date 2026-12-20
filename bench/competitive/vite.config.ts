import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "bench/competitive",
  publicDir: false,
  plugins: [react()],
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" },
  build: { target: "safari16", outDir: "../../test-results/reader-comparison/site", emptyOutDir: true },
});
