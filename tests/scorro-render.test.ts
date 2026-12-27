// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import katex from "katex";
import DOMPurify from "dompurify";
import { parseDocument } from "@sidelit/scorro";
import { createRenderer, imageSource, installMathSelection, selectionAnchor, type RendererOptions } from "@sidelit/scorro/render";

function page(text: string, options?: RendererOptions) {
  const doc = parseDocument({ id: "report", revision: "1", text });
  const renderer = createRenderer(doc, options);
  const root = document.createElement("article");
  document.body.append(root);
  doc.root.children.forEach((_, i) => root.append(renderer.renderBlock(i)));
  return { doc, root, renderer };
}

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

describe("Scorro semantic rendering", () => {
  it("draws headings, blockquotes, breaks, GFM tasks, aligned cells, lists and literal code", () => {
    const text = [
      "# Design", "", "> **Strong** *intro* ~~cut~~  ", "> continued", "",
      "- [x] ready", "- [ ] pending", "", "3. First", "", "***", "",
      "| Tool | ms |", "|:---|---:|", "| `read` | 70 |", "",
      "```js", "console.log('<b>raw</b>')", "```",
    ].join("\n");
    const { doc, root, renderer } = page(text);
    expect(root.childElementCount).toBe(doc.root.children.length);
    expect(root.querySelector("h1")?.dataset).toMatchObject({ anchor: "design", block: "0" });
    expect(root.querySelector("blockquote strong")?.textContent).toBe("Strong");
    expect(root.querySelector("blockquote em")?.textContent).toBe("intro");
    expect(root.querySelector("blockquote del")?.textContent).toBe("cut");
    expect(root.querySelector("blockquote br")).not.toBeNull();
    expect([...root.querySelectorAll("input")].map(el => [el.disabled, el.checked])).toEqual([[true, true], [true, false]]);
    expect(root.querySelector("ol")?.start).toBe(3);
    expect(root.querySelector("hr")).not.toBeNull();
    expect(root.querySelectorAll("th[scope=col]")).toHaveLength(2);
    expect(root.querySelector("td code")?.textContent).toBe("read");
    expect(root.querySelector<HTMLElement>("td:last-child")?.style.textAlign).toBe("right");
    expect(root.querySelector("pre code")?.textContent).toBe("console.log('<b>raw</b>')");
    expect(root.querySelector("b")).toBeNull();
    expect(() => renderer.renderBlock(999)).toThrow(RangeError);
    expect(doc.input.text).toBe(text);
  });

  it("resolves forward references independently of paint order and avoids globally visible ids", () => {
    const text = "# Résumé\n\n# Résumé\n\n[Paper][ref] and [^b] or [^a] or [^b].\n\n[^a]: One\n\n[^b]: Two\n\n[ref]: https://example.org/paper";
    const onLink = vi.fn();
    const { renderer, root } = page(text, { onLink });
    expect(renderer.targetBlock("#R%C3%A9sum%C3%A9-1")).toBe(1);
    expect(renderer.targetBlock("résumé")).toBe(0);
    expect(renderer.targetBlock("#absent")).toBeUndefined();
    expect(root.querySelector("[id],[href],[src]")).toBeNull();
    const [paper, b, a, again] = root.querySelectorAll("a");
    expect(onLink).not.toHaveBeenCalled();
    paper.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(onLink).toHaveBeenCalledWith("https://example.org/paper", paper);
    expect([b, a, again].map(el => el.textContent)).toEqual(["1", "2", "1"]);
    b.click();
    const target = renderer.targetBlock(onLink.mock.calls[1][0]);
    expect(renderer.renderBlock(target!).textContent).toContain("Two");
    expect(renderer.renderBlock(2).querySelector("sup")?.textContent).toBe("1");
  });

  it("delegates links once per container and trusts only the original activated element", () => {
    const container = document.createElement("article");
    document.body.append(container);
    const onLink = vi.fn(), listeners = vi.spyOn(container, "addEventListener");
    const text = "[**Read**][r] ".repeat(1000) + "[^n]\n\n[r]: https://private.invalid/1\n\n[^n]: Evidence";
    const doc = parseDocument({ id: "report", revision: "1", text });
    const renderer = createRenderer(doc, { container, onLink });
    container.append(renderer.renderBlock(0));
    expect(listeners.mock.calls.map(([event]) => event)).toEqual(["click", "keydown"]);
    expect(container.querySelectorAll("a")).toHaveLength(1001);
    const a = container.querySelector("a")!;
    expect(a.onclick).toBeNull();
    expect(a.onkeydown).toBeNull();
    expect(a.outerHTML).not.toContain("private.invalid");
    const fake = a.cloneNode(true) as HTMLElement;
    container.append(fake);
    fake.click();
    a.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", repeat: true }));
    a.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }));
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 2 }));
    expect(onLink).not.toHaveBeenCalled();
    a.title = "https://different.invalid/";
    a.querySelector("strong")!.click();
    expect(onLink).toHaveBeenCalledWith("https://private.invalid/1", a);
    const footnote = container.querySelector("sup a")!;
    footnote.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    expect(onLink).toHaveBeenCalledWith("#fn-n", footnote);
    expect(onLink).toHaveBeenCalledTimes(2);
  });

  it("keeps repeated destinations independent across host edits, unsafe links and cancellation", () => {
    const text = '[A](notes.md "First")\n\n[B](notes.md) [C](javascript:bad) [D](notes.md "Last")';
    const doc = parseDocument({ id: "report", revision: "1", text });
    const onLink = vi.fn(), controller = new AbortController();
    const renderer = createRenderer(doc, { onLink, signal: controller.signal });
    const original = renderer.renderBlock(0).querySelector("a")!;
    original.title = "Changed";
    original.tabIndex = -1;
    original.setAttribute("role", "button");
    original.textContent = "Edited";
    const next = renderer.renderBlock(1);
    expect(next.textContent).toBe("B C D");
    const links = [...next.querySelectorAll("a")];
    expect(links.map(a => [a.textContent, a.title, a.getAttribute("role"), a.tabIndex])).toEqual([
      ["B", "", "link", 0], ["D", "Last", "link", 0],
    ]);
    expect(next.querySelector("[href]")).toBeNull();
    links[1].click();
    expect(onLink).toHaveBeenCalledWith("notes.md", links[1]);
    controller.abort();
    links[0].click();
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(renderer.renderBlock(1).querySelector("a")).toBeNull();
  });

  it("keeps nested readers independent, replaces old listeners and revokes aborted links", () => {
    const outer = document.createElement("article"), inner = document.createElement("article");
    document.body.append(outer);
    const old = vi.fn(), current = vi.fn(), nested = vi.fn();
    const first = new AbortController(), next = new AbortController();
    const doc = parseDocument({ id: "report", revision: "1", text: "[Go](report.md)" });
    const oldBlock = createRenderer(doc, { container: outer, signal: first.signal, onLink: old }).renderBlock(0);
    outer.append(oldBlock);
    const block = createRenderer(doc, { container: outer, signal: next.signal, onLink: current }).renderBlock(0);
    outer.append(block);
    first.abort();
    oldBlock.querySelector("a")!.click();
    expect(old).not.toHaveBeenCalled();
    const link = block.querySelector("a")!;
    link.append(inner);
    inner.append(createRenderer(doc, { container: inner, onLink: nested }).renderBlock(0));
    inner.click();
    inner.querySelector("a")!.click();
    expect(nested).toHaveBeenCalledOnce();
    expect(current).not.toHaveBeenCalled();
    link.click();
    expect(current).toHaveBeenCalledOnce();
    next.abort();
    link.click();
    expect(current).toHaveBeenCalledOnce();
  });

  it("typesets repeated inline equations once without sharing live DOM or display styling", () => {
    const render = vi.spyOn(katex, "renderToString");
    try {
      const doc = parseDocument({ id: "report", revision: "1", text: "$x_i$\n\n$x_i$\n\n$$x_i$$" });
      const renderer = createRenderer(doc);
      const first = renderer.renderBlock(1).querySelector(".scorro-math")!;
      first.classList.add("scorro-selected");
      first.textContent = "changed";
      const second = renderer.renderBlock(0).querySelector(".scorro-math")!;
      expect(second.classList.contains("scorro-selected")).toBe(false);
      expect(second.querySelector(".katex")).not.toBeNull();
      expect(second.querySelector(".katex-display")).toBeNull();
      expect(renderer.renderBlock(2).querySelector(".katex-display")).not.toBeNull();
      expect(render).toHaveBeenCalledTimes(2);
    } finally { render.mockRestore(); }
  });

  it("reuses only sanitized numeric glyph layouts, preserving exact text, attributes and private copies", () => {
    const values = ["x_{1}", "x_{22}", "x_{007}", "x_{91}"];
    const doc = parseDocument({ id: "report", revision: "1", text: values.map(v => "$" + v + "$").join("\n\n") });
    const renderer = createRenderer(doc);
    const sanitize = vi.spyOn(DOMPurify, "sanitize");
    try {
      const first = renderer.renderBlock(0);
      first.querySelector(".katex")!.textContent = "modified";
      const results = values.slice(1).map((_, i) => renderer.renderBlock(i + 1));
      expect(sanitize).toHaveBeenCalledOnce();
      for (const [i, result] of results.entries()) {
        const tex = values[i + 1];
        const formula = result.querySelector<HTMLElement>(".scorro-math")!;
        const standalone = createRenderer(doc).renderBlock(i + 1);
        expect(formula.dataset.tex).toBe(tex);
        expect(formula.getAttribute("aria-label")).toBe(tex);
        expect(result.outerHTML).toBe(standalone.outerHTML);
      }
      expect(sanitize).toHaveBeenCalledTimes(values.length);
    } finally { sanitize.mockRestore(); }
  });

  it("preserves changed KaTeX styles, operators and literal markup across numeric variants", () => {
    const math = [
      "x^{3}", "x_{3}", "x_{4}", "\\frac{22}{333}", "\\frac{1}{2}",
      "\\rule{1em}{1em}", "\\rule{2em}{1em}", "\\text{001}", "\\text{7}",
      "\\text{<b>1</b>}", "\\text{<b>2</b>}", "\\includegraphics{https://example.org/2}",
      "\\sqrt{20}", "\\sqrt{42}", "\\color{red}{6}", "\\color{blue}{3}",
    ];
    const doc = parseDocument({ id: "report", revision: "1", text: math.map(v => "$" + v + "$").join("\n\n") });
    const shared = createRenderer(doc);
    for (const i of doc.root.children.keys()) {
      const result = shared.renderBlock(i);
      expect(result.outerHTML).toBe(createRenderer(doc).renderBlock(i).outerHTML);
      expect(result.querySelector("img,[href],[src],b,script")).toBeNull();
    }
  });

  it("keeps authored HTML, images and unsafe schemes inert, including references and decoded controls", () => {
    const onLink = vi.fn();
    const { root } = page([
      '<iframe src="file:///x"></iframe>', '',
      '![sample](https://example.org/x.png) <script>never()</script> [a](javascript:alert) [b][ref]',
      '[c](data:text/plain,yes) [d](java&#x09;script:x) [e](file:///tmp/test) [f](//example.org) [g](https://example.org)', '',
      '[ref]: vbscript:bad',
    ].join("\n"), { onLink });
    expect(root.querySelector("iframe,img,script,[src],[href],[onload]")).toBeNull();
    expect(root.textContent).toContain('<iframe src="file:///x">');
    expect(root.querySelector(".scorro-image")?.textContent).toBe("sample");
    expect(root.querySelectorAll("a")).toHaveLength(1);
    root.querySelector("a")!.click();
    expect(onLink).toHaveBeenCalledWith("https://example.org", expect.anything());
  });
});

describe("Scorro generated drawings", () => {
  function copy(root: HTMLElement) {
    const event = new Event("copy", { cancelable: true, bubbles: true });
    const setData = vi.fn();
    Object.defineProperty(event, "clipboardData", { value: { setData } });
    root.dispatchEvent(event);
    return setData;
  }

  it("excludes a collapsed sizing row from copy and reveals the actual row in order", () => {
    const text = "Read $x$.\n\n| ID | Detail |\n|---|---|\n" + "| East | Ready |\n".repeat(790);
    const view = document.createElement("article");
    document.body.append(view);
    const renderer = createRenderer(parseDocument({ id: "trial", revision: "1", text: text + "| End | **Done** |" }));
    let next!: () => boolean;
    view.append(renderer.renderBlock(0), renderer.renderBlock(1, fn => { next = fn; }));
    const last = view.querySelector<HTMLTableRowElement>("tr[inert]")!;
    expect(last.style.visibility).toBe("collapse");
    const uninstall = installMathSelection(view);
    try {
      document.getSelection()!.selectAllChildren(view);
      expect(copy(view).mock.calls[0][1]).not.toContain("Done");
      expect(next()).toBe(true);
      expect(next()).toBe(false);
      expect(view.querySelector("tbody tr:last-child")).toBe(last);
      expect(view.querySelector("[inert]")).toBeNull();
      expect(view.querySelectorAll("tbody tr")).toHaveLength(791);
      document.getSelection()!.selectAllChildren(view);
      expect(copy(view).mock.calls[0][1]).toMatch(/Ready\nEnd\tDone$/);
    } finally { uninstall(); }

    const links = createRenderer(parseDocument({ id: "trial", revision: "2", text: text + "| End | [link](/file) |" }),
      { onLink: vi.fn() }).renderBlock(1, fn => { next = fn; });
    expect(links.querySelector("a,[inert]")).toBeNull();
    while (next()) { /* finish the table */ }
    expect(links.querySelector("a")?.textContent).toBe("link");
  });

  it("draws bounded equations and keeps unsupported operations visible without granting access", () => {
    const { root } = page(String.raw`Cost $500. Use $x_i$.

$$
y = \sum_{i \in S} w_i E_i(x)
$$

$\includegraphics{https://example.org/x}$

$\noSuchCommand{a}$`);
    expect(root.querySelector("p")?.textContent).toContain("$500");
    expect(root.querySelector(".scorro-math")?.getAttribute("data-tex")).toBe("x_i");
    expect(root.querySelector(".scorro-display .katex")).not.toBeNull();
    expect(root.querySelector("img,[src],a,[href],style,script")).toBeNull();
    expect(root.textContent).toContain("\\noSuchCommand");
  });

  it("keeps diagrams with deep groups as source and sanitizes successful SVG", async () => {
    const { root } = page("```mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n```\n\n```mermaid\n" +
      "subgraph x\n".repeat(9) + "end\n".repeat(9) + "```");
    expect(root.querySelector("figure:last-child")?.textContent).toContain("too large");
    await vi.waitFor(() => expect(root.querySelector("figure svg")).not.toBeNull());
    expect(root.querySelector("figure svg")?.textContent).toContain("Alpha");
    expect(root.querySelector("details pre")?.textContent).toContain("-->");
    expect(root.querySelector("[href],[src],script,foreignObject")).toBeNull();
  });

  it("paints an entire equation and copies TeX from a partial glyph selection only in its own page", () => {
    const { root } = page("For $x_i$, see above.\n\n$$y$$\n\n|x|y|\n|---|---|\n|1|2|");
    const formula = root.querySelector(".scorro-math")!;
    const uninstall = installMathSelection(root);
    const range = document.createRange();
    range.selectNodeContents(formula.querySelector(".mord")!);
    document.getSelection()!.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    expect(formula.classList.contains("scorro-selected")).toBe(true);
    expect(copy(root)).toHaveBeenCalledWith("text/plain", "x_i");
    document.getSelection()!.removeAllRanges();
    range.selectNodeContents(root.querySelector("p")!);
    document.getSelection()!.addRange(range);
    expect(copy(root)).toHaveBeenCalledWith("text/plain", "For $x_i$, see above.");
    document.getSelection()!.removeAllRanges();
    range.selectNode(root.querySelector(".scorro-display")!);
    document.getSelection()!.addRange(range);
    expect(copy(root)).toHaveBeenCalledWith("text/plain", "y");
    document.getSelection()!.removeAllRanges();
    range.selectNodeContents(root);
    document.getSelection()!.addRange(range);
    expect(copy(root)).toHaveBeenCalledWith("text/plain", "For $x_i$, see above.\n$$y$$\nx\ty\n1\t2");
    uninstall();
    expect(formula.classList.contains("scorro-selected")).toBe(false);
    expect(copy(root)).not.toHaveBeenCalled();
  });

  it("keeps line breaks when copying math across layout groups", () => {
    const { root } = page("First $x$.\n\nNext.\n\nLast $y$.");
    const [first, second, third] = [...root.children];
    const left = document.createElement("div"), right = document.createElement("div");
    left.append(first, second);
    right.append(third);
    root.append(left, right);
    const uninstall = installMathSelection(root);
    try {
      document.getSelection()!.selectAllChildren(root);
      expect(copy(root)).toHaveBeenCalledWith("text/plain", "First $x$.\nNext.\nLast $y$.");
    } finally { uninstall(); }
  });

  it("copies only visible diagram source when a selection also contains math", async () => {
    const source = "flowchart LR\nA[Alpha] --> B[Beta]";
    const { root } = page("See $x$.\n\n~~~mermaid\n" + source + "\n~~~\n\nThen continue.");
    await vi.waitFor(() => expect(root.querySelector("details pre")).not.toBeNull());
    const uninstall = installMathSelection(root);
    try {
      document.getSelection()!.selectAllChildren(root);
      expect(copy(root)).toHaveBeenCalledWith("text/plain", "See $x$.\nThen continue.");
      root.querySelector("details")!.open = true;
      expect(copy(root)).toHaveBeenCalledWith("text/plain", "See $x$.\n" + source + "\nThen continue.");
    } finally { uninstall(); }
  });
});

describe("Scorro native selection anchors", () => {
  function select(start: Node, from: number, end: Node, to: number) {
    const range = document.createRange();
    range.setStart(start, from);
    range.setEnd(end, to);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  }

  it("verifies the exact occurrence across formatting, entities, code and inline TeX", () => {
    const { root, doc } = page("# Title\n\nBefore 😀 *red* &amp; [blue](https://private.invalid) $x_i$ + `code`!");
    const red = root.querySelector("em")!.firstChild!;
    const code = root.querySelector("code")!.firstChild!;
    select(red, 1, code, 2);
    const anchor = selectionAnchor(root, doc);
    expect(anchor?.match).toEqual({ block: 1, start: "Before 😀 r".length, end: "Before 😀 red & blue x_i + co".length });
    expect(anchor?.quote).toBe("ed & blue x_i + co");
    expect(anchor?.source).toBe("ed &amp; blue $x_i$ + co");
    const formula = root.querySelector(".mord")!;
    select(formula, 0, formula, 1);
    expect(selectionAnchor(root, doc)).toMatchObject({ quote: "x_i", source: "$x_i$" });
    select(red, 0, formula, 1);
    expect(selectionAnchor(root, doc)?.quote).toBe("red & blue x_i");
  });

  it("maps a single table cell to its exact Markdown occurrence through formatting and row separators", () => {
    const text = "| Name | Result |\n| --- | --- |\n| 😀 | `same` |\n| β | `same` |";
    const { root, doc } = page(text);
    const header = root.querySelectorAll("th")[1].firstChild!;
    select(header, 0, header, 6);
    expect(selectionAnchor(root, doc)?.quote).toBe("Result");
    const last = root.querySelectorAll("code")[1].firstChild!;
    select(last, 0, last, 4);
    const start = text.lastIndexOf("same");
    expect(selectionAnchor(root, doc)).toMatchObject({
      quote: "same", repeated: true, match: { start: "Name\nResult\n😀\nsame\nβ\n".length },
      ranges: [{ start, end: start + 4 }],
    });
  });

  it("rejects cross-cell, cloned, moved and incomplete table selections", () => {
    const { root, doc } = page("| X | Y |\n| --- | --- |\n| same | same |\n| end | end |");
    const [a, b, end] = root.querySelectorAll("td");
    select(a.firstChild!, 0, b.firstChild!, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    b.after(a);
    select(a.firstChild!, 0, a.firstChild!, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    b.before(a);
    const clone = b.cloneNode(true);
    b.replaceWith(clone);
    select(clone.firstChild!, 0, clone.firstChild!, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    end.parentElement!.remove();
    select(a.firstChild!, 0, a.firstChild!, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
  });

  it("maps element edges, repeated text and hard breaks without picking the first match", () => {
    const { root, doc } = page("Same.\n\nSame. **Same.**  \n*More*");
    const p = root.lastElementChild!;
    select(p, 1, p, 2);
    expect(selectionAnchor(root, doc)).toMatchObject({ match: { block: 1, start: 6, end: 11 }, repeated: true });
    select(root, 1, root, 2);
    expect(selectionAnchor(root, doc)?.quote).toBe("Same. Same.\nMore");
  });

  it("refuses stale identity, cloned or changed markup, partial glyphs of a surrogate pair, and mixed blocks", () => {
    const { root, doc } = page("Hi 😀\n\nHi 😀");
    const a = root.firstChild!.firstChild!, b = root.lastChild!.firstChild!;
    select(a, 0, b, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    select(a, 0, a, 4);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    select(a, 3, a, 5);
    expect(selectionAnchor(root, doc)?.quote).toBe("😀");
    expect(selectionAnchor(root, parseDocument(doc.input))).toBeUndefined();
    expect(selectionAnchor(root, { ...doc, partial: true })).toBeUndefined();
    a.textContent = "Hey 😀";
    select(a, 0, a, 2);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    const clone = root.lastChild!.cloneNode(true);
    root.append(clone);
    select(clone, 0, clone, 1);
    expect(selectionAnchor(root, doc)).toBeUndefined();
  });

  it("keeps local image references scoped to their exact revision and original unlinked elements", () => {
    const { doc, root } = page([
      '![Plot](<figures/run one.png> "Measurements") ![Map][m]',
      '[m]: assets/map.SVG "Map title"',
      '[![Linked](linked.png)](link) ![Other](https://private.invalid/photo.png)',
      '![Root](/root.png) ![Site](//site.invalid/x.png) ![File](file:///x.png) ![Data](data:image/png;base64,AA)',
      '![Text](report.md) ![Plot](folder\\plot.png)',
      '| Header |\n|---|\n| ![Cell](cell.png) |',
    ].join("\n\n"));
    const [plot, map, ...others] = root.querySelectorAll(".scorro-image");
    expect(imageSource(doc, plot)).toEqual({ reference: "figures/run one.png", title: "Measurements" });
    expect(imageSource(doc, map)).toEqual({ reference: "assets/map.SVG", title: "Map title" });
    for (const other of others) expect(imageSource(doc, other)).toBeUndefined();
    expect(root.innerHTML).not.toContain("figures/run");
    expect(root.querySelector("[src], [href]")).toBeNull();
    expect(imageSource(doc, plot.cloneNode(true) as Element)).toBeUndefined();
    expect(imageSource({ ...doc }, plot)).toBeUndefined();
    const partial = { ...doc, partial: true };
    expect(imageSource(partial, createRenderer(partial).renderBlock(0).firstElementChild!)).toBeUndefined();
  });

  it("anchors beside a figure and in the second paragraph of a footnote without generated labels", () => {
    const { root, doc } = page("See ![plot](plot.png) now.[^a]\n\n[^a]: Evidence.\n\n    Second *line*.");
    const p = root.querySelector("p")!;
    const after = p.childNodes[2];
    p.querySelector(".scorro-image")!.append(document.createElement("button"));
    select(after, 1, after, 4);
    expect(selectionAnchor(root, doc)).toMatchObject({ quote: "now", match: { start: 9, end: 12 } });
    const note = root.querySelector("aside")!;
    note.querySelector("sup")!.append(document.createElement("button"));
    const line = note.querySelector("em")!.firstChild!;
    select(line, 0, line, 4);
    expect(selectionAnchor(root, doc)).toMatchObject({ quote: "line", match: { start: 17, end: 21 } });
    select(note, 0, note, note.childNodes.length);
    expect(selectionAnchor(root, doc)?.quote).toBe("Evidence.\nSecond line.");
  });

  it("refuses generated footnote decorations and non-text graphics", () => {
    const { root, doc } = page("See here.[^n]\n\n[^n]: Note\n\n![alt](photo)");
    const label = root.querySelector("sup")!;
    select(label, 0, label, 1);
    expect(selectionAnchor(root, doc)).toBeUndefined();
    const image = root.querySelector(".scorro-image")!;
    select(image, 0, image, 1);
    expect(selectionAnchor(root, doc)).toBeUndefined();
  });

  it("anchors around and up to footnote markers without including labels or definitions", () => {
    const { root, doc } = page("Here $x$ matters.[^n] Then read.[^n]\n\n[^n]: Private definition");
    const p = root.querySelector("p")!;
    select(p, 0, p, p.childNodes.length);
    expect(selectionAnchor(root, doc)).toMatchObject({
      quote: "Here x matters. Then read.", source: "Here $x$ matters. Then read.",
    });
    const label = p.querySelector("sup")!.firstChild!.firstChild!;
    select(p, 0, label, 1);
    expect(selectionAnchor(root, doc)?.quote).toBe("Here x matters.");
    select(label, 0, p, p.childNodes.length);
    expect(selectionAnchor(root, doc)?.quote).toBe(" Then read.");
  });
});
