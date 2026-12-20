import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const input = process.argv[2] ?? "test-results/pdf/" +
  (process.env.PDF_FIDELITY === "1" ? "fidelity.jsonl" : "results.jsonl");
const rows = readFileSync(input, "utf8").trim().split("\n").map(line => JSON.parse(line));
const first = rows[0];
const groups = new Map();
const workloads = new Map();
for (const row of rows) {
  assert.equal(row.pickerMs, first.pickerMs);
  assert.equal(row.chromium, first.chromium);
  assert.equal(row.pause ?? 0, first.pause ?? 0);
  assert.equal(!!row.images, !!first.images);
  assert.equal(!!row.times.burst, !!first.times.burst);
  const workload = [row.name, row.width].join(" | ");
  if (!workloads.has(workload)) workloads.set(workload, row.hash);
  assert.equal(workloads.get(workload), row.hash);
  const key = workload + " | " + row.build;
  if (!groups.has(key)) groups.set(key, []);
  const group = groups.get(key);
  assert(!group.some(r => r.round === row.round));
  group.push(row);
}

// Keep later experiments beside the corresponding original workload.
const ordered = [...workloads.keys()].flatMap(name =>
  [...groups].filter(([key]) => key.startsWith(name + " | ")));

function median(values) {
  const list = values.filter(x => x != null).sort((a, b) => a - b);
  const n = list.length;
  if (!n) return "—";
  return (list[Math.floor((n - 1) / 2)] + list[Math.floor(n / 2)]) / 2;
}
const out = ["## PDF reader", "", "Chromium " + first.chromium + " · " + rows.length + " fresh browser sessions", ""];
if (first.pause) out.push("Reading pause before Next · " + first.pause + " ms. Pause gap is the median largest frame interval during that time.", "");
if (first.images) {
  let checked = 0;
  for (const row of rows.filter(r => r.build === "current")) {
    const before = rows.find(r => r.name === row.name && r.width === row.width && r.round === row.round && r.build === "before");
    assert.deepEqual(row.images, before.images);
    checked += Object.keys(row.images).length;
  }
  assert(checked);
  out.push(checked + " matching canvas dimensions, RGBA digests and selectable text digests.");
} else {
  if (first.pickerMs != null) {
    out.push("Desktop frontend with the mocked bridge. The driver waits " + first.pickerMs + " ms in the chooser. Open and reopen start at file selection.", "",
      "| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |",
      "|---|---:|---|---:|---:|---:|");
    for (const [key, group] of ordered) {
      out.push("| " + [key, median(group.map(r => r.times.open.picker)), median(group.map(r => r.times.open.total)),
        median(group.flatMap(r => [r.times.reopen0.total, r.times.reopen1.total]))].join(" | ") + " |");
    }
    out.push("");
  }
  out.push("Medians in milliseconds per action. Reopen pools two fresh documents per session.", "",
    "| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |",
    "|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const [key, group] of ordered) {
    const result = [key, group.length, median(group.map(r => r.times.open.drawn)),
      median(group.map(r => r.times.open.ready)),
      median(group.flatMap(r => [r.times.reopen0.ready, r.times.reopen1.ready])),
      ...["next", "immediate", "back", "return", "zoom", "fit", "jump"].map(action => median(group.map(r => r.times[action]?.ready)))];
    out.push("| " + result.join(" | ") + " |");
  }
  if (first.times.burst) {
    out.push("", "Rapid turns in ms. Settle starts at the last click. Total starts at the first click.", "",
      "| PDF | Width | Reader | Reverse settle | Reverse total | Forward settle | Forward total |",
      "|---|---:|---|---:|---:|---:|---:|");
    for (const [key, group] of ordered) {
      const values = ["burst", "forward"].flatMap(action =>
        ["ready", "total"].map(field => median(group.map(r => r.times[action][field]))));
      out.push("| " + [key, ...values].join(" | ") + " |");
    }
  }
  if (first.times.open.phases) {
    out.push("", "Startup phase medians from file selection in ms. Reopens pool two samples per session.", "",
      "| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |",
      "|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const [key, group] of ordered) for (const mode of ["open", "reopen"]) {
      const phases = group.flatMap(r => mode === "open" ? [r.times.open.phases] :
        [r.times.reopen0.phases, r.times.reopen1.phases]);
      const values = ["worker", "ready", "read", "bytes", "renderer", "renderer.ready", "StartRenderPage"]
        .map(field => median(phases.map(p => p[field])));
      out.push("| " + [key, mode, ...values].join(" | ") + " |");
    }
  }
  out.push("", "Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.", "",
    "| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |",
    "|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const [key, group] of ordered) {
    const max = field => group.map(row => Math.max(...Object.values(row.times).map(t => t[field])));
    const result = [key, median(max("gap")), Math.max(...max("gap")), median(group.map(r => r.pauseGap)), median(group.map(r => r.scrollGap)),
      median(max("longest")), median(group.map(r => r.initial.rss)), median(group.map(r => r.collected.peak)),
      median(group.map(r => r.collected.peak - r.initial.rss)), median(group.map(r => r.collected.rss - r.initial.rss))];
    out.push("| " + result.join(" | ") + " |");
  }
}
const report = out.join("\n") + "\n";
if (!process.argv[2]) writeFileSync(join(dirname(input), first.images ? "fidelity.md" : "report.md"), report);
process.stdout.write(report);
