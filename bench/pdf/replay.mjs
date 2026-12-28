// Port the two scheduling hunks to the pinned legacy build for the desktop
// comparison. Leave the dependency, the Vite release config and dist alone.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "vite";

const path = "pdfjs-dist/legacy/build/pdf.mjs";
const source = readFileSync("node_modules/" + path, "utf8");
assert.equal(createHash("sha256").update(source).digest("hex"),
  "2792b7c390ad6d5f4245d326b70deebbc990fa4bcac691412f6df886abb9e867");
const patch = readFileSync(new URL("./upstream/replay.patch", import.meta.url), "utf8");
const inserted = patch.split(/^--- a\//m).filter(part => part.startsWith("src/display/")).map(part =>
  part.split("\n").filter(line => line.startsWith("+") && !line.startsWith("+++"))
    .map(line => line.slice(1)).join("\n"));
assert.equal(inserted.length, 2);
const schedule = "    if (this._useRequestAnimationFrame) {";
const execute = "  async executeOperatorList(operatorList, operatorListIdx, operationsFilter) {";
for (const token of [schedule, execute]) assert.equal(source.split(token).length, 2);
// Path experiments target specific symbols in Mozilla's minified parser.
// Both control and replay builds must keep that byte-identical worker.
const stock = process.argv.includes("--stock");
let used = false;
await build({
  build: { outDir: stock ? "test-results/pdf/stock-site" : "test-results/pdf/replay-site", emptyOutDir: true },
  plugins: [{
    name: "benchmark-pdf-replay",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/packages/pdf/src/workers.ts")) return;
      return code.replace('return new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url),',
        'const url = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url);\n  return new Worker(url,');
    },
    load(id) {
      if (!id.endsWith("/" + path)) return;
      used = true;
      return stock ? source : source.replace(schedule, inserted[0]).replace(execute, inserted[1] + "\n" + execute);
    },
  }],
});
assert(used, "Missing PDF.js API module");
