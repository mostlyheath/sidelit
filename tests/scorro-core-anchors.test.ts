import { describe, expect, it } from "vitest";
import {
  blockText, createAnchor, findMatches, parseDocument, resolveAnchor, sourceRanges, type ScorroDocument,
} from "@sidelit/scorro";
import { FINDINGS, MOVED, REMOVED, REPEATED, scorroReport } from "../bench/scorro-report";

const parse = (text: string, revision = "1", id = "report") => parseDocument({ id, revision, text });

function capture(doc: ScorroDocument, term: string, pick = 0) {
  const match = findMatches(doc, term).matches[pick];
  if (!match) throw new Error("test passage absent");
  const result = createAnchor(doc, match);
  if (!result) throw new Error("test passage unlocatable");
  return result;
}

describe("Scorro passage coordinates", () => {
  it("keeps exact UTF-16 evidence when detaching an excerpt from its revision", () => {
    const heading = "Evidence 🌓 and e\u0301";
    const quote = "Stars \ud800 and 📡 over the ridge";
    const before = "Beginning of observation. ";
    const after = " End of observation.";
    const doc = parse("# " + heading + "\n\n" + before + quote + after);
    const anchor = capture(doc, quote);
    expect(anchor).toMatchObject({ path: [heading], quote, source: quote, before, after });
    expect(resolveAnchor(doc, anchor)).toEqual({ status: "unchanged", match: anchor.match });
  });

  it("skips invisible markup while mapping through escaped punctuation, entities and links", () => {
    const doc = parse("---\r\nkey: value\r\n---\r\n# One\r\n\r\n### Details\r\n\r\n😀 **X &amp; Y** in [A\\*B](secret) near &#x2606;.");
    const anchor = capture(doc, "& Y in A*B near ☆");
    expect(anchor.quote).toBe("& Y in A*B near ☆");
    expect(anchor.source).toBe("&amp; Y in A\\*B near &#x2606;");
    expect(anchor.path).toEqual(["One", "Details"]);
    expect(anchor.ranges.map(r => doc.input.text.slice(r.start, r.end))).toEqual([
      "&amp; Y", " in ", "A\\*B", " near &#x2606;",
    ]);
    expect(capture(doc, "☆").source).toBe("&#x2606;");
    expect(capture(doc, "*").source).toBe("\\*");
    expect(capture(parse("![sun](private-location)"), "sun").source).toBe("sun");
    expect(createAnchor(doc, { block: 2, start: 0, end: 1 })).toBeUndefined();
  });

  it("maps an entire equation as one unit and never creates a partial anchor", () => {
    const doc = parse("Inline $x_i$ here.\n\n$$\ny = x_i\n$$");
    expect(capture(doc, "x_i").source).toBe("$x_i$");
    expect(capture(doc, "y = x_i").source).toBe("$$\ny = x_i\n$$");
    expect(sourceRanges(doc, { block: 0, start: 7, end: 8 })).toBeUndefined();
    expect(createAnchor({ ...doc, partial: true }, { block: 0, start: 0, end: 6 })).toBeUndefined();
  });

  it("keeps annotations bounded and blank decorations out", () => {
    const doc = parse("x".repeat(5000));
    expect(createAnchor(doc, { block: 0, start: 0, end: 4097 })).toBeUndefined();
    expect(createAnchor(doc, { block: 0, start: -1, end: 1 })).toBeUndefined();
    expect(createAnchor(doc, { block: 0, start: 1, end: 5001 })).toBeUndefined();
    expect(createAnchor(doc, { block: 42, start: 5, end: 10 })).toBeUndefined();
    expect(createAnchor(doc, { block: 0, start: 100, end: 110 })?.before).toHaveLength(64);
  });

  it("refuses to capture hidden code fence metadata when the body has no unique source offset", () => {
    const doc = parse("~~~js title=private\njs\n~~~");
    expect(createAnchor(doc, { block: 0, start: 0, end: 2 })).toBeUndefined();
    expect(capture(parse("~~~js title=private\nlet x\n~~~"), "let x").source).toBe("let x");
  });
});

describe("Scorro revision matching", () => {
  it("keeps each end of an answer independent after editing the public fixture", () => {
    const original = parse(scorroReport(4)), revised = parse(scorroReport(4, true), "2");
    const moved = capture(original, MOVED);
    expect(resolveAnchor(original, moved)).toEqual({ status: "unchanged", match: moved.match });
    const location = resolveAnchor(revised, moved);
    expect(location.status).toBe("moved");
    if (location.status === "moved") expect(blockText(revised, location.match.block)).toBe(MOVED);
    expect(resolveAnchor(revised, capture(original, REPEATED))).toEqual({ status: "ambiguous" });
    expect(resolveAnchor(revised, capture(original, REMOVED))).toEqual({ status: "missing" });
    const edited = resolveAnchor(revised, capture(original, FINDINGS));
    expect(edited.status).toBe("modified");
    if (edited.status === "modified") expect(blockText(revised, edited.candidate.block)).toBe("The interval was 37 seconds.");
    expect(resolveAnchor(revised, capture(original, "73"))).toEqual({
      status: "modified", candidate: { block: 2, start: 17, end: 19 },
    });
  });

  it("accepts a verified duplicate only on the captured revision", () => {
    const doc = parse("echo\n\necho");
    const anchor = capture(doc, "echo", 1);
    expect(resolveAnchor(doc, anchor)).toEqual({ status: "unchanged", match: { block: 1, start: 0, end: 4 } });
    expect(resolveAnchor(parse(doc.input.text, "2"), anchor).status).toBe("ambiguous");
    expect(resolveAnchor(parse("echo", "2"), anchor).status).toBe("ambiguous");
    expect(resolveAnchor(parse("other text"), anchor).status).toBe("missing");
    expect(resolveAnchor(parse("echo", "1", "other"), anchor).status).toBe("unavailable");
    expect(resolveAnchor({ ...doc, partial: true }, anchor).status).toBe("unavailable");
    expect(resolveAnchor(undefined, anchor).status).toBe("unavailable");
  });

  it("does not auto-attach a matching fragment inside a changed claim", () => {
    const a = capture(parse("The batch was 123 samples."), "123");
    expect(resolveAnchor(parse("The batch was 1230 samples.", "2"), a).status).toBe("modified");
  });

  it("treats matching wording and an independently edited claim as ambiguous in either order", () => {
    const original = "The interval was 73 seconds.";
    const edited = "The interval was 37 seconds.";
    const anchor = capture(parse(original), "73");
    for (const text of [original + "\n\n" + edited, edited + "\n\n" + original, edited + " Another value is 73."]) {
      expect(resolveAnchor(parse(text, "2"), anchor)).toEqual({ status: "ambiguous" });
    }
    expect(resolveAnchor(parse(original, "2"), anchor).status).toBe("unchanged");
  });
});
