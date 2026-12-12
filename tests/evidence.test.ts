import { describe, expect, it } from "vitest";
import { captureLines, markdownLines, matchEvidence } from "../src/evidence";
import { sourceSelection } from "../src/inspection";
import { why, type Facts } from "../src/availability";

const excerpt = { path: "/search.ts", line: 2, text: "  search();\n  return;" };
const file = "begin\n" + excerpt.text;

describe("Show me", () => {
  it("matches whole lines at the original place, with either line ending", () => {
    expect(matchEvidence(excerpt, file)).toEqual({ state: "Matches", line: 2 });
    expect(matchEvidence(excerpt, file.replaceAll("\n", "\r\n") + "\r\n")).toEqual({ state: "Matches", line: 2 });
    expect(matchEvidence(excerpt, file + " // different").state).toBe("Changed");
    expect(matchEvidence(excerpt, file.replace("  search", " search")).state).toBe("Changed");
  });
  it("moves only to a unique exact occurrence", () => {
    expect(matchEvidence(excerpt, excerpt.text)).toEqual({ state: "Moved", line: 1 });
    expect(matchEvidence(excerpt, "x\n\n" + file)).toEqual({ state: "Moved", line: 4 });
    expect(matchEvidence(excerpt, "")).toEqual({ state: "Changed", line: 2 });
    expect(matchEvidence(excerpt, file + "\n" + file).state).toBe("Changed");
    expect(matchEvidence({ ...excerpt, text: "a\na" }, "a\na\na").state).toBe("Changed");
  });
  it("distinguishes a closed tab from an unreadable file", () => {
    expect(matchEvidence(excerpt, undefined)).toEqual({ state: "Closed", line: 2 });
    expect(matchEvidence(excerpt, null).state).toBe("Changed");
  });
  it("takes whole lines even past a request's quote limit, stopping at column one", () => {
    const long = "a".repeat(2000);
    const text = "one\r\n  two\r\n" + long + "\r\nthree";
    const selection = sourceSelection(text, 7, text.indexOf("three"))!;
    expect(selection.truncated).toBe(true);
    expect(captureLines("a", text, selection.sourceLine!, selection.sourceEndLine!)).toEqual({ path: "a", line: 2, text: "  two\n" + long });
    expect(captureLines("a", "a".repeat(65537), 1, 1)).toBeUndefined();
  });
  it("maps Read across marks and frontmatter, leaving ambiguous quotes to Source", () => {
    const quote = { type: "text" as const, text: "one two", anchorText: "one two" };
    const source = "---\ntitle: one two\n---\n\n# Numbers\n\none **two**\n";
    expect(markdownLines(source, quote)).toEqual([7, 7]);
    expect(markdownLines(source + "\none two", quote)).toBeUndefined();
  });
  it("gives both actions a reason on another machine", () => {
    const facts = { doc: true, remote: "Arthur", format: "markdown", findable: true } as Facts;
    expect(why("show-me", facts)).toContain("Arthur");
    expect(why("use-evidence", { ...facts, pairing: true })).toContain("Arthur");
  });
});
