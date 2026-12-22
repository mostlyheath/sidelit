import { readFileSync } from "node:fs";

for (const path of process.argv.slice(2)) {
  const rows = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  console.log(path);
  for (const { saved, collected } of rows.filter(r => r.collected)) {
    console.log("Saved", saved, "peak MiB", collected.peak, "collected MiB", collected.js, "JS", collected.rss, "RSS");
  }
  console.log("| Chapters | Opens | First | Ready | Worst gap | Moving gap | Search | Reveal | Visible |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const chapters of new Set(rows.map(r => r.chapters).filter(Boolean))) {
    const group = rows.filter(r => r.chapters === chapters);
    function metric(key) {
      const times = group.filter(r => key !== "movingGap" || r.moved).map(r => r[key]).sort((a, b) => a - b);
      if (!times.length) return "—";
      const mid = (times.length - 1) / 2;
      const median = (times[Math.floor(mid)] + times[Math.ceil(mid)]) / 2;
      return median.toFixed(1) + " (" + times.at(-1) + ")";
    }
    console.log("| " + [chapters, group.length, ...["first", "ready", "gap", "movingGap", "search", "jump", "visible"].map(metric)].join(" | ") + " |");
  }
}
