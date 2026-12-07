// A small timing runner: a few warm-up runs, then the median and the fastest of several timed runs.
// Medians stand for what a person would see; the fastest run is the least disturbed by other work on the machine.

export interface Timing { median: number; min: number; runs: number }

export function measure(run: () => unknown, runs = 15, warmup = 3): Timing {
  for (let i = 0; i < warmup; i++) run();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)], min: times[0], runs };
}

/** The fastest of `runs` timings, for a scaling check that other work on the machine must not fail. */
export function fastest(run: () => unknown, runs = 5): number {
  return measure(run, runs, 1).min;
}

export const ms = (value: number) => value < 1 ? value.toFixed(2) : value < 10 ? value.toFixed(1) : value.toFixed(0);

export function table(rows: { measure: string; timing: Timing; budget?: number }[]): string {
  const lines = rows.map(({ measure, timing, budget }) =>
    `| ${measure} | ${ms(timing.median)} ms | ${ms(timing.min)} ms | ${budget === undefined ? "" : `${budget} ms`} | ${budget === undefined ? "" : timing.median <= budget ? "within" : "over"} |`);
  return ["| Measure | Median | Fastest | Budget | |", "| --- | --- | --- | --- | --- |", ...lines].join("\n");
}
