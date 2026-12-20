import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parser, sourceReason } from "../src/fidelity";
import { scorroReport } from "./scorro-report";

// Use the parser directly. A repeated parse through parseMarkdown would time a cache hit.
it("records the legacy Read gate and whole-file parser baseline separately", () => {
  const local = process.env.SCORRO_REPORT;
  const text = local ? readFileSync(local, "utf8") : scorroReport();
  const before = performance.now();
  const reason = sourceReason(text);
  const gateMs = performance.now() - before;
  const runs: number[] = [];
  let blocks = 0;
  for (let i = 0; i < 4; i++) {
    const start = performance.now();
    blocks = parser.parse(text).children.length;
    runs.push(Math.round(performance.now() - start));
  }
  const [first, ...warm] = runs;
  warm.sort((a, b) => a - b);
  process.stdout.write(JSON.stringify({ sample: local ? "local" : "fixture", units: text.length, blocks,
    fallback: !!reason, gateMs: +gateMs.toFixed(2), firstMs: first,
    warmMedianMs: warm[1], warmRangeMs: [warm[0], warm[2]] }) + "\n");
  expect(blocks).toBeGreaterThan(0);
});
