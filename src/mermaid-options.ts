import type { RenderOptions } from 'pele';

// Pele draws in one synchronous call, so a slow diagram cannot be stopped once it starts. The limit is on the
// source, checked before drawing: its length, its edges, and how deeply its groups nest, which together kept the
// slowest diagram measured under about 100 ms in Chromium (docs/performance.md). Output size is checked after.
export const mermaidOptions: RenderOptions = {
  links: false, images: false, limit: 20_000, outputLimit: 1_000_000, maxEdges: 500,
};
// Edges between deeply nested groups were the slowest to lay out for their size.
export const MAX_GROUP_DEPTH = 8;
export const TOO_LARGE = 'This diagram is too large to draw.';

/** How deeply groups nest: `subgraph … end` and blocks in braces, such as composite states and namespaces. */
export function groupDepth(source: string): number {
  const open: string[] = [];
  let deepest = 0;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (/^(subgraph|block)(\s|:|$)/.test(line)) open.push('end');
    else if (line.endsWith('{') && !line.startsWith('%%')) open.push('}');
    else if (line === open.at(-1)) open.pop();
    deepest = Math.max(deepest, open.length);
  }
  return deepest;
}

/** Whether a diagram is past the limit, so its source is shown instead of a drawing. Pele checks its edges as it parses. */
export const tooLarge = (source: string) =>
  source.length > mermaidOptions.limit! || groupDepth(source) > MAX_GROUP_DEPTH;

export const pastLimit = (error: unknown) => (error as { code?: string } | null)?.code === 'limit';
