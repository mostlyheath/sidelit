import { describe, expect, it } from "vitest";
import { scorroReport } from "../bench/scorro-report";
import { blockText, createAnchor, findMatches, parseDocument, sourceRanges, updateDocument } from "@sidelit/scorro";
import { isCompact, readingInput, snapshot } from "../packages/engine/src/document";
import { paragraphEdit } from "../packages/engine/src/incremental";
import { parseTree } from "../packages/engine/src/parse";

const input = (text: string, revision = "2") => ({ id: "draft", text, revision });

describe("incremental snapshots", () => {
  it.each(["\n", "\r\n"])("matches a whole parse with metadata, references and tables (%j)", eol => {
    const old = ["---\ntitle: draft\n---", "# Notes", "First **star** and [second][map].",
      "| Place |\n| --- |\n| 東京 |", "- One\n- Two", "[map]: map.md", "Tail."].join("\n\n").replaceAll("\n", eol);
    const original = parseDocument(input(old, "1"));
    expect(findMatches(original, "First").matches).toHaveLength(1);
    let previous = original;
    for (const [i, word] of ["New 😀", "Old 😀", "Another", "A", "First"].entries()) {
      const next = input(old.replace("First", word), String(i + 2));
      const doc = updateDocument(previous, next);
      expect(doc.root.children[0]).toBe(original.root.children[0]);
      expect(doc.headings).toBe(original.headings);
      expect(doc.root).toEqual(parseTree(next.text));
      expect(Object.isFrozen(doc.root.children[3].position?.end)).toBe(true);
      expect(readingInput(doc).prepared).toBe(doc);
      expect(blockText(doc, 1)).toBe(word + " star and second.");
      const [match] = findMatches(doc, "東京").matches;
      const start = next.text.indexOf("東京");
      expect(sourceRanges(doc, match)).toEqual([{ start, end: start + 2 }]);
      expect(createAnchor(doc, match)?.revision).toBe(next.revision);
      expect(findMatches(doc, "First").matches).toHaveLength(word === "First" ? 1 : 0);
      previous = doc;
    }
    expect(original.root).toEqual(parseTree(old));
    expect(blockText(original, 1)).toBe("First star and second.");
  });

  it("rebases compact blocks without expanding them or losing later link positions", () => {
    const old = scorroReport(32);
    const original = parseDocument(input(old, "1"));
    const next = input(old.replace("Exposure 11.1. The plates", "Exposure 11.1. Revised plates"));
    const doc = updateDocument(original, next);
    expect(doc.headings).toBe(original.headings);
    expect(doc.root.children.some(n => isCompact(n) && n.position!.start.offset! > next.text.indexOf("Revised"))).toBe(true);
    expect(findMatches(doc, "Revised").matches).toHaveLength(1);
    expect(doc.root).toEqual(parseTree(next.text));
    expect(original.root).toEqual(parseTree(old));
  });

  it.each([["Hello", "Hello there"], ["A sentence", "A"], ["Hello\n", "Hello world\n"],
    ["Alpha **one** tail", "Alpha **one** replacement"], ["Hello world", "Hallo world"]])(
    "handles end boundaries and equal-length changes in %j", (a, b) => {
      const first = parseDocument(input(a, "1"));
      const next = updateDocument(first, input(b));
      expect(next.headings).toBe(first.headings);
      expect(next.root).toEqual(parseTree(b));
    });

  it.each(["# New", "New\nline", "<tag>", "***", "New | title\n--- | ---", "New &amp; old",
    "New https://example.org", "New **word**", "New [ref]", "[ref]: new.md", "New $x$", "New \\*"])(
    "falls back on grammar changes including %j", replacement => {
      const first = parseDocument(input("Before\n\nOld\n\n[ref]: old.md", "1"));
      const next = input(first.input.text.replace("Old", replacement));
      expect(paragraphEdit(first, snapshot(next))).toBeUndefined();
      expect(updateDocument(first, next)).toEqual(parseDocument(next));
    });

  it("keeps offsets exact across edits in different blocks without walking intermediate roots", () => {
    const parts = ["Simple.", "A **word** here.", "The *other* text.", "Go [there][map].", "[map]: link.md"];
    const initial = parseDocument(input(parts.join("\n\n"), "0"));
    let current = initial;
    for (let i = 1; i <= 60; i++) {
      const index = (i * 3) % 4;
      parts[index] = parts[index].replace(/^[a-z]+/i, "Word" + "s".repeat(i % 7));
      const next = input(parts.join("\n\n"), String(i));
      current = updateDocument(current, next);
      expect(current.headings).toBe(initial.headings);
      expect(findMatches(current, "there").matches[0].block).toBe(3);
      if (i % 10 === 0) {
        expect(current.root).toEqual(parseTree(next.text));
        expect(current.root.children[4]).toBe(current.root.children[4]);
      }
    }
  });

  it("checks the entire suffix, document identity and provenance", () => {
    const first = parseDocument(input("One\n\nTwo\n\nThree", "1"));
    const next = input("Longer\n\nTwo\n\nChanged");
    expect(paragraphEdit(first, snapshot(next))).toBeUndefined();
    expect(updateDocument(first, next)).toEqual(parseDocument(next));
    expect(updateDocument(first, first.input)).toBe(first);
    expect(() => updateDocument(first, input("Changed", "1"))).toThrow(/revision/);
    expect(() => updateDocument({ ...first }, next)).toThrow(/complete document/);
    expect(updateDocument(first, { ...next, id: "other" }).headings).not.toBe(first.headings);
  });
});
