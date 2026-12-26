import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { expect, it } from "vitest";
import { findMatches, parseDocument, plainText, type ScorroInput } from "@sidelit/scorro";
import { assemble, freezeTree, snapshot } from "../packages/engine/src/document";
import { parseTree } from "../packages/engine/src/parse";
import { frontmatter } from "../src/frontmatter";
import { markdownItParser } from "./competitive/pipelines";
import { LAST_REFERENCE, scorroReport } from "./scorro-report";

// The previous public API parsed and froze the whole tree on every call.
function whole(source: ScorroInput) {
  const input = snapshot(source);
  const root = parseTree(input.text);
  freezeTree(root);
  return assemble(input, root);
}

const chapters = Number(process.env.SCORRO_CHAPTERS ?? 80);
if (![80, 420, 1280].includes(chapters)) throw Error("Unknown report size");
const documents = [
  { id: "meridian", text: scorroReport(chapters), query: LAST_REFERENCE },
  { id: "protocol", text: readFileSync("docs/host-protocol.md", "utf8"), query: "Deliberately absent" },
  { id: "essay", text: Array.from({ length: 2000 }, (_, i) =>
    `On day ${i} the **morning light** reached the ridge before the crew arrived.\n\n`).join("") + "Final entry.", query: "Final entry" },
];

for (const { id, text, query } of documents) it(`compares synchronous parsing, Find and a full tree walk on ${id}`, async () => {
  const md = await markdownItParser();
  const source = { text, id, revision: "1" };
  function measure(parse: typeof parseDocument) {
    const start = performance.now();
    const doc = parse(source);
    const ready = performance.now();
    const result = findMatches(doc, query);
    const found = performance.now();
    // Force deferred mdast children as a consumer walking every node would.
    const text = plainText(doc.root);
    const end = performance.now();
    expect(result.matches).toHaveLength(1);
    expect(text).toContain(query);
    return { doc, result, ms: { parse: ready - start, find: found - ready, walk: end - found, total: end - start } };
  }
  // Markdown-it produces tokens, with no Scorro source map or Find pass.
  // Keep that clock separate and rotate all three positions after warmup.
  function tokens() {
    const start = performance.now();
    const result = md.parse(frontmatter(text).body, {});
    const elapsed = performance.now() - start;
    expect(result.some(token => token.content.includes(query))).toBe(true);
    return elapsed;
  }
  const samples: number[][] = [];
  const orders = ["012", "012", "210", "120", "021", "201", "102"];
  for (const [round, order] of orders.entries()) {
    let baseline!: ReturnType<typeof measure>, current!: ReturnType<typeof measure>, tokenMs!: number;
    for (const mode of order) {
      if (mode === "0") baseline = measure(whole);
      if (mode === "1") current = measure(parseDocument);
      if (mode === "2") tokenMs = tokens();
    }
    expect(isDeepStrictEqual(baseline.doc, current.doc)).toBe(true);
    expect(current.result).toStrictEqual(baseline.result);
    if (round) samples.push([baseline.ms.parse, current.ms.parse, tokenMs, baseline.ms.total, current.ms.total]);
    process.stdout.write(JSON.stringify({ sample: id, units: text.length, chapters: id === "meridian" ? chapters : undefined,
      round, warmup: !round, wholeMs: baseline.ms, syncMs: current.ms, markdownItTokenMs: tokenMs }) + "\n");
  }
  const medians = samples[0].map((_, i) => {
    const values = samples.map(row => row[i]).sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    return ((values[mid] + values[values.length - 1 - mid]) / 2).toFixed(2);
  });
  process.stdout.write("| Document | Whole parse | Scorro parse | markdown-it tokens | Whole total | Scorro total |\n" +
    "| --- | ---: | ---: | ---: | ---: | ---: |\n" +
    `| ${id} (ms) | ${medians.join(" | ")} |\n`);
});
