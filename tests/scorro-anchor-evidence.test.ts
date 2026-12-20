import { describe, expect, it } from "vitest";
import {
  SCORRO_LIMIT, blockText, createAnchor, findMatches, inspectAnchor, parseDocument, readAnchor,
  resolveAnchor, resolveAnchors, sourceRanges, type ScorroAnchor, type ScorroDocument,
} from "@sidelit/scorro";

const parse = (text: string, revision = "1", id = "report") => parseDocument({ text, id, revision });
function capture(doc: ScorroDocument, term: string): ScorroAnchor {
  const match = findMatches(doc, term).matches[0];
  const a = match && createAnchor(doc, match);
  if (!a) throw new Error("Missing test anchor");
  return a;
}

describe("Stored Scorro evidence", () => {
  const doc = parse("# A\n\nThe **correct** solution is &amp;.");
  const a = capture(doc, "correct solution is &");

  it("reads v1 records into independent frozen snapshots while ignoring unknown fields", () => {
    const stored = JSON.parse(JSON.stringify(a));
    stored.extension = 5;
    stored.match.private = 42;
    stored.ranges[0].private = true;
    const decoded = readAnchor(stored);
    if (decoded.status !== "ok") throw new Error("Failed to decode valid record");
    expect(decoded.anchor).toEqual(a);
    for (const v of [decoded.anchor, decoded.anchor.match, decoded.anchor.path,
      decoded.anchor.ranges, ...decoded.anchor.ranges]) expect(Object.isFrozen(v)).toBe(true);
    stored.ranges[0].start++;
    expect(decoded.anchor).toEqual(a);
    expect(stored.extension).toBe(5);
    expect(resolveAnchor(doc, decoded.anchor)).toEqual({ status: "unchanged", match: a.match });
  });

  it("reports newer records without interpreting their evidence", () => {
    expect(readAnchor({ version: 2 })).toEqual({ status: "unsupported", version: 2 });
    expect(resolveAnchor(doc, { ...a, version: 2 } as unknown as ScorroAnchor)).toEqual({ status: "unsupported" });
  });

  it("refuses malformed or oversized records before matching", () => {
    const defects = [
      { id: "" }, { revision: " " }, { kind: "" }, { id: "x".repeat(4097) }, { repeated: "false" },
      { path: new Array(1) }, { path: ["x".repeat(161)] }, { path: Array(7).fill("x") },
      { quote: "" }, { quote: "x".repeat(4097) }, { source: "x".repeat(8193) },
      { before: "1234567" }, { before: "" }, { after: "x".repeat(65) }, { source: "" },
      { match: undefined }, { match: { ...a.match, start: -1 } }, { match: { ...a.match, block: 1.2 } },
      { match: { ...a.match, end: a.match.end + 1 } }, { ranges: [...a.ranges].reverse() }, { ranges: null },
      { ranges: [null] }, { ranges: new Array(257) }, { ranges: [{ start: 0, end: SCORRO_LIMIT + 1 }] },
    ];
    for (const value of [null, {}, { version: 0 }, ...defects.map(d => ({ ...a, ...d }))]) {
      expect(readAnchor(value)).toEqual({ status: "invalid" });
      expect(inspectAnchor(doc, value as ScorroAnchor)).toEqual({
        resolution: { status: "missing" }, reasons: ["invalid"], candidates: [],
      });
    }
    expect(createAnchor(parse(doc.input.text, ""), a.match)).toBeUndefined();
    expect(createAnchor(parse(doc.input.text, "1", ""), a.match)).toBeUndefined();
    expect(sourceRanges(doc, { block: 1.2, start: 0, end: 3 })).toBeUndefined();
  });

  it("requires all captured evidence on the same revision, including original source offsets", () => {
    for (const value of [{ ...a, path: ["B"] }, { ...a, kind: "code" }, { ...a, after: "!" },
      { ...a, ranges: a.ranges.map(r => ({ start: r.start + 1, end: r.end + 1 })) }]) {
      expect(resolveAnchor(doc, value)).toEqual({ status: "missing" });
    }
    expect(inspectAnchor(parse(doc.input.text, "2", "elsewhere"), a).reasons).toEqual(["document"]);
    expect(inspectAnchor({ ...doc, partial: true }, a).reasons).toEqual(["partial"]);
  });

  it("clips both ends of UTF-16 context and heading titles on character boundaries", () => {
    const around = "u".repeat(63);
    const doc = parse(`# ${"s".repeat(159)}😀\r\n\r\n😀${around}⚛️${around}😀`);
    const a = capture(doc, "⚛️");
    expect(a.before).toBe(around);
    expect(a.after).toBe(around);
    expect(a.path).toEqual(["s".repeat(159)]);
    const revised = parse("Intro\r\n\r\n" + doc.input.text, "2");
    expect(resolveAnchor(revised, a)).toEqual({ status: "moved", match: { ...a.match, block: 2 } });
  });
});

describe("Scorro review decisions", () => {
  it("distinguishes a heading rename from a reordered section and changed local evidence", () => {
    const a = capture(parse("# A\n\n### 1\n\nThe rate was 12.\n\n# B\n\nEnd."), "12");
    const renamed = inspectAnchor(parse("# A\n\n### 2\n\nThe rate was 12.", "2"), a);
    expect(renamed.resolution.status).toBe("modified");
    expect(renamed.reasons).toEqual(["heading"]);
    const reordered = parse("# B\n\nEnd.\n\n# A\n\n### 1\n\nThe rate was 12.", "2");
    expect(resolveAnchor(reordered, a).status).toBe("moved");
    const changed = inspectAnchor(parse("# A\n\n### 1\n\nThe rate fell to 1&#50;.", "2"), a);
    expect(changed.resolution.status).toBe("modified");
    expect(changed.reasons).toContain("source");
    expect(changed.reasons).toContain("context");
  });

  it("offers the complete changed number and complete formula with verified source coordinates", () => {
    for (const [before, after, term, revised] of [
      ["The batch was 123 samples.", "The batch was 1230 samples.", "123", "1230"],
      ["The final count was 12", "The final count was 13", "The final count was 12", "The final count was 13"],
      ["Now $x=2$.", "Now $x=3$.", "x=2", "x=3"],
      ["$$\nx=2\n$$", "$$\nx=30\n$$", "x=2", "x=30"],
    ]) {
      const doc = parse(after, "2");
      const inspected = inspectAnchor(doc, capture(parse(before), term));
      expect(inspected.resolution.status).toBe("modified");
      expect(inspected.reasons).toContain("quote");
      const [m] = inspected.candidates;
      expect(blockText(doc, m.block).slice(m.start, m.end)).toBe(revised);
      expect(sourceRanges(doc, m)).toBeDefined();
    }
    const partial = inspectAnchor(parse("Value $x_i+1$.", "2"), capture(parse("Value $x_i$."), "x_i"));
    expect(partial.resolution.status).toBe("modified");
    expect(partial.candidates[0]).toEqual({ block: 0, start: 6, end: 11 });
    const invalid = inspectAnchor(parse("Input $x_i+1$.", "2"), capture(parse("x_i"), "x_i"));
    expect(invalid.candidates).toEqual([]);
    expect(invalid.reasons).toEqual(["unmapped"]);
  });

  it("preserves ambiguity for overlapping quotes, multiple edits and edited surviving duplicates", () => {
    const overlap = inspectAnchor(parse("aaaa", "2"), capture(parse("aaa"), "aaa"));
    expect(overlap.resolution.status).toBe("ambiguous");
    expect(overlap.candidates.map(c => c.start)).toEqual([0, 1]);
    const line = "The batch was 123 samples.";
    const two = parse("The batch was 456 samples. The batch was 789 samples.", "2");
    const edits = inspectAnchor(two, capture(parse(line), "123"));
    expect(edits.resolution.status).toBe("ambiguous");
    expect(edits.candidates.map(m => blockText(two, m.block).slice(m.start, m.end))).toEqual(["456", "789"]);
    const duplicate = capture(parse(line + "\n\n" + line), "123");
    expect(inspectAnchor(parse("The batch was 456 samples.", "2"), duplicate).reasons).toEqual(["repeated"]);
    expect(inspectAnchor(parse(Array(100).fill(line).join("\n\n"), "2"), duplicate).candidates).toHaveLength(2);
  });

  it("preserves single-resolution decisions across mixed batches, suffixes, overlaps and chunk boundaries", () => {
    const doc = parse("first\n\n🦊ababa\n\nThe weight was 42 grams.\n\n$$\nx=2\n$$\n\nend");
    const revised = parse("first\n\n🦊ababa\n\nThe weight was 41 grams.\n\n$$\nx=3\n$$\n\nend\n\nend", "2");
    const entries = ["a", "b", "aba", "🦊", "🦊ababa", "ba", "bab", "42", "x=2", "end", "first"].map(t => capture(doc, t));
    entries.push(capture(revised, "first"), capture(parse("x", "2", "another"), "x"), capture(parse("none"), "none"));
    const many = Array.from({ length: 1050 }, (_, i) => entries[i % entries.length]);
    expect(resolveAnchors(revised, many)).toEqual(many.map(a => resolveAnchor(revised, a)));
    expect(resolveAnchors(undefined, entries)).toEqual(entries.map(a => resolveAnchor(undefined, a)));
    expect(resolveAnchors(revised, [])).toEqual([]);
  });
});
