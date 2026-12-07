// `pnpm bench:browser`: how long the largest diagrams within the limit take to draw in a rich-editor code block,
// in headless Chromium. Not part of `pnpm test:browser`. src/mermaid-options.ts sets the limit.
import { DIAGRAMS, nestedGroups, nestedStates } from "../bench/diagrams";
import { MAX_GROUP_DEPTH, TOO_LARGE } from "../src/mermaid-options";
import { BASE, expect, test } from "./fixtures";

const LIMIT = 100;
const WIDE = 5;

test.use({ config: { ...BASE, open: [] } });

test("the largest diagrams within the limit draw within it, and one past it is not drawn", async ({ page }) => {
  test.slow();
  let run = 0;
  // Pele keeps the widths of text it has measured; each run names its nodes afresh, as a new diagram would.
  const fresh = (make: (name: string) => string) => [0, 1, 2].map(() => make(`d${++run}n`));
  const edges = 500 - MAX_GROUP_DEPTH;
  const cases = [
    ...Object.entries(DIAGRAMS).map(([kind, make]) => ({ kind: `${kind}, 499 statements`, sources: fresh((name) => make(499, name)) })),
    { kind: `subgraphs ${MAX_GROUP_DEPTH} deep, 500 edges`, sources: fresh((name) => nestedGroups(MAX_GROUP_DEPTH, edges, name)) },
    { kind: `states ${MAX_GROUP_DEPTH} deep, 500 transitions`, sources: fresh((name) => nestedStates(MAX_GROUP_DEPTH, edges, name)) },
    { kind: `subgraphs ${MAX_GROUP_DEPTH + 1} deep (past the limit)`, sources: fresh((name) => nestedGroups(MAX_GROUP_DEPTH + 1, edges, name)) },
  ];
  const rows = await page.evaluate(async (cases) => {
    const { renderMermaidBlock } = await import("/src/mermaid-block.ts" as string);
    const draw = (source: string) => new Promise<[number, string]>((resolve) => {
      const start = performance.now();
      renderMermaidBlock("mermaid", source, (svg: string | null) => resolve([performance.now() - start, svg ?? ""]));
    });
    await draw("flowchart LR\n A --> B");
    const out: { kind: string; times: number[]; drawn: string }[] = [];
    for (const { kind, sources } of cases) {
      const times: number[] = [];
      let drawn = "";
      for (const source of sources) { const [time, svg] = await draw(source); times.push(time); drawn = svg.startsWith("<svg") ? "drawn" : svg; }
      out.push({ kind, times, drawn });
    }
    return out;
  }, cases);
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[1];
  for (const { kind, times, drawn } of rows)
    console.log(`| ${kind} | ${median(times).toFixed(0)} ms | ${Math.min(...times).toFixed(0)} ms | ${drawn} |`);
  const within = rows.slice(0, -1), past = rows.at(-1)!;
  for (const row of within) expect(row.drawn, row.kind).toBe("drawn");
  expect(past.drawn).toBe(`<p role="status">${TOO_LARGE}</p>`);
  const slowest = Math.max(...within.map((row) => median(row.times)));
  console.log(`Slowest within the limit: ${slowest.toFixed(0)} ms (limit ${LIMIT} ms)`);
  expect(slowest).toBeLessThan(LIMIT * WIDE);
});
