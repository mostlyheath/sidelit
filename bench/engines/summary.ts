export interface Sample {
  browser: string;
  version: string;
  round: number;
  chapters: number;
  open: number;
  workload: "native" | "indexed";
  timings: Record<string, number>;
}

// Keep first opens separate from reopens. With few observations the nearest
// rank upper percentiles are the maximum, not reliable estimates of the tail.
export function distribution(values: number[]) {
  if (!values.length || values.some(n => !Number.isFinite(n) || n < 0)) throw Error("Missing or invalid timing");
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  const rank = (p: number) => sorted[Math.ceil(n * p) - 1];
  return { n, median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: rank(.95), p99: rank(.99), worst: sorted[n - 1] };
}

export function report(samples: Sample[]) {
  const groups = new Map<string, number[]>();
  for (const { browser, version, chapters, open, workload, timings } of samples) {
    const keys = workload === "native" ? ["first", "complete", "openGap", "scrollGap", "find"]
      : ["first", "ready", "gap", "search", "jump", "visible"];
    for (const key of keys) {
      const group = [browser + " " + version, chapters, open === 1 ? "first" : "reopen", workload, key].join(" | ");
      const times = groups.get(group) ?? [];
      times.push(timings[key]);
      groups.set(group, times);
    }
  }
  const lines = [
    "## Scorro in Playwright browsers",
    "",
    "Milliseconds. Native Find follows scrolling. Indexed Find runs separately in the embedded reader.",
    "Small samples are smoke checks. Upper percentiles can equal the maximum.",
    "",
    "| Browser | Chapters | Open | Workload | Metric | n | Median | p95 | p99 | Worst |",
    "| --- | ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [name, values] of groups) {
    const { n, median, p95, p99, worst } = distribution(values);
    lines.push(`| ${name} | ${n} | ${[median, p95, p99, worst].map(t => t.toFixed(1)).join(" | ")} |`);
  }
  return lines.join("\n") + "\n";
}
