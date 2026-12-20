import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { itinerary } from "./sustained.mjs";

const files = process.argv.slice(2);
if (!files.length) files.push("test-results/pdf/sustained.jsonl");
const rows = files.flatMap(path => readFileSync(path, "utf8").trim().split("\n").map(line =>
  ({ ...JSON.parse(line), series: basename(path, ".jsonl") })));
const inputs = new Map();
const latency = [], memory = [];
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}
for (const row of rows) {
  const { name, width, pages, times, cycles = 1, checkpoints, initial, live, collected, final } = row;
  assert.equal(row.chromium, rows[0].chromium);
  assert.equal(row.pause, rows[0].pause);
  assert.equal(row.pickerMs, rows[0].pickerMs);
  if (!inputs.has(name)) inputs.set(name, row.hash);
  assert.equal(inputs.get(name), row.hash);
  const sequence = itinerary(pages);
  assert.equal(checkpoints.length, cycles * 10);
  assert.equal(Object.keys(times).length, cycles * sequence.length + 2);
  const actions = { turn: [], zoom: [], fit: [], jump: [] };
  const rested = [], immediate = [];
  let pixels = times.open.pixels;
  for (let i = 0; i < sequence.length * cycles; i++) {
    const { kind, rest } = sequence[i % sequence.length];
    const t = times[kind + i];
    assert(t.count > 0 && t.ready >= t.drawn && t.drawn >= 0);
    assert(t.pixels > 0 && t.pixels <= 10_000_000);
    assert(kind === "zoom" ? t.pixels > pixels : t.pixels === times.open.pixels);
    pixels = t.pixels;
    actions[kind].push(t.ready);
    if (kind === "turn") (rest ? rested : immediate).push(t.ready);
  }
  assert.equal(actions.turn.length, cycles * 100);
  assert.equal(times.reopen.pixels, times.open.pixels);
  for (const sample of [collected, final]) assert(sample.nodes < initial.nodes + 1000);
  const label = [row.series, row.build, row.round, name, width, row.workers, actions.turn.length];
  const sorted = actions.turn.toSorted((a, b) => a - b);
  latency.push([...label, median(rested), median(immediate), median(sorted),
    sorted[Math.ceil(sorted.length * .95) - 1], sorted.at(-1), median(actions.jump), median(actions.zoom),
    median(actions.fit), Math.max(...Object.values(times).map(t => t.gap))]);
  memory.push([...label, initial.rss, row.first.rss, checkpoints[0].rss,
    checkpoints.filter((_, i) => i % 10 === 9).map(s => s.rss).join(" / "),
    row.settled.peak, live.rss, row.closed.rss, collected.rss, final.rss, final.heap, final.nodes - initial.nodes]);
}
function table(columns, values) {
  const labels = ["Series", "Build", "Run", "PDF", "Width", "Workers", "Turns", ...columns];
  console.log("| " + labels.join(" | ") + " |");
  console.log("|" + " --- |".repeat(labels.length));
  for (const row of values) console.log("| " + row.join(" | ") + " |");
}
console.log("Chromium " + rows[0].chromium + " · " + rows[0].pause + " ms pause before each set of ten turns.\n");
console.log("Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.\n");
table(["After pause", "Immediate", "Turn", "Turn p95", "Worst turn", "Jump", "Zoom", "Fit", "Max gap"], latency);
console.log("\nRenderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.\n");
table(["Start", "Open", "10 turns", "Every 100 turns", "Peak", "Live", "Closed", "Closed GC", "Reclosed GC", "Final JS heap", "Nodes Δ"], memory);
