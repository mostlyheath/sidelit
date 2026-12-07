import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// `pnpm bench:browser`: the timing specs in browser/*.perf.ts, one at a time, apart from `pnpm test:browser`.
// They are slow and their numbers depend on the machine, so they record numbers and fail only on a wide miss.
export default defineConfig({
  ...base,
  testMatch: /.*\.perf\.ts/,
  fullyParallel: false,
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 120_000 },
  reporter: [["list"]],
  // Tracing snapshots the page on every action, which would be timed with it.
  use: { ...base.use, trace: "off", screenshot: "off" },
  projects: [{ name: "performance", use: { ...base.projects![0].use, trace: "off", screenshot: "off" } }],
});
