import { expect, test } from "vitest";
import { parseDocument } from "@sidelit/scorro";
import { previewDocument } from "@sidelit/scorro/loader";
import { macText } from "../src/scorro/mac-text";
import { defaults } from "../src/scorro/preferences";

test("native projection uses UTF-16, inert text and original technical blocks", () => {
  const text = "# Hello\n\n🙂 **Strong** and [link](https://example.org) ![sky](secret.png)\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>ignored()</script>\n";
  const doc = parseDocument({ id: "test", revision: "1", text });
  const page = macText(doc, defaults);
  expect(page.text).toContain("Hello\n🙂 Strong and link sky\n| A | B |");
  expect(page.text).toContain("<script>ignored()</script>");
  expect(page.text).not.toContain("secret.png");
  expect(page.text).not.toContain("https:");
  expect(page.spans.slice(0, 6)).toEqual([0, 5, 4, 9, 6, 0]);
  expect(page.complete).toBe(true);
  expect(macText({ ...doc, partial: true }, defaults).complete).toBe(false);
  expect(doc.input.text).toBe(text);
});

test("the provisional screen withholds unfinished prose and unsupported prefixes", () => {
  const source = { id: "report", revision: "1", text: "# Report\n\nOpening paragraph.\n\n" + "More words ".repeat(4000) };
  const preview = previewDocument(source)!;
  expect(macText(preview, defaults)).toMatchObject({ complete: false, text: "Report\nOpening paragraph." });
  expect(previewDocument({ ...source, text: "# Short" })).toBeUndefined();
  expect(previewDocument({ ...source, text: "~~~\n" + source.text })).toBeUndefined();
});
