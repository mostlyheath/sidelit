import { expect, it } from "vitest";
import { findMatches, parseDocument, sourceRanges, updateDocument } from "@sidelit/scorro";
import { planEdit, simpleFragment } from "../packages/engine/src/incremental";

const input = (text: string, revision = "1") => ({ text, id: "response", revision });

it.each(["\n", "\r\n"])("keeps a stream of unfinished code searchable at EOF with %j", eol => {
  const start = "# Example" + eol + eol + "```ts" + eol;
  let doc = parseDocument(input(start));
  const title = doc.root.children[0];
  findMatches(doc, "東京");
  for (const [i, chunk] of ["const value", " = ['東京 😀'];", eol, eol, "    ```", eol,
    "[item]: foo", eol, "``", "`", eol, eol].entries()) {
    const next = input(doc.input.text + chunk, String(i + 2));
    const plan = planEdit(doc, next);
    expect(plan && "source" in plan && simpleFragment(doc, plan)?.root.children[0].type).toBe("code");
    doc = updateDocument(doc, next);
    expect(doc.root.children[0]).toBe(title);
    expect(doc).toEqual(parseDocument(next));
    expect(Object.isFrozen(doc.root.children[1].position!.end)).toBe(true);
    const hits = findMatches(doc, "東京").matches;
    expect(hits).toHaveLength(i ? 1 : 0);
    if (i) {
      const offset = next.text.indexOf("東京");
      expect(sourceRanges(doc, hits[0])).toEqual([{ start: offset, end: offset + 2 }]);
    }
  }
  const next = input(doc.input.text + "Outside the fence.", "last");
  const closed = updateDocument(doc, next);
  expect(closed.root.children[0]).toBe(title);
  expect(closed).toEqual(parseDocument(next));
});

it("agrees with a whole parse across marker lengths, partial closers, tabs and line endings", () => {
  const prefix = "# Start\n\n";
  const previous = parseDocument(input(prefix + "Prior paragraph."));
  for (const marker of ["~~~", "````"]) {
    for (const info of ["", " ts", "C++", "js title=x", "\ttext", "ts\u0000", "\uFEFF"]) {
      for (const tail of ["", "\r\n", "\n\n", "\na\r\nb\n", "\n\talpha\t", "\na\0b", "\n\uFEFFx\n",
        "\n\n" + marker, "\n" + marker[0].repeat(3) + "\nvalue", "\n   " + marker + "\t\r\n",
        "\n\t" + marker, "\n" + marker + " extra\n", "\na\u2028" + marker + "\n",
        "\na\r\n  " + marker.repeat(2) + "  \n\n", "\n" + marker + "\n\n# Next"]) {
        const next = input(prefix + marker + info + tail, "2");
        expect(updateDocument(previous, next), JSON.stringify(next.text)).toEqual(parseDocument(next));
      }
    }
  }
});

it.each(["~~~", "```ts\n    ```", "~~~~\n~~~", "```\n> ```", "~~~\n\t~~~"])(
  "does not let an open fence hide an unchanged suffix in %j", fence => {
    const old = "# Demo\n\nChange here\n\n## Tail\n\n[ref]: url";
    const previous = parseDocument(input(old));
    const next = input(old.replace("Change here", fence), "2");
    const updated = updateDocument(previous, next);
    expect(updated).toEqual(parseDocument(next));
    expect(updated.root.children[0]).not.toBe(previous.root.children[0]);
  });

it.each(["~~~mermaid\ngraph TD", "> ~~~ts\nx", "- ~~~\n  body", "~~~\n" + "a".repeat(8192)])(
  "keeps full parsing for unsupported stream %#", fence => {
    const previous = parseDocument(input("# Demo\n\nBefore."));
    const next = input("# Demo\n\n" + fence, "2");
    const updated = updateDocument(previous, next);
    expect(updated).toEqual(parseDocument(next));
    expect(updated.root.children[0]).not.toBe(previous.root.children[0]);
  });

it.each([["~~~js\nx", " = 3"], ["Last.\n\n", "New."], ["~~~js\nx\n~~~\n", "\nMore."]])(
  "reaches EOF after an earlier leaf edit has shifted %j", (last, chunk) => {
    const doc = parseDocument(input("\uFEFF# Title\n\nEarlier.\n\n" + last));
    const edited = updateDocument(doc, input(doc.input.text.replace("Earlier", "Earlier text"), "2"));
    const next = input(edited.input.text + chunk, "3");
    const updated = updateDocument(edited, next);
    expect(updated).toEqual(parseDocument(next));
    expect(updated.root.children[0]).toBe(doc.root.children[0]);
  });

it.each(["\n", "\r\n"])("keeps pure appends local across the ordinary fragment limit with %j", eol => {
  const prefix = "# Demo" + eol + eol;
  const marker = "~~~~";
  let doc = parseDocument(input(prefix + marker + "js" + eol + "x".repeat(8180)));
  const title = doc.root.children[0];
  findMatches(doc, "東京");
  for (const [i, chunk] of [eol + "😀[東京]", eol + "~~~", eol + " ".repeat(4) + marker,
    eol + "const tag = '<img>';", eol + "~~", "~~", eol].entries()) {
    const next = input(doc.input.text + chunk, String(i + 2));
    doc = updateDocument(doc, next);
    expect(doc).toEqual(parseDocument(next));
    expect(doc.root.children[0]).toBe(title);
    const [hit] = findMatches(doc, "東京").matches;
    const start = next.text.indexOf("東京");
    expect(sourceRanges(doc, hit)).toEqual([{ start, end: start + 2 }]);
  }
});

it("bounds larger appends and keeps other structural edits on the normal path", () => {
  const start = "# Demo\n\n";
  const old = "~~~js\n" + "x".repeat(24570);
  const doc = parseDocument(input(start + old));
  for (const [code, local] of [
    [old + "a".repeat(8192), true],
    [old + "a".repeat(8193), false],
    [old.replace("x", "z"), false],
    [old + "\n~~~\n\n## After", false],
    [old + "\n\0", false],
    [old + "\r", false],
  ] as const) {
    const next = input(start + code, "2");
    const updated = updateDocument(doc, next);
    expect(updated).toEqual(parseDocument(next));
    expect(updated.root.children[0] === doc.root.children[0]).toBe(local);
  }
  const full = parseDocument(input(start + old + "a".repeat(8192)));
  const overflow = input(full.input.text + "b", "2");
  expect(planEdit(full, overflow)).toBeUndefined();
  expect(updateDocument(full, overflow)).toEqual(parseDocument(overflow));
});
