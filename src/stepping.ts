/**
 * Where Previous or Next goes. Nothing when there is nowhere to go, as the buttons say, so the keys do
 * the same. `least` is how many places make stepping worth offering: Find needs another match, but a
 * lone change is still somewhere to go to (an HTML page opens in Source there).
 */
export function stepIndex(index: number, delta: number, count: number, least = 2): number | undefined {
  if (count < least || count < 1) return undefined;
  return (index + delta + count) % count;
}
