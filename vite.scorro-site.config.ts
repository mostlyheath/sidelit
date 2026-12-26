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
    outDir: "../../test-results/scorro-site",
    emptyOutDir: true,
    license: { fileName: "third-party.md" },
  },
});
