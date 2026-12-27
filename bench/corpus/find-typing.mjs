// Time public API calls on a warm immutable document, independent of the DOM.
// Build the same engine twice, swapping just findMatches and its index for the control.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import { scorroManual, scorroReport } from "../scorro-report.ts";

const rounds = Number(process.argv[2] ?? 40);
const baseline = process.argv[3] ?? "ad7c76c";
assert(Number.isInteger(rounds) && rounds > 0 && rounds % 2 === 0);
async function engine(ref) {
  const files = ["packages/engine/src/search-index.ts", "packages/engine/src/document.ts"];
  const [result] = await build({
    configFile: false, logLevel: "warn",
    resolve: { conditions: ["worker", "module", "production"] },
    plugins: ref ? [{
      name: "search-control",
      enforce: "pre",
      load(id) {
        const file = files.find(path => resolve(path) === id);
        if (!file) return;
        const source = execFileSync("git", ["show", ref + ":" + file], { encoding: "utf8" });
        if (file.endsWith("search-index.ts")) return source;
        const current = readFileSync(file, "utf8");
        const start = "export function findMatches(";
        assert(current.includes(start) && source.includes(start));
        return current.slice(0, current.indexOf(start)) + source.slice(source.indexOf(start));
      },
    }] : [],
    build: {
      target: "esnext", write: false, minify: false,
      lib: { entry: "packages/engine/src/core.ts", formats: ["es"] },
    },
  });
  const [chunk] = result.output;
  return import("data:text/javascript;base64," + Buffer.from(chunk.code).toString("base64"));
}

const engines = [];
for (const build of process.argv.includes("--reverse") ? ["current", "before"] : ["before", "current"]) {
  engines.push({ build, api: await engine(build === "before" ? baseline : undefined) });
}
const typed = Array.from("Hawthorn", (_, i) => "Hawthorn".slice(0, i + 1));
const sequences = {
  typing: typed,
  correction: ["Hawthorr", "Hawthor", "Hawtho", "Hawth", "Hawtho", "Hawthor", "Hawthorn"],
  distinct: ["archive", "plate", "Station 60", "μs", "東京", "938"],
  repeat: Array(64).fill("938"),
};
for (const [name, text] of [["manual", scorroManual()], ["meridian", scorroReport(1280)]]) {
  const input = { id: name, revision: "a", text };
  const title = name === "manual" ? "Station" : "Observation";
  sequences.heading = ["", " 6", " 64", " 640", " 64", " 641"].map(n => title + n);
  const builds = engines.map(({ build, api }) => {
    const doc = api.parseDocument(input);
    assert.equal(api.findMatches(doc, "Hawthorn").matches.length, 1);
    return { build, find: query => api.findMatches(doc, query) };
  });
  for (let round = -4; round < rounds; round++) {
    const order = round % 2 ? builds.slice().reverse() : builds;
    const pair = order.map(engine => ({ ...engine, timings: {}, results: [] }));
    for (const [scenario, queries] of Object.entries(sequences)) {
      if (process.argv.includes("--control") && scenario !== "distinct") continue;
      for (const { find, results, timings } of pair) {
        const cpu = process.threadCpuUsage();
        const start = performance.now();
        for (const query of queries) results.push(find(query));
        timings[scenario] = performance.now() - start;
        const { user, system } = process.threadCpuUsage(cpu);
        timings[scenario + "Cpu"] = (user + system) / 1000;
      }
    }
    assert.deepEqual(pair[0].results, pair[1].results);
    if (round >= 0) for (const { build, timings } of pair) {
      console.log(JSON.stringify({ name, round, build, ...timings }));
    }
  }
}
