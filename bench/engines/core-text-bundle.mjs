// Only the generated report and the trusted engine bundle enter the isolated harness.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "vite";
import { scorroReport } from "../scorro-report.ts";

const directory = process.argv[2];
await build({
  configFile: false, publicDir: false,
  resolve: { conditions: ["worker", "module", "production"] },
  build: {
    outDir: directory, emptyOutDir: false, target: "safari16", modulePreload: false,
    lib: { entry: "bench/engines/core-text-reader.mjs", name: "Scorro", formats: ["iife"], fileName: () => "reader.js" },
  },
});
await writeFile(join(directory, "report.md"), scorroReport(1280), { flag: "wx" });
