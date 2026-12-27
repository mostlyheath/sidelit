// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { staging } from "../bench/wasm-parser/stage";
import { parseDocument } from "../packages/engine/src/parse";
import { selectionAnchor } from "../packages/engine/src/render-anchor";

function parse(text: string) {
  return parseDocument({ id: "manual", revision: "1", text });
}

it("keeps detached blocks private until their exact frozen array is committed", () => {
  const doc = parse("## Same\n\n- Check `this`.");
  const other = parse(doc.input.text);
  const stage = staging(doc.input, new AbortController().signal);
  stage.prepare(doc.root.children);
  expect(stage.take({ ...doc, partial: true })).toBeUndefined();
  expect(stage.take(other)).toBeUndefined();
  const ready = stage.take(doc)!;
  expect(ready.size).toBe(2);
  for (const el of ready.values()) {
    expect(el.isConnected).toBe(false);
    expect(el.hasAttribute("data-anchor")).toBe(false);
    expect(selectionAnchor(el, doc)).toBeUndefined();
  }
  expect(stage.take(doc)).toBeUndefined();
});

it("drops speculative blocks on reset and abort, including an identical replacement", () => {
  const controller = new AbortController();
  const doc = parse("## Same");
  const pending = staging(doc.input, controller.signal);
  pending.prepare(doc.root.children);
  expect(pending.count).toBe(1);
  pending.reset();
  expect(pending.take(doc)).toBeUndefined();
  const replacement = parse(doc.input.text);
  pending.prepare(replacement.root.children);
  expect(pending.count).toBe(1);
  controller.abort();
  pending.prepare(replacement.root.children);
  expect(pending.count).toBe(0);
  expect(pending.take(replacement)).toBeUndefined();
});

it("leaves actions, references, graphics and large or deeply nested blocks for the committed renderer", () => {
  for (const text of ["[link](https://example.org)", "- ![figure](a.png)", "## [ref][late]\n\n[late]: x",
    "<script>ignored()</script>", "```mermaid\ngraph TD\n```", "$x$", "a".repeat(4097),
    Array.from({ length: 60 }, () => "- word").join("\n")]) {
    const doc = parse(text);
    const pending = staging(doc.input, new AbortController().signal);
    pending.prepare(doc.root.children);
    expect(pending.count).toBe(0);
  }
});
