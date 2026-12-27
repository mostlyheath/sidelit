// Isolate the prose parser for the original study. The bibliography case
// also varies compact text projection and verified section handling.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { build } from "vite";
import { scorroPaper, scorroReport } from "../scorro-report.ts";

const rounds = Number(process.argv[2] ?? 8);
const ref = process.argv[3] ?? "f51dba1";
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds % 2 === 0);
const only = process.argv.find(arg => arg.startsWith("--case="))?.slice(7);
const saved = file => execFileSync("git", ["show", ref + ":" + file], { encoding: "utf8" });
async function engine(before) {
  const files = ["packages/engine/src/prose.ts"];
  if (only === "bibliography") files.push("packages/engine/src/document.ts", "packages/engine/src/parse.ts");
  const [result] = await build({
    configFile: false, logLevel: "warn",
    resolve: { conditions: ["worker", "module", "production"] },
    plugins: [{ name: "control", enforce: "pre",
      load(id) {
        const file = files.find(path => id === resolve(path));
        if (before && file) return saved(file);
      },
    }],
    build: { target: "esnext", write: false, minify: false,
      lib: { entry: "packages/engine/src/core.ts", formats: ["es"] } },
  });
  return import("data:text/javascript;base64," + Buffer.from(result.output[0].code).toString("base64"));
}

const builds = [["before", await engine(true)], ["after", await engine(false)]];
if (process.argv.includes("--reverse")) builds.reverse();
const workloads = [
  ["numbered", scorroPaper(320).replace(/^## Observation (\d+)$/gm, "## $1. Observation"), "Hawthorn"],
  ["report", scorroReport(320), "Hawthorn"],
  ["host", saved("docs/host-protocol.md"), "session"],
  ["guide", saved("docs/user-guide.md"), "review"],
];
if (only === "bibliography") {
  const references = Array.from({ length: 960 }, (_, i) =>
    `[${i + 1}]: https://example.org/publication/${i + 1} "Study ${i + 1}"`);
  workloads.push([only, scorroPaper(320) + "\n## Bibliography\n\n" + references.join("\n"), "Hawthorn"]);
}
if (only) assert(workloads.some(([name]) => name === only));
for (let round = only ? -4 : -1; round < rounds; round++) {
  for (const [name, text, term] of workloads) {
    if (only && name !== only) continue;
    const input = { id: name, revision: "1", text };
    let expected;
    for (const [build, api] of round % 2 ? builds.slice().reverse() : builds) {
      const start = performance.now();
      const doc = api.parseDocument(input);
      const parsed = performance.now();
      const hits = api.findMatches(doc, term);
      const end = performance.now();
      assert.ok(hits.matches.length);
      // Materialize lazy nodes only in the untimed warmup. Check complete
      // nested positions, link destinations and outlines as well as hits.
      const result = { hits, ...(round < 0 && { root: doc.root, headings: doc.headings }) };
      if (expected) assert.deepEqual(result, expected);
      expected = result;
      if (round >= 0) console.log(JSON.stringify({ ref, node: process.version, round, name, build,
        bytes: Buffer.byteLength(text), parse: parsed - start, find: end - parsed, hits: hits.matches.length }));
    }
  }
}
