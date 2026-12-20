// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { blockText, parseDocument } from "@sidelit/scorro";
import { createRenderer } from "@sidelit/scorro/render";
import { passageParts } from "../src/scorro/passage";

function render(text: string) {
  const doc = parseDocument({ id: "notes", revision: "1", text });
  const block = createRenderer(doc).renderBlock(0);
  const value = blockText(doc, 0);
  const parts = (start = 0, end = value.length) => passageParts(doc, { block: 0, start, end }, block);
  return { parts, block, value };
}

describe("Scorro passage highlights", () => {
  it("maps exact UTF-16 offsets across formatting without editing the block", () => {
    const { parts, block } = render("📖 A **short** note.");
    const before = block.innerHTML;
    expect(parts(3, 10).ranges.map(String)).toEqual(["A short"]);
    expect(block.innerHTML).toBe(before);
  });

  it("selects only the second identical formula and skips footnote numbers and hard breaks", () => {
    const { parts, value, block } = render("$x$ and $x$ [^a]  \n**before** `end`.\n\n[^a]: Later");
    expect(value).toBe("x and x \nbefore end.");
    const { ranges, formulas } = parts(6, value.length - 1);
    expect(formulas).toHaveLength(1);
    expect(formulas[0]).toBe(block.querySelectorAll(".scorro-math")[1]);
    expect(ranges.map(String).join("")).toBe(" before end");
    expect(ranges.every(range => !range.startContainer.parentElement?.closest(".katex, sup"))).toBe(true);
  });

  it("paints one whole display equation, never a partial run of glyphs", () => {
    const { parts, block } = render("$$\nx^2\n$$");
    expect(parts().ranges).toHaveLength(0);
    expect(parts().formulas[0]).toBe(block);
    expect(parts(0, 1)).toEqual({ ranges: [], formulas: [] });
  });

  it("accounts for paragraph separators with no corresponding DOM character", () => {
    const { value, parts } = render("> first\n>\n> second");
    expect(value).toBe("first\nsecond");
    expect(parts(6, 9).ranges.map(String)).toEqual(["sec"]);
  });

  it("rejects the entire passage on a stale formula or a mismatched block", () => {
    const { parts, block } = render("First $x$ then $y$");
    block.querySelectorAll<HTMLElement>(".scorro-math")[1].dataset.tex = "x";
    expect(parts()).toEqual({ ranges: [], formulas: [] });
    const plain = render("First");
    plain.block.dataset.block = "1";
    expect(plain.parts()).toEqual({ ranges: [], formulas: [] });
  });
});
