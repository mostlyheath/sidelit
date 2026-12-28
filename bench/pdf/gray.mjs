// Build an isolated desktop frontend with a patched worker. Neither node_modules
// nor the release configuration is changed. Run from the repository root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";

const parser = "pdfjs-dist/legacy/build/pdf.worker.mjs";
const path = "node_modules/" + parser;
// Replay the original experiments against the unmodified release.
const temp = mkdtempSync(join(tmpdir(), "scorro-gray-"));
const stock = join(temp, "pdf.worker.mjs");
const experiment = process.argv.includes("--opaque") ? "opaque" : "gray";
const control = process.argv.includes("--control");
let source;
try {
  execFileSync("patch", ["--silent", "--reverse", "--output=" + stock, path, "patches/pdfjs-dist@6.5.438.patch"]);
  const hash = createHash("sha256").update(readFileSync(stock)).digest("hex");
  assert.equal(hash, "8336aabf764cb08c818555a2fd2545e4fed10837146de927564875c93b3c4f83",
    "Review the worker experiment against this PDF.js release");
  source = control ? readFileSync(stock, "utf8") :
    execFileSync("patch", ["--silent", "--output=-", stock, `bench/pdf/${experiment}.patch`],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
} finally { rmSync(temp, { recursive: true, force: true }); }

let used = false;
await build({
  build: { outDir: `test-results/pdf/${experiment}${control ? "-control" : ""}`, emptyOutDir: true },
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
