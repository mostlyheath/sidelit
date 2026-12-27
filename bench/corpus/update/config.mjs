import { resolve } from "node:path";

export const config = {
  configFile: false, root: "bench/corpus/update", publicDir: false, logLevel: "error",
  resolve: { conditions: ["worker", "module", "browser", "production"] },
  worker: { format: "es" }, preview: { host: "127.0.0.1", port: 0 },
  build: { target: "safari16", outDir: resolve("test-results/scorro-update/site"), emptyOutDir: true },
};
