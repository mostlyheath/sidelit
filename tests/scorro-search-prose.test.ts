// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createRenderer, selectionAnchor } from "@sidelit/scorro/render";
import { blockText, createAnchor, findMatches, parseDocument } from "@sidelit/scorro";
import { loadDocument, type ParseReply } from "@sidelit/scorro/loader";
import { indexRichBlocks, isCompact } from "../packages/engine/src/document";
import { proseRun } from "../packages/engine/src/prose";

const input = {
  id: "test", revision: "1",
  text: [
    "A pre&#102;ix.",
    "## Première *étape*",
    "An 😀 and **two words**. Read [the letter][Note-1] again.",
    "Learn *日本語* or **Kelvin** and ſtar today.",
    "## End",
    "A com**po**und and an en&#116;ity.",
    "[Note-1]: /hidden",
  ].join("\r\n\r\n"),
};

async function open(reset: boolean) {
  const full = parseDocument(input);
  const run = proseRun(input.text, input.text.indexOf("## Première"), 2, new Set(["NOTE-1"]), 16384);
  if (run?.children.length !== 3) throw Error("Expected three compact blocks");
  const compact = run.children;
  const worker = {
    onmessage: null as null | ((event: { data: ParseReply }) => void),
    postMessage() {
      const send = (data: ParseReply) => this.onmessage!({ data });
      const children = full.root.children;
      if (reset) {
        send({ type: "blocks", children: compact });
        send({ type: "reset" });
        send({ type: "blocks", children });
      } else {
        send({ type: "blocks", children: [children[0], ...compact.slice(0, 2)] });
        send({ type: "blocks", children: [compact[2], ...children.slice(4)] });
      }
      send({ type: "complete", root: { ...full.root, children: [] } });
    },
    terminate() {},
  };
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  try {
    const doc = await loadDocument(input, new AbortController().signal);
    if (reset) expect(doc).toEqual(full);
    return { doc, full };
  } finally { vi.unstubAllGlobals(); }
}

it("keeps visible Unicode matches, order, offsets and limits across compact prose batches", async () => {
  const { doc, full } = await open(false);
  for (const term of ["prefix", "PREMIÈRE ÉTAPE", "and two words.", "Read the letter again", "note-1", "hidden",
    "日本語", "kelvin", "star", "😀", "compound", "entity", "and", "absent", "a", "."]) {
    for (const limit of [1, 1000]) expect(findMatches(doc, term, limit), term).toEqual(findMatches(full, term, limit));
  }
});

it("forgets speculative compact ranges when the worker restarts with the full parser", async () => {
  const { doc } = await open(true);
  expect(findMatches(doc, "prefix").matches).toEqual([{ block: 0, start: 2, end: 8 }]);
});

it("skips only verified lines when indexing definitions, footnotes and math", async () => {
  const { doc, full } = await open(false);
  const indices = (model: typeof doc) => {
    const visited: number[] = [];
    indexRichBlocks(model, (node, block) => {
      expect(node).toBe(model.root.children[block]);
      visited.push(block);
    });
    return visited;
  };
  const all = full.root.children.map((_, i) => i);
  expect(indices(doc)).toEqual([0, ...all.slice(4)]);
  expect(indices(full)).toEqual(all);
  expect(indices((await open(true)).doc)).toEqual(all);
  const paragraph = doc.root.children[2];
  if (paragraph.type !== "paragraph") throw Error("Missing paragraph");
  expect(paragraph.children[0].position?.end).toBe(paragraph.children[1].position?.start);
  expect(Object.isFrozen(paragraph.children[0].position?.end)).toBe(true);
});

it("renders and searches without expanding paragraph children, then captures exact frozen evidence", async () => {
  const { doc, full } = await open(false);
  const paragraph = doc.root.children[2];
  if (paragraph.type !== "paragraph") throw Error("Missing paragraph");
  const follow = vi.fn();
  const renderer = createRenderer(doc, { onLink: follow });
  const ordinary = createRenderer(full, { onLink: follow });
  const article = document.createElement("article");
  document.body.append(article);
  try {
    for (const block of [2, 3]) {
      const node = doc.root.children[block];
      expect(isCompact(node)).toBe(true);
      const p = renderer.renderBlock(block);
      article.append(p);
      expect(p.outerHTML).toBe(ordinary.renderBlock(block).outerHTML);
      expect(blockText(doc, block)).toBe(blockText(full, block));
      expect(isCompact(node)).toBe(true);
      expect(Object.isFrozen(node.position?.end)).toBe(true);
    }
    const link = article.querySelector("a")!;
    link.click();
    expect(follow).toHaveBeenCalledWith("/hidden", link);
    const match = findMatches(doc, "the letter").matches[0];
    expect(isCompact(paragraph)).toBe(true);
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(link.firstChild!, 0, link.firstChild!, 10);
    expect(selectionAnchor(article, doc)).toEqual(createAnchor(full, match));
    expect(isCompact(paragraph)).toBe(false);
    expect(isCompact(doc.root.children[3])).toBe(true);
    expect(Object.isFrozen(paragraph.children)).toBe(true);
    expect(paragraph.children).toBe(paragraph.children);
    expect(doc).toStrictEqual(full);
    expect(renderer.renderBlock(2).outerHTML).toBe(article.firstElementChild!.outerHTML);
  } finally {
    document.getSelection()?.removeAllRanges();
    article.remove();
  }
});
