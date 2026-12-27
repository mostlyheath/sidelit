import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { build } from "vite";
import { reports } from "./inputs.mjs";

const rounds = Number(process.argv[2] ?? 6);
const ref = "c3fb100";
const inputs = reports(process.env.SCORRO_REPORT_DIR);
async function parser(before) {
  const file = "packages/engine/src/parse.ts";
  const [result] = await build({
    configFile: false, logLevel: "error",
    resolve: { conditions: ["worker", "module", "production"] },
    plugins: [{ name: "control", enforce: "pre",
      load(id) {
        if (before && id === resolve(file)) return execFileSync("git", ["show", ref + ":" + file], { encoding: "utf8" });
      },
    }],
    build: { target: "esnext", write: false, minify: false, lib: { entry: "packages/engine/src/core.ts", formats: ["es"] } },
  });
  return import("data:text/javascript;base64," + Buffer.from(result.output[0].code).toString("base64"));
}
const builds = [["before", await parser(true)], ["after", await parser(false)]];
if (process.argv.includes("--reverse")) builds.reverse();
for (let round = -1; round < rounds; round++) {
  for (const { text, bytes, terms } of inputs) {
    let expected;
    for (const [build, api] of builds) {
      const start = performance.now();
      const doc = api.parseDocument({ text, id: "report", revision: "1" });
      const parsed = performance.now();
      const hits = terms.map(term => api.findMatches(doc, term));
      const end = performance.now();
      assert(hits.every(result => result.matches.length));
      const result = { hits, ...(round < 0 && { root: doc.root, headings: doc.headings }) };
      if (expected) assert(isDeepStrictEqual(result, expected), "Revision mismatch for " + bytes);
      expected = result;
      if (round >= 0) console.log(JSON.stringify({ bytes, ref, round, build, node: process.version,
        blocks: doc.root.children.length, parse: parsed - start, find: end - parsed }));
    }
  }
  builds.reverse();
}
