import { expect, it } from "vitest";
import {
  blockText, createAnchor, parseDocument, resolveAnchor, resolveAnchors, type Resolution,
} from "@sidelit/scorro";

const count = 512;
const samples = 9;
const claims = Array.from({ length: count }, (_, i) =>
  `The plate numbered ${10000 + i} recorded ${50000 + i} photons before dawn.`);
const filler = Array.from({ length: 6 }, (_, i) =>
  `Observation ${i + 1}. We rotated the frame to align the plates with the transit circle. ` +
  "An exposure taken shortly before sunrise shows the same pattern along the east edge.").join("\n\n");

const statuses = ["moved", "modified", "missing", "ambiguous"] as const;

function report(revised: boolean) {
  const sections = claims.map((claim, i) => {
    const paragraphs = [[claim], [claim.replace(String(50000 + i), String(70000 + i))], [], [claim, claim]];
    return [`## Plate ${i}`, ...(revised ? paragraphs[i % 4] : [claim]), filler].join("\n\n");
  });
  return parseDocument({ id: "plates", revision: revised ? "2" : "1",
    text: (revised ? sections.reverse() : sections).join("\n\n") });
}

function time(fn: () => Resolution[], expected: Resolution[]) {
  const times = Array.from({ length: samples }, () => {
    const start = performance.now();
    const result = fn();
    const elapsed = performance.now() - start;
    expect(result).toEqual(expected);
    return elapsed;
  }).sort((a, b) => a - b);
  return Number(times[Math.floor(samples / 2)].toFixed(2));
}

it("resolves 512 independent passages in a revised technical report", () => {
  const original = report(false), revised = report(true);
  const anchors = claims.map((claim, i) => {
    const block = i * 8 + 1, start = claim.indexOf(String(50000 + i));
    const anchor = createAnchor(original, { block, start, end: start + 5 });
    if (!anchor || anchor.quote !== String(50000 + i)) throw new Error("Invalid benchmark fixture");
    return anchor;
  });
  const single = () => anchors.map(anchor => resolveAnchor(revised, anchor));
  const batch = () => resolveAnchors(revised, anchors);
  const expected = single();
  expected.forEach((result, i) => {
    expect(result.status).toBe(statuses[i % 4]);
    if (result.status === "moved" || result.status === "modified") {
      const match = "match" in result ? result.match : result.candidate;
      const text = blockText(revised, match.block);
      expect(text.slice(match.start, match.end)).toBe(String((i % 4 ? 70000 : 50000) + i));
      expect(text).toContain(String(10000 + i));
    }
  });
  expect(batch()).toEqual(expected);
  process.stdout.write(JSON.stringify({ sample: "scorro-anchors",
    anchors: count, revisedCodeUnits: revised.input.text.length, blocks: revised.root.children.length,
    samples, independentMedianMs: time(single, expected), batchMedianMs: time(batch, expected),
  }) + "\n");
});
