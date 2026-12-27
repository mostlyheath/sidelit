// From the repository root, run pnpm exec node bench/corpus/update/stream-code.mjs 12 ad7c76c
// Only incremental.ts differs between the two update paths. Both use the
// same search implementation, dependency versions and JS bundler.
// Each sample contains [update (or full parse), active Find] in milliseconds.
// Input construction, initial opening and correctness checks are untimed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { build } from "vite";
import { scorroReport } from "../../scorro-report.ts";

const rounds = Number(process.argv[2] ?? 12);
const baseline = process.argv[3] ?? "ad7c76c";
assert.ok(rounds > 0 && rounds % 6 === 0, "Use a multiple of six rounds");
const file = "packages/engine/src/incremental.ts";
const previous = execFileSync("git", ["show", baseline + ":" + file], { encoding: "utf8" });
async function bundle(before) {
  const [result] = await build({
    configFile: false, publicDir: false, logLevel: "error",
    resolve: { conditions: ["worker", "module", "production"] },
    plugins: before ? [{ name: "previous", enforce: "pre", load(id) { if (id === resolve(file)) return previous; } }] : [],
    build: { target: "safari16", write: false, lib: { entry: "packages/engine/src/core.ts", formats: ["es"] } },
  });
  assert.equal(result.output.length, 1);
  return import("data:text/javascript;base64," + Buffer.from(result.output[0].code).toString("base64"));
}
const current = await bundle(false);
const before = await bundle(true);
assert.notEqual(current, before);
const orders = [
  ["before", "current", "full"], ["current", "full", "before"], ["full", "before", "current"],
  ["full", "current", "before"], ["before", "full", "current"], ["current", "before", "full"],
];
const long = process.argv.includes("--long");
const prefix = scorroReport(48) + "\n```ts\n";
for (const name of long ? ["crossing", "long"] : ["stream", "closed"]) {
  const seed = name === "crossing" ? 8100 : name === "long" ? 24000 : 0;
  const body = "// field sample\n".repeat(Math.ceil(seed / 16)).slice(0, seed);
  const source = i => ({ id: name, revision: String(i), text: prefix + body +
    Array.from({ length: i }, (_, j) => "const index" + j + " = ['東京', " + j + "];\n").join("") +
    (name === "closed" ? "```\n\nFinal paragraph.\n" : "") });
  for (let round = -1; round < rounds; round++) {
    for (const method of orders[Math.max(0, round) % 6]) {
      const api = method === "before" ? before : current;
      let doc = api.parseDocument(source(0));
      api.findMatches(doc, "東京");
      const title = doc.root.children[0];
      const samples = [];
      for (let i = 1; i <= 12; i++) {
        const input = source(i);
        const start = performance.now();
        doc = method === "full" ? api.parseDocument(input) : api.updateDocument(doc, input);
        const ready = performance.now();
        const hits = api.findMatches(doc, "東京");
        const end = performance.now();
        samples.push([ready - start, end - ready]);
        assert.equal(hits.matches.length, i);
        assert.equal(api.sourceRanges(doc, hits.matches.at(-1))[0].start, input.text.lastIndexOf("東京"));
        assert.equal(doc.root.children[0] === title, method === "current" || (method === "before" && (name === "closed" ||
          (long && input.text.length - prefix.length + 6 <= 8192))));
      }
      assert.deepEqual(doc, current.parseDocument(doc.input));
      if (round >= 0) console.log(JSON.stringify({ node: process.version, baseline, name, round,
        method, units: doc.input.text.length, samples }));
    }
  }
}
