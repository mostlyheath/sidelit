/** Where Previous or Next goes. Nothing when there is no other place, as the buttons say, so the keys do the same. */
export function stepIndex(index: number, delta: number, count: number): number | undefined {
  if (count < 2) return undefined;
  return (index + delta + count) % count;
}
