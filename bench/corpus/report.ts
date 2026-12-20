type Memory = { peak: number; rss: number } | null;

const limits = { first: 500, ready: 1200, gap: 250, longTask: 250, scroll: 125, native: 300, find: 125 };
type Metric = keyof typeof limits;
export interface Result {
  id: string;
  bytes: number;
  sha256: string;
  initial: Memory;
  samples: (Record<Metric, number> & { memory: Memory })[];
}

export function summarize({ id, bytes, samples }: Result) {
  if (samples.length !== 3) throw Error("Expected three opens of " + id);
  const violations: string[] = [];
  const budget = { ...limits };
  if (id === "equations" || id === "table") budget.ready = 3000;
  const median = (metric: Metric) => {
    const values = samples.map(s => s[metric]).sort((a, b) => a - b);
    if (values.some(v => !Number.isFinite(v) || v < 0 || (!v && metric !== "longTask")))
      violations.push(`- ${id} missing or invalid ${metric} measurement`);
    if (values[1] > budget[metric])
      violations.push(`- ${id} ${metric} exceeded ${budget[metric]} ms (${values[1].toFixed(1)} ms)`);
    return Math.round(values[1]);
  };
  const peak = Math.max(...samples.map(s => s.memory?.peak ?? 0));
  if (peak > 768) violations.push(`- ${id} renderer exceeded 768 MiB`);
  const values = [
    id, bytes, median("first"), median("ready"), Math.round(samples[0].ready), Math.round(samples[2].ready),
    median("gap"), median("longTask"), median("scroll"), median("native"), median("find"), Math.round(peak) || "—",
  ];
  return { row: "| " + values.join(" | ") + " |", violations };
}
