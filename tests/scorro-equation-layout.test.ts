// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import DOMPurify from "dompurify";
import katex from "katex";
import { parseDocument } from "@sidelit/scorro";
import { createRenderer, selectionAnchor } from "@sidelit/scorro/render";

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function equations(values: string[]) {
  const text = values.map(tex => "$" + tex + "$").join("\r\n\r\n");
  return parseDocument({ id: "calibration", revision: "3", text });
}

it("typesets every new variable, reusing only private copies of matching sanitized layouts", () => {
  const terms = ["r_{ac}", "r_{ae}", "r_{ao}"];
  const doc = equations(terms);
  const renderer = createRenderer(doc);
  const sanitize = vi.spyOn(DOMPurify, "sanitize");
  const typeset = vi.spyOn(katex, "renderToString");
  const first = renderer.renderBlock(2);
  first.querySelector(".katex")!.textContent = "changed";
  first.querySelector(".scorro-math")!.classList.add("scorro-selected");
  const blocks = [renderer.renderBlock(0), renderer.renderBlock(1)];
  expect(typeset).toHaveBeenCalledTimes(3);
  expect(sanitize).toHaveBeenCalledOnce();
  for (const [i, block] of blocks.entries()) {
    expect(block.outerHTML).toBe(createRenderer(doc).renderBlock(i).outerHTML);
    expect(block.querySelector(".scorro-math")?.getAttribute("aria-label")).toBe(terms[i]);
  }
  expect(sanitize).toHaveBeenCalledTimes(3);

  const root = document.createElement("article");
  document.body.append(root);
  root.append(...blocks);
  const range = document.createRange();
  range.selectNodeContents(blocks[1].querySelector(".msupsub")!);
  document.getSelection()!.addRange(range);
  expect(selectionAnchor(root, doc)).toMatchObject({ quote: terms[1], revision: "3", source: "$" + terms[1] + "$" });
});

it("discards a template when decoding adds a letter token", () => {
  const renderer = createRenderer(equations(["a", "c"]));
  const sanitize = vi.spyOn(DOMPurify, "sanitize");
  vi.spyOn(katex, "renderToString").mockImplementation(tex =>
    '<span class="katex"><span>' + tex + '</span><span>&#120;</span></span>');
  expect(renderer.renderBlock(0).textContent).toBe("ax");
  expect(renderer.renderBlock(1).textContent).toBe("cx");
  expect(sanitize).toHaveBeenCalledTimes(2);
});

it("handles merged letter and number tokens without changing colors, metrics, escapes or blocked commands", () => {
  const doc = equations([
    "\\text{CD42}", "\\text{AB12}", "\\text{EF001}", "\\text{café}", "\\text{R&D}",
    "\\text{<b>A</b>}", "\\text{<b>B</b>}", "\\text{<script>C</script>}",
    "r_{ac}", "r_{bc}", "r_{az}", "r_{AA}", "\\bar{a}", "\\bar{f}", "\\sqrt{x}", "\\sqrt{j}",
    "\\color{red}{a}", "\\color{tan}{c}", "\\color{green}{q}",
    "\\href{https://example.org}{x}", "\\includegraphics{https://example.org/X}", "\\unknown{X}",
  ]);
  const renderer = createRenderer(doc);
  for (const i of doc.root.children.keys()) {
    const result = renderer.renderBlock(i);
    expect(result.outerHTML).toBe(createRenderer(doc).renderBlock(i).outerHTML);
    expect(result.querySelector("a,b,img,[src],[href],[onload],script")).toBeNull();
  }
});

it("keeps display styling and the expression limit separate from template reuse", () => {
  const doc = equations(["$r_{ac}$", ...Array(498).fill("a"), "r_{ac}", "r_{ae}"]);
  const renderer = createRenderer(doc);
  expect(renderer.renderBlock(0).querySelector(".katex-display")).not.toBeNull();
  expect(renderer.renderBlock(499).querySelector(".katex-display")).toBeNull();
  expect(renderer.renderBlock(499).querySelector(".katex")).not.toBeNull();
  expect(renderer.renderBlock(500).querySelector(".scorro-source")?.textContent).toBe("$r_{ae}$");
});
