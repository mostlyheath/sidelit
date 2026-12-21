import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

const preview = process.env.SCORRO_PREVIEW === "1";
const reading = process.env.READING_PREVIEW === "1";
const port = Number(process.env.BROWSER_PORT ?? 5193);
const baseURL = preview || reading ? `http://127.0.0.1:${port}` : base.use!.baseURL;

// `pnpm bench:browser`: the timing specs in browser/*.perf.ts, one at a time, apart from `pnpm test:browser`.
// They are slow and their numbers depend on the machine, so they record numbers and fail only on a wide miss.
export default defineConfig({
  ...base,
  testMatch: preview ? /scorro(?:-parser)?\.perf\.ts/ : /.*\.perf\.ts/,
  webServer: preview || reading ? {
    command: `pnpm exec vite preview ${preview ? "--config vite.scorro.config.ts" : ""} --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  } : base.webServer,
  fullyParallel: false,
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 120_000 },
  reporter: [["list"]],
  // Tracing snapshots the page on every action, which would be timed with it.
  use: { ...base.use, baseURL, trace: "off", screenshot: "off" },
  projects: [{ name: "performance", use: { ...base.projects![0].use, trace: "off", screenshot: "off" } }],
});
