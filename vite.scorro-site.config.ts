import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: "site/scorro",
  publicDir: false,
  base: "/",
  appType: "mpa",
  cacheDir: "../../node_modules/.vite-scorro-site",
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" },
  build: {
    target: "es2022",
    manifest: "widgets.json",
    rollupOptions: {
      input: [resolve("site/scorro/main.ts"), resolve("site/scorro/benchmarks.ts")],
    },
    outDir: "../../test-results/scorro-site",
    emptyOutDir: true,
    license: { fileName: "third-party.md" },
  },
});
