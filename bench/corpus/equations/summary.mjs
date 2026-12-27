import { readFileSync } from "node:fs";

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return ((sorted[m] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2).toFixed(1);
}

for (const file of process.argv.slice(2)) {
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  console.log(file, rows[0].engine, rows[0].version);
  for (const id of new Set(rows.map(row => row.id))) {
    const sample = mode => rows.filter(row => row.id === id && row.mode === mode);
    const a = sample("before"), b = sample("current");
    console.log(id, a.length, "pairs");
    for (const key of ["first", "ready", "maxGap", "native", "parse", "render"]) {
      const wins = b.filter((row, i) => row[key] < a[i][key]).length;
      console.log(key, median(a.map(x => x[key])), median(b.map(x => x[key])), wins, "faster");
    }
  }
}
