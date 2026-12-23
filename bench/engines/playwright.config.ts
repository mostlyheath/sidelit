import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

const servers = Array.isArray(base.webServer) ? base.webServer : [base.webServer!];

// Run WebKit interaction checks separately from both the Chromium suite and timings.
export default defineConfig({
  ...base,
  testDir: "../../browser",
  testMatch: /scorro-(mac-probe|paragraph|wrapping)\.spec\.ts$/,
  outputDir: "../../test-results/scorro-webkit",
  webServer: servers.map(server => ({ ...server, cwd: process.cwd() })),
  timeout: 90_000,
  workers: 1,
  projects: [{ name: "webkit", use: { browserName: "webkit" } }],
});
