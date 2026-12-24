import { resolve } from "node:path";
export const config = { configFile: false, root: resolve("bench/remote"), publicDir: false, logLevel: "error",
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" }, build: { outDir: resolve("test-results/remote/site"), emptyOutDir: true, target: "esnext" } };
