import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5199";
export default defineConfig({
  testMatch: "reader.perf.ts",
  webServer: {
    command: "pnpm exec vite preview --config vite.scorro.config.ts --outDir ../test-results/scorro-corpus/site --host 127.0.0.1 --port 5199 --strictPort",
    cwd: process.cwd(), url: baseURL,
  },
  use: { baseURL, viewport: { width: 1280, height: 860 } },
  outputDir: "../../test-results/scorro-corpus/playwright",
  workers: 1, timeout: 600_000, reporter: "list",
});
