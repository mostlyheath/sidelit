// Compare the same Scorro renderer workload in two production builds.
// Keep the machine idle. --large includes markdown-it in the same rotation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";

const paths = process.argv.slice(2);
const large = paths[0] === "--large";
const reuse = paths[0] === "--reuse";
if (large || reuse) paths.shift();
const sizes = large || reuse ? [1280] : [80, 420, 1280];
const builds = reuse ? ["scorro", "scorro-preparsed"] : large ? ["before", "markdown-it", "after"] : ["before", "after"];
// Balance both the position of each build and the direction of every pair.
const permutations = ["012", "210", "120", "021", "201", "102"];
const rounds = permutations.length;
function median(values) {
  assert.ok(values.length && values.every(Number.isFinite));
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[values.length - 1 - mid]) / 2;
}
function rows(file) {
  return readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
}
if (paths[0] === "--summary") {
  const split = paths.indexOf("--native");
  const files = paths.slice(1, split < 0 ? undefined : split);
  assert.ok(files.length, "Supply one or more comparison JSONL files");
  const pairs = new Map(sizes.map(n => [n, []]));
  for (const file of files) {
    const samples = rows(file);
    assert.equal(samples.length, sizes.length * rounds * builds.length);
    for (let round = 0; round < rounds; round++) {
      for (const chapters of sizes) {
        const pair = builds.map(build =>
          samples.find(r => r.round === round && r.build === build && r.chapters === chapters));
        assert.ok(pair.every(Boolean), "Incomplete comparison");
        for (const item of pair.slice(1)) {
          assert.equal(pair[0].chromium, item.chromium);
          assert.deepEqual(pair[0].counts, item.counts);
        }
        pairs.get(chapters).push(pair);
      }
    }
  }
  console.log("| Chapters | Metric | " + builds.map(name => name + " (ms)").join(" | ") + " | Faster than first |");
  console.log("| ---: | --- | ---: | ---: | ---: |" + (large ? " ---: |" : ""));
  const results = new Map();
  for (const [chapters, samples] of pairs) {
    for (const key of ["first", "complete", "openGap", "scrollGap", "find"]) {
      const medians = samples[0].map((_, index) => median(samples.map(pair => pair[index][key])));
      results.set(key, medians);
      const wins = samples.filter(pair => pair.at(-1)[key] < pair[0][key]).length;
      console.log("| " + [chapters, key, ...medians.map(n => n.toFixed(1)), wins + " / " + samples.length].join(" | ") + " |");
    }
  }
  if (split >= 0) {
    assert.ok(large && paths.length > split + 1, "Use --large and supply native Find JSONL files");
    const chromiumVersion = pairs.get(1280)[0][0].chromium;
    const native = { before: [], after: [] };
    for (const file of paths.slice(split + 1)) {
      const sessions = rows(file);
      assert.equal(sessions.length, 4);
      for (const round of [1, 2]) for (const build of ["before", "after"]) {
        const run = sessions.find(r => r.round === round && r.build === build);
        assert.ok(run && run.mode === "native" && !run.longParagraphs && !run.disk, "Expected the standard native workload");
        assert.equal(run.chromium, chromiumVersion);
        assert.equal(run.opens.length, 4);
        native[build].push(...run.opens.map(o => o.nativeMs));
      }
    }
    const immediate = [median(native.before), median(native.after)];
    console.log("\nImmediate Find in ms (before / after)  " + immediate.join(" / "));
    const [before, markdown, after] = results.get("complete");
    const [priorFind, , find] = results.get("find");
    const checks = [
      ["Complete DOM faster than both controls", after < before && after < markdown],
      ["Post-scroll Find no slower", find <= priorFind],
      ["Immediate Find no slower", immediate[1] <= immediate[0]],
    ];
    for (const [label, passed] of checks) console.log((passed ? "PASS  " : "MISS  ") + label);
    if (!checks.every(([, passed]) => passed)) process.exitCode = 1;
  }
} else {
  await compare();
}

async function compare() {
  assert.equal(paths.length, reuse ? 1 : 2, reuse ? "Supply one build for both runs" : "Supply the previous and current renderer build directories");
  const servers = new Map();
  try {
    for (const [index, dir] of paths.entries()) {
      const server = await preview({
        configFile: false, build: { outDir: resolve(dir) }, preview: { host: "127.0.0.1", port: 0 },
      });
      servers.set(index, server);
    }
    for (let round = 0; round < rounds; round++) {
      for (const chapters of sizes) {
        let counts;
        const order = large ? [...permutations[round]].map(index => builds[index]) :
          round % 2 ? builds.slice().reverse() : builds;
        for (const build of order) {
          const browser = await chromium.launch();
          try {
            const page = await browser.newPage({ viewport: {width: 1280, height: 860} });
            const name = reuse || build === "markdown-it" ? build : "scorro";
            const port = servers.get(reuse || build === "before" ? 0 : 1).httpServer.address().port;
            await page.goto("http://127.0.0.1:" + port + "/?name=" + name + "&chapters=" + chapters);
            await page.waitForFunction(() => !!window.measure);
            const load = loadavg()[0];
            const result = await page.evaluate(() => window.measure());
            counts ??= result.counts;
            assert.deepEqual(result.counts, counts);
            console.log(JSON.stringify({round, build, chapters, load, chromium: browser.version(), ...result}));
          } finally { await browser.close(); }
        }
      }
    }
  } finally {
    for (const server of servers.values()) await server.close();
  }
}
