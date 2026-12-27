import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path, name) => readFileSync(path ?? new URL(name, import.meta.url), "utf8")
  .trim().split("\n").map(line => JSON.parse(line));
const reopen = read(process.argv[2], "reopen.jsonl");
const find = read(process.argv[3], "find.jsonl");
assert.equal(new Set([...reopen, ...find].map(r => r.chromium)).size, 1);

function median(rows, key) {
  const values = rows.map(r => r[key]).sort((a, b) => a - b);
  assert(values.length && values.every(Number.isFinite));
  return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2;
}

const cases = reopen.some(r => r.name === "insertion") ? ["insertion", "heading", "list", "table"] :
  reopen.some(r => r.name === "list") ? ["list", "table"] : ["meridian", "manual"];
for (const name of cases) {
  const samples = (rows, method) => rows.filter(r => r.name === name && r.method === method);
  const updates = samples(reopen, "update"), opens = samples(reopen, "open");
  const edited = samples(find, "update"), idle = samples(find, "idle");
  assert.deepEqual(updates.map(r => r.round), opens.map(r => r.round));
  assert.deepEqual(edited.map(r => r.round), idle.map(r => r.round));
  const workers = !reopen[0].rowReuse && (name === "list" || name === "table") ? 1 : 0;
  assert(updates.every(r => r.workers === workers && r.preserved));
  assert(opens.every(r => !r.preserved));
  console.log(name, reopen[0].chromium, updates.length, "fresh pairs,", edited.length, "same-page pairs");
  console.table([
    ...["ready", "frames", "indexed", "native"].map(metric => ({
      metric, update: median(updates, metric).toFixed(2), reopen: median(opens, metric).toFixed(2),
    })),
    { metric: "native (settled)", update: median(edited, "native").toFixed(2), idle: median(idle, "native").toFixed(2) },
  ]);
  // Relative thresholds accommodate different test machines. Use several
  // pairs on an idle host before interpreting a failure as a regression.
  if (median(updates, "ready") * 10 > median(opens, "ready") ||
      median(edited, "native") > 1.1 * median(idle, "native")) {
    console.error(name, "missed the readiness or same-page Find budget");
    process.exitCode = 1;
  }
}
