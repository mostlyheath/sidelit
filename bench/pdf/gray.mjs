// Build an isolated desktop frontend with a patched worker. Neither node_modules
// nor the release configuration is changed. Run from the repository root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "vite";

const parser = "pdfjs-dist/legacy/build/pdf.worker.mjs";
const path = "node_modules/" + parser;
const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
assert.equal(hash, "8336aabf764cb08c818555a2fd2545e4fed10837146de927564875c93b3c4f83",
  "Review the worker experiment against this PDF.js release");
const experiment = process.argv.includes("--opaque") ? "opaque" : "gray";
const control = process.argv.includes("--control");
const source = control ? readFileSync(path, "utf8") :
  execFileSync("patch", ["--silent", "--output=-", path, `bench/pdf/${experiment}.patch`],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });

let used = false;
await build({
  build: { outDir: `test-results/pdf/${experiment}${control ? "-control" : ""}`, emptyOutDir: true },
  plugins: [{
    name: "bundle-pdf-parser",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/packages/pdf/src/workers.ts")) return;
      return code.replace(
        'const url = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url);\n  return new Worker(url,',
        'return new Worker(new URL("' + parser + '", import.meta.url),');
    },
  }],
  worker: {
    plugins: () => [{
      name: experiment + "-experiment",
      enforce: "pre",
      load(id) {
        if (!id.endsWith("/" + parser)) return;
        used = true;
        return source;
      },
    }],
  },
});
assert(used, "The benchmark did not bundle the expected PDF.js worker");
