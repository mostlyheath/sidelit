/** The shortest of a few runs, in milliseconds. A bound on one run fails when the machine is busy at that moment; a
 * bound on the fastest of several fails only when the work itself is slow, which is what such a test is for. */
export function fastest(run: () => void, runs = 5): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}
