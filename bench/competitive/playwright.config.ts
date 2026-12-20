import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:5195";
export default defineConfig({
  testMatch: "readers.perf.ts",
  webServer: {
    command: "pnpm exec vite preview --config bench/competitive/vite.config.ts --host 127.0.0.1 --port 5195 --strictPort",
    cwd: process.cwd(), url: baseURL,
  },
  use: { baseURL, viewport: {width: 1280, height: 860} },
  outputDir: "../../test-results/reader-comparison/playwright",
  workers: 1, timeout: 600_000, reporter: "list",
});
