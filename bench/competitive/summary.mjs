// Print medians and full ranges. Keep app and renderer timing boundaries separate.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scorroReport } from "../scorro-report.ts";

const startup = process.argv[2] === "--startup";
const preload = process.argv[2] === "--fonts";
const repeat = process.argv[2] === "--pair-repeat";
const smallPair = startup || process.argv[2] === "--small-pair";
const pair = repeat || preload || smallPair || process.argv[2] === "--pair";
const directory = process.argv[pair ? 3 : 2] ?? fileURLToPath(new URL("./results", import.meta.url));
const read = path => readFileSync(join(directory, path), "utf8").trim();
const lines = path => read(path).split("\n").map(s => JSON.parse(s));
const sizes = ["small", "medium", "large"];
const chapters = [80, 420, 1280];
const { samples: renderers, fixtures, chromium, preload: loaded } = JSON.parse(read(preload ? "fonts.json" : startup ? "startup.json" :
  smallPair ? "small-pair.json" : pair ? "pair.json" : "results.json"));
assert.equal(!!loaded, preload, "Unexpected font preload policy");
if (repeat) {
  const second = JSON.parse(read("pair-repeat.json"));
  assert.deepEqual(second.fixtures, fixtures);
  assert.equal(second.chromium, chromium);
  assert.ok(!second.preload);
  assert.equal(renderers.length, 72);
  assert.equal(second.samples.length, 72);
  renderers.push(...second.samples.map(sample => ({ ...sample, round: sample.round + 4 })));
}
for (const n of chapters) {
  const expected = createHash("sha256").update(scorroReport(n)).digest("hex");
  assert.equal(fixtures.find(f => f.chapters === n)?.sha256, expected);
}
const applications = pair ? undefined : {
  "Scorro playground": lines("playground.jsonl"),
  "Obsidian": lines("obsidian.jsonl").map(r => ({
    ...r, open: r.turn + 1, peak: r.openPeakMiB, scrollGap: r.scroll.worst,
  })),
  "VS Code": lines("vscode.jsonl").map(r => ({
    ...r, open: r.pass, first: r.firstProseMs, ready: r.fullMs, peak: r.peakMiB, scrollGap: r.worstFrameMs, find: r.findMs,
  })),
  "MarkText": lines("marktext.jsonl").map(r => ({ ...r, ready: r.complete, peak: r.peakMiB })),
};
function statistics(values) {
  const valid = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!valid.length) return values.includes(null) ? "No match observed" : "—";
  const n = valid.length;
  const median = Math.round((valid[Math.floor(n/2)] + valid[Math.floor((n-1)/2)]) / 2);
  const range = n === 1 ? "" : " (" + Math.round(valid[0]) + "–" + Math.round(valid[n-1]) + ")";
  return median + range + (n < values.length ? " [" + n + "/" + values.length + "]" : "");
}
function row(size, label, samples, keys) {
  if (!samples.length) return;
  assert.equal(new Set(samples.map(r => [r.round,r.open].join("-"))).size, samples.length);
  for (const r of samples) assert.ok(r.first > 0 && (r.ready == null || r.ready >= r.first));
  console.log("|", [size, label, samples.length, ...keys.map(k => statistics(samples.map(r => r[k])))].join(" | "), "|");
}
const readers = pair ? ["scorro", "markdown-it"] : ["scorro", "markdown-it", "remark", "crepe"];
for (const apps of pair ? [false] : [false, true]) for (const initial of smallPair ? [true] : [true, false]) {
  const fontFrame = !apps && renderers.every(r => Number.isFinite(r.fontFrame));
  console.log("\n### " + (apps ? "Applications" : "Renderer harness") + (initial ? " on first open" : " on reopen") +
    (startup ? " including renderer setup" : preload ? " with preloaded prose fonts" : "") + "\n");
  console.log("| Report | Reader | Opens | First prose | Complete DOM |" + (fontFrame ? " Font-ready frame |" : "") + " Opening gap | Scroll gap | Find | Peak MiB |");
  console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |" + (fontFrame ? " ---: |" : ""));
  for (const [index,size] of sizes.entries()) {
    if (smallPair && index !== 0) continue;
    const series = apps ? applications : Object.fromEntries(readers.map(name =>
      [name, renderers.filter(r => r.chapters === chapters[index] && r.name === name)]));
    for (const [label, samples] of Object.entries(series)) {
      const selected = samples.filter(r => (!apps || r.size === size) && (r.open === 1) === initial);
      if (!apps) {
        const sessions = smallPair ? 12 : repeat ? 8 : pair || index === 0 ? 4 : label === "crepe" ? 0 : 3;
        assert.equal(selected.length, sessions * (initial ? 1 : 2), "Incomplete renderer series");
      } else if (initial) {
        assert.ok(selected.length > 0, "Missing first open for " + label + " " + size);
      }
      row(size, label, selected, ["first", apps ? "ready" : "complete", ...(fontFrame ? ["fontFrame"] : []),
        apps ? "gap" : "openGap", "scrollGap", "find", "peak"]);
    }
  }
}
if (smallPair) {
  assert.equal(renderers.length, 24);
  let faster = 0;
  for (let round = 0; round < 12; round++) {
    const [scorro, markdown] = readers.map(name => renderers.find(r => r.round === round && r.name === name));
    assert.ok(scorro && markdown, "Incomplete pair");
    if (scorro.complete < markdown.complete) faster++;
  }
  console.log("\nScorro finished sooner in " + faster + " of 12 paired first opens.");
}
