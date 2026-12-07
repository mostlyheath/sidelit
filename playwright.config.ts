import { defineConfig, devices } from "@playwright/test";

// The real frontend, served by Vite, against the mocked backend in browser/mock.ts. Chromium only.
// Another checkout running the suite at once would share the server; give one of them its own port.
const PORT = Number(process.env.BROWSER_PORT ?? 5187);
export default defineConfig({
  testDir: "browser",
  outputDir: "test-results/browser",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { outputFolder: "test-results/browser-report", open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 860 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // The flows, the view checks' self-tests, and the view checks in the settings every pull request runs.
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } }, grepInvert: /@full/ },
    // The rest of the view checks' matrix (SETTINGS in browser/views/views.ts): `pnpm test:views`.
    { name: "views-full", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } }, testMatch: "views.spec.ts", grep: /@full/ },
  ],
  webServer: {
    // The preview runtime is imported by the app and is built, not checked in.
    command: `pnpm preview:bundle && pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
