// Isolate the transfer experiment from module compilation and asset naming.
// Only a disposable copy of the built desktop app receives the change.
import { createHash } from "node:crypto";
import { cpSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { packPaths } from "./path-batch.mjs";

const input = process.argv[2] ?? "dist";
const direct = process.argv.includes("--direct");
const out = direct ? (process.argv.includes("--replay") ? "test-results/pdf/path-replay" :
  "test-results/pdf/path-direct") : "test-results/pdf/path-worker";
const workers = readdirSync(join(input, "assets"), { withFileTypes: true })
  .filter(entry => entry.isFile() && /^pdf\.worker\.min-.*\.mjs$/.test(entry.name));
assert.equal(workers.length, 1, "Use a clean production build");
const file = join("assets", workers[0].name);
const source = readFileSync(join(input, file), "utf8");
assert.equal(createHash("sha256").update(source).digest("hex"),
  "b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31", "Review the pinned PDF.js parser");
const start = "get _transfers(){const e=[],{fnArray:t,argsArray:n,length:a}=this;";
const path = "case Qr:{const[,[t],a]=n[r];t&&e.push(t.buffer,a.buffer);break}";
for (const token of [start, path]) assert.equal(source.split(token).length, 2);
let worker;
if (direct) {
  // Use the upstream allocator verbatim apart from two 6.x symbol names.
  const patch = readFileSync(new URL("./upstream/direct-paths.patch", import.meta.url), "utf8");
  const method = patch.match(/^\+  #pathBuffer = null;\n(?:\+.*\n)+/m)[0].replace(/^\+/gm, "")
    .replace("!this.isStreamingToRenderer", "!(this.optimizer instanceof QueueOptimizer)")
    .replaceAll("OPS.constructPath", "Qr");
  const add = "a.addOp(Qr,[r,[new Float32Array(e)],t.slice()])";
  const reset = "this.dependencies.clear();this.fnArray.length=0;";
  for (const token of [add, reset]) assert.equal(source.split(token).length, 2);
  worker = source.replace(add, "a.addPath(r,e,t)")
    .replace(start, method + start)
    .replace(path, "case Qr:{const[,[t],a]=n[r];if(t){if(t.buffer!==a.buffer)e.push(t.buffer,a.buffer);else if(!t.byteOffset)e.push(t.buffer)}break}")
    .replace(reset, "this.#pathBuffer=null;" + reset);
} else {
  // Only the renderer stream uses QueueOptimizer. Leave getOperatorList intact.
  worker = source
    .replace(start, start + `const batch=this.optimizer instanceof QueueOptimizer && (${packPaths})(t,n,Qr);if(batch)e.push(batch);`)
    .replace(path, path.replace("t&&e.push", "t&&t.buffer!==batch&&e.push"));
}
cpSync(input, out, { recursive: true });
writeFileSync(join(out, file), worker);
