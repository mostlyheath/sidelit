import { describe, expect, it, vi } from "vitest";
import { SCORRO_LIMIT, SCORRO_QUERY_LIMIT, parseDocument, blockText, findMatches, sourceRanges, updateDocument } from "@sidelit/scorro";
import { loadDocument, prepareParser, proseDocument, type ParseReply, type ParseRequest } from "@sidelit/scorro/loader";
import { assemble, freezeTree, snapshot } from "../packages/engine/src/document";
import { parseTree } from "../packages/engine/src/parse";
import { unpackBlocks } from "../packages/engine/src/prose";
import { unpackRich } from "../packages/engine/src/delivery";

const input = (text: string) => ({ id: "report", revision: "disk:4", text });
const parse = (text: string) => parseDocument(input(text));

// The worker and public parser now share an optimizer. Keep the worker's
// reference independent, including full parsing after speculative retries.
function whole(source: ReturnType<typeof input>) {
  const root = parseTree(source.text);
  freezeTree(root);
  return assemble(snapshot(source), root);
}

describe("Scorro document model", () => {
  it.each(["\n", "\r\n"])("reads a lone delimiter with a final %j as Markdown", eol => {
    expect(parse("+++" + eol).root.children).toMatchObject([{ type: "paragraph", children: [{ value: "+++" }] }]);
    expect(parse("---" + eol).root.children).toMatchObject([{ type: "thematicBreak" }]);
    expect(() => parse("+++" + eol + "key = 1")).toThrow(/frontmatter/);
  });

  it("maps heading ranges to the original UTF-16 buffer including frontmatter and CRLF", () => {
    const source = input("\uFEFF---\r\ntitle: 🗺\r\n...\r\n\r\n# An *observation* 😀\r\n\r\n✶ The end.");
    const doc = parseDocument(source);
    source.text = "a new draft";
    expect(Object.isFrozen(doc.input)).toBe(true);
    const title = doc.root.children[0];
    expect(title.type).toBe("heading");
    expect(doc.headings).toEqual([{ id: "an-observation-", title: "An observation 😀", depth: 1, block: 0 }]);
    expect(title.position?.start.line).toBe(5);
    expect(doc.input.text.slice(title.position?.start.offset, title.position?.end.offset)).toBe("# An *observation* 😀");
    expect(doc.input.text.slice(doc.root.children[1].position?.start.offset)).toBe("✶ The end.");
    expect(Object.isFrozen(title.position?.start)).toBe(true);
    expect(Object.isFrozen(doc.root.children)).toBe(true);
    expect(() => doc.root.children.shift()).toThrow();
  });

  it("omits metadata, headings inside fenced code and accidental duplicate slugs", () => {
    const doc = parse("+++\ntitle = 'test'\n+++\n# A\n\n~~~\n# overlook\n~~~\n\nA\n===\n\n# A-1\n\n# A\n\n## Hé!\n");
    expect(doc.headings.map(h => [h.block, h.id])).toEqual([
      [0, "a"], [2, "a-1"], [3, "a-1-1"], [4, "a-2"], [5, "hé"],
    ]);
    expect(() => parse("---\ntitle: unpublished")).toThrow(/frontmatter/);
    expect(parse("").root.children).toHaveLength(0);
  });

  it("guards prospective math openers without consuming a later equation or formatting", () => {
    const doc = parse("Cost $500 and **$25**. Shell $HOME and $PATH. Math $x_i$ and \\$y\\$.\n\n$$a_b$$\n\n$$\nx+1\n$$");
    const [p, single, multi] = doc.root.children;
    if (p.type !== "paragraph") throw new Error("expected a paragraph");
    expect(p.children.filter(node => node.type === "inlineMath")).toMatchObject([{ value: "x_i" }]);
    expect(p.children.some(node => node.type === "strong")).toBe(true);
    expect(blockText(doc, 0)).toBe("Cost $500 and $25. Shell $HOME and $PATH. Math x_i and $y$.");
    expect(single).toMatchObject({ type: "math", value: "a_b" });
    expect(multi).toMatchObject({ type: "math", value: "x+1" });
    expect(parse("$$\nunfinished").root.children[0]).toMatchObject({ type: "code", value: "$$\nunfinished" });
  });

  it("recognizes numeric coefficients, powers and inequalities beside literal prices", () => {
    const doc = parse("Cost $5 **$\\alpha$** or $10.50. Range $5-$10. Compare $2x$, $10^{6}$, $0.05 \\le p$, $1/2$ and $2 + 2 = 4$.\n\n$5$ and \\$2x$.");
    const p = doc.root.children[0];
    if (p.type !== "paragraph") throw new Error("expected a paragraph");
    expect(p.children.filter(n => n.type === "inlineMath").map(n => n.value)).toEqual([
      "2x", "10^{6}", "0.05 \\le p", "1/2", "2 + 2 = 4",
    ]);
    expect(blockText(doc, 0)).toContain("Cost $5 \\alpha or $10.50. Range $5-$10.");
    expect(blockText(doc, 1)).toBe("$5$ and $2x$.");
  });

  it("finds literal terms across inline formatting in unmounted blocks and limits matches", () => {
    const doc = parse("😀 **C**++ and [C++](https://example.org)[^note]\n\nA &amp; B\n\n[^note]: Revised C++");
    expect(blockText(doc, 0)).toBe("😀 C++ and C++");
    expect(findMatches(doc, "c++")).toEqual({
      truncated: false, matches: [
        { block: 0, start: 3, end: 6 }, { block: 0, start: 11, end: 14 }, { block: 2, start: 8, end: 11 },
      ],
    });
    expect(findMatches(doc, "C++", 2)).toMatchObject({ truncated: true });
    expect(findMatches(doc, "C++", 3)).toMatchObject({ truncated: false });
    expect(findMatches(doc, "A & B").matches).toEqual([{ block: 1, start: 0, end: 5 }]);
    expect(findMatches(doc, "example.org").matches).toEqual([]);
    expect(findMatches(doc, "  ").matches).toEqual([]);
  });

  it("explicitly declines an oversize input before starting a worker", async () => {
    const oversize = input("x".repeat(SCORRO_LIMIT + 1));
    expect(() => parseDocument(oversize)).toThrow(/Source/);
    await expect(loadDocument(oversize, new AbortController().signal)).rejects.toThrow(/Source/);
  });

  it("rejects oversized literal searches without compiling them or matching a truncated prefix", () => {
    const full = ".".repeat(SCORRO_QUERY_LIMIT);
    const doc = parse(full);
    expect(findMatches(doc, full).matches).toEqual([{ block: 0, start: 0, end: full.length }]);
    expect(findMatches(doc, full + ".")).toEqual({ matches: [], truncated: true, tooLong: true });
    expect(findMatches(doc, full.repeat(100))).toEqual({ matches: [], truncated: true, tooLong: true });
  });
});

describe("Complete prose snapshots", () => {
  it.each(["\n", "\r\n"])("matches the full tree, Find and source ranges with %j separators", eol => {
    const body = ["# Résumé", "A 😀 **bright** star.", "## 東京", "Read *this* slowly.", "## 東京"].join(eol + eol);
    for (const suffix of ["", eol, eol + eol]) {
      const source = input(body + suffix);
      const doc = proseDocument(source)!;
      const expected = whole(source);
      expect(doc.partial).toBe(false);
      const [hit] = findMatches(doc, "bright star").matches;
      expect(hit).toEqual(findMatches(expected, "bright star").matches[0]);
      expect(sourceRanges(doc, hit)).toEqual(sourceRanges(expected, hit));
      expect(doc.root).toEqual(expected.root);
      expect(doc.headings).toEqual(expected.headings);
      const edit = { ...source, revision: "disk:5", text: source.text.replace("bright", "faint") };
      expect(updateDocument(doc, edit).root).toEqual(whole(edit).root);
      expect(findMatches(doc, "bright star").matches).toEqual([hit]);
    }
  });

  it("keeps matches across compact search boundaries and later edits", () => {
    const lines: string[] = Array.from({ length: 514 }, (_, i) =>
      [0, 127, 128, 255, 256, 513].includes(i) ? "The **Kelvin** scale 😀." : "A quiet passage.");
    let doc = proseDocument(input(lines.join("\r\n\r\n")))!;
    for (const change of ["initial", "replace", "insert", "remove"]) {
      if (change === "replace") lines[128] = "No longer present.";
      if (change === "insert") lines.splice(255, 0, "The Kelvin scale 😀.");
      if (change === "remove") lines.splice(127, 1);
      const source = { ...input(lines.join("\r\n\r\n")), revision: change };
      if (change !== "initial") doc = updateDocument(doc, source);
      const expected = whole(source);
      for (const query of ["kelvin scale", "quiet", "😀", "absent", "KELVIN"]) {
        for (const limit of [3, 1000])
          expect(findMatches(doc, query, limit)).toEqual(findMatches(expected, query, limit));
      }
    }
  });

  it("declines ambiguous syntax anywhere, including after a verified opening", () => {
    const prefix = "# Opening\n\n" + "Some ordinary text.\n\n".repeat(2000);
    expect(proseDocument(input(prefix))?.root.children).toHaveLength(2001);
    for (const tail of ["A\ncontinuation", "A\r", "Text  \n", "A [label]\n\n[label]: /url", "A &amp; B", "## Heading ##",
      "An **unfinished", "A link www.example.com", "A $x$ formula", "A | B\n- | -", "- item", "~~~js\nx\n~~~"]) {
      expect(proseDocument(input(prefix + tail)), tail).toBeUndefined();
    }
    for (const text of ["", "a".repeat(131073), "a\n\n".repeat(3073), "# A\n\n".repeat(129), "A *word*\n\n".repeat(2049)]) {
      expect(proseDocument(input(text))).toBeUndefined();
    }
  });
});

describe("Scorro worker ownership", () => {
  it("prepares one empty worker and hands it to exactly one revision", async () => {
    class Parser {
      postMessage = vi.fn();
      terminate = vi.fn();
      onerror: ((event: Event) => void) | null = null;
      constructor() { workers.push(this); }
    }
    const workers: Parser[] = [];
    vi.stubGlobal("Worker", Parser);
    vi.useFakeTimers();
    try {
      prepareParser();
      prepareParser();
      expect(workers).toHaveLength(1);
      expect(workers[0].postMessage).not.toHaveBeenCalled();
      const staleError = workers[0].onerror!;
      const a = new AbortController(), b = new AbortController();
      const first = loadDocument(input("first"), a.signal);
      const second = loadDocument(input("second"), b.signal);
      expect(workers).toHaveLength(2);
      expect(workers[0].postMessage).toHaveBeenCalledExactlyOnceWith({ text: "first", preview: false, proseVersion: 2 });
      expect(workers[1].postMessage).toHaveBeenCalledExactlyOnceWith({ text: "second", preview: false, proseVersion: 2 });
      prepareParser();
      staleError(new Event("error"));
      vi.advanceTimersByTime(15_000);
      expect(workers[0].terminate).not.toHaveBeenCalled();
      expect(workers[2].terminate).toHaveBeenCalledOnce();
      a.abort();
      await expect(first).rejects.toMatchObject({ name: "AbortError" });
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect(workers[1].terminate).not.toHaveBeenCalled();
      b.abort();
      await expect(second).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("retries normally after an unused worker fails to load", async () => {
    const worker = { terminate: vi.fn(), onerror: null as null | ((event: Event) => void) };
    const next = { terminate: vi.fn(), postMessage: vi.fn() };
    const create = vi.fn().mockReturnValueOnce(worker).mockReturnValueOnce(next);
    vi.stubGlobal("Worker", class { constructor() { return create(); } });
    try {
      prepareParser();
      worker.onerror!(new Event("error"));
      expect(worker.terminate).toHaveBeenCalledOnce();
      const abort = new AbortController();
      const loading = loadDocument(input("retry"), abort.signal);
      expect(next.postMessage).toHaveBeenCalledOnce();
      abort.abort();
      await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    } finally { vi.unstubAllGlobals(); }
  });

  it("terminates the worker when loading is superseded and drops late messages", async () => {
    const abort = new AbortController();
    const terminate = vi.fn(), preview = vi.fn();
    const worker = { postMessage: vi.fn(), terminate, onmessage: null as null | ((arg: { data: unknown }) => void) };
    vi.stubGlobal("Worker", class { constructor() { return worker; } });
    try {
      const loading = loadDocument(input("never published"), abort.signal, preview);
      const stale = worker.onmessage;
      abort.abort();
      stale?.({ data: { type: "pause" } });
      stale?.({ data: { type: "preview", root: parse("stale").root } });
      await expect(loading).rejects.toMatchObject({ name: "AbortError" });
      expect(terminate).toHaveBeenCalledOnce();
      expect(preview).not.toHaveBeenCalled();
      expect(worker.onmessage).toBeNull();
      await expect(loadDocument(input("next"), abort.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(worker.postMessage).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
});

it("replaces a marked preview with the exact whole parse, including definitions outside the preview", async () => {
  const file = input("---\ntitle: page\n---\n# First\n\nUse [a link][later] and [^end].\n\n~~~text\n" +
    "a".repeat(30_000) + "\n# inside code\n~~~\n\n" + "A paragraph.\n\n".repeat(1100) +
    "~~~\n" + "b".repeat(106_000) + "\n~~~\n\n# Last\n\n[later]: /ok\n\n[^end]: Definition\n");
  // Exercise both sides of the worker protocol while keeping this test DOM-free.
  const bursts: number[] = [];
  const replies: ParseReply["type"][] = [];
  const batches: number[] = [];
  let compactRows = 0, packedBatches = 0, richBatches = 0;
  let outstanding = 0;
  const worker = {
    onmessage: null as null | ((event: { data: unknown }) => void),
    terminate: vi.fn(),
    postMessage(data: ParseRequest) {
      if ("type" in data && data.type === "resume") {
        bursts.push(outstanding);
        outstanding = 0;
      }
      scope.onmessage?.({ data });
    },
  };
  const scope = {
    onmessage: null as null | ((event: { data: unknown }) => void),
    postMessage(data: ParseReply, options?: StructuredSerializeOptions) {
      replies.push(data.type);
      if (data.type === "rows") compactRows += data.rows.filter(row => !("type" in row)).length;
      if (data.type === "blocks") {
        if (data.prose) packedBatches++;
        if (data.rich) richBatches++;
        const children = unpackBlocks(data.rich ? { ...data, children: unpackRich(data.rich) } : data);
        outstanding++;
        batches.push(children.length);
        const last = children.at(-1)!;
        const first = children[0];
        const span = (last.type === "prose" ? last.end : last.position!.end.offset!) -
          (first.type === "prose" ? first.offset : first.position!.start.offset!);
        if (children.length > 1) expect(span).toBeLessThan(32 * 1024);
        expect(children.length).toBeLessThanOrEqual(128);
      }
      const copy = structuredClone(data, options);
      if (data.type === "blocks" && data.prose) expect(data.prose.byteLength).toBe(0);
      if (data.type === "blocks" && data.rich) expect(data.rich.words.byteLength).toBe(0);
      worker.onmessage?.({ data: copy });
    },
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  try {
    const { useRegionParser } = await import("../packages/engine/src/worker");
    const preview = vi.fn();
    const full = await loadDocument(file, new AbortController().signal, preview);
    expect(bursts).toEqual([4, 4]);
    expect(outstanding).toBeGreaterThan(0);
    expect(outstanding).toBeLessThanOrEqual(4);
    expect(preview).toHaveBeenCalledOnce();
    const first = preview.mock.calls[0][0];
    expect(first.partial).toBe(true);
    expect(first.root.children).toHaveLength(2);
    expect(findMatches(first, "Definition").truncated).toBe(true);
    expect(full).toEqual(whole(file));
    expect(full.headings.map(h => h.title)).toEqual(["First", "Last"]);
    expect(findMatches(full, "Definition").matches).toHaveLength(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(replies).not.toContain("reset");

    // A definition inside a code fence looks like a global label during
    // the initial scan. Earlier sections have already crossed the worker
    // boundary by the time the parser knows it must start over.
    replies.length = 0;
    const invalid = input("# First\n\n[unresolved][fake]\n\n" +
      ("x".repeat(17_000) + "\n\n## Next\n\n").repeat(8) +
      "~~~\n[fake]: /inside-code\n~~~\n");
    const retried = await loadDocument(invalid, new AbortController().signal, preview);
    expect(replies.slice(0, 6)).toEqual(["preview", "blocks", "blocks", "blocks", "blocks", "pause"]);
    expect(replies.filter(type => type === "reset")).toHaveLength(1);
    expect(replies.at(-1)).toBe("complete");
    expect(preview).toHaveBeenCalledTimes(2);
    expect(retried).toStrictEqual(whole(invalid));

    // The shorter preview can't finish this paragraph. Retry with the
    // longer prefix and still deliver just one preview to the reader.
    const paragraph = "a".repeat(5000);
    const longLead = input("# Lead\n\n" + paragraph + "\n\n" + "x".repeat(132_000));
    await loadDocument(longLead, new AbortController().signal, preview);
    expect(preview).toHaveBeenCalledTimes(3);
    expect(blockText(preview.mock.calls[2][0], 1)).toBe(paragraph);

    batches.length = 0;
    const adjacent = input(("# Section\n\n" + "P".repeat(1550) + "\n\n").repeat(90));
    const combined = await loadDocument(adjacent, new AbortController().signal);
    expect(combined).toStrictEqual(whole(adjacent));
    expect(batches[0]).toBeGreaterThan(2);
    expect(batches.length).toBeLessThan(9);

    // A single block may need several messages. Preserve every nested
    // position and keep consecutive tables and following prose distinct.
    replies.length = 0;
    const table = "| Site | Status |\n| --- | --- |\n" + "| East pier | **Normal** |\n".repeat(450);
    const journal = input("# Summary\n\n" + table + "\n" + table + "\nTail.");
    const streamed = await loadDocument(journal, new AbortController().signal);
    expect(replies.filter(r => r === "rows")).toHaveLength(4);
    expect(compactRows).toBeGreaterThan(0);
    expect(streamed).toStrictEqual(whole(journal));
    const grid = streamed.root.children[1];
    if (grid.type !== "table") throw new Error("Missing table");
    expect(Object.isFrozen(grid.children[20].children[1].position?.end)).toBe(true);

    // A false label can invalidate compact prose after several messages.
    // The retry must discard every reconstructed node before publishing.
    const prose = "# Opening\n\n" +
      "## Details\n\nRead [the report][later] and **compare**.\n\n".repeat(400) +
      "# Appendix\n\n";
    for (const tail of ["[later]: /real", "~~~\n[later]: /fake\n~~~"]) {
      replies.length = 0;
      packedBatches = 0;
      const source = input(prose + tail);
      const doc = await loadDocument(source, new AbortController().signal);
      expect(packedBatches).toBeGreaterThan(1);
      expect(replies.includes("reset")).toBe(tail.startsWith("~~~"));
      expect(doc).toStrictEqual(whole(source));
      expect(Object.isFrozen(doc.root.children[2].position?.start)).toBe(true);
    }
    // An older loader never requested the packed format.
    packedBatches = 0;
    scope.onmessage?.({ data: { text: prose + "[later]: /real", preview: false } });
    while (replies.at(-1) === "pause") scope.onmessage?.({ data: { type: "resume" } });
    expect(replies.at(-1)).toBe("complete");
    expect(packedBatches).toBe(0);

    // Version 1 decoders assign one line to each compact record. Only
    // send a multiline record to a client that can restore its positions.
    const paragraphText = "Several **words**.\r\nRésumé 😀 and [a map][id].\nFollow [12, 14–16].";
    const wrapped = "# Start\n\n" + "x".repeat(17000) + "\n\n## Methods\n\n" +
      paragraphText + "\n\nReference [17].\n\n## End\n\n[id]: /map\n[17]: /late";
    for (const proseVersion of [undefined, 1, 2]) {
      const blocks = vi.spyOn(scope, "postMessage");
      try {
        const received: string[] = [];
        blocks.mockImplementation(data => {
          if (data.type === "blocks") {
            for (const node of unpackBlocks(data)) received.push(node.type);
          }
        });
        scope.onmessage?.({ data: { text: wrapped, preview: false, proseVersion } });
        const kind = proseVersion === 2 ? "prose" : "paragraph";
        expect(received.slice(3, 5)).toEqual([kind, kind]);
      } finally { blocks.mockRestore(); }
    }
    const restored = await loadDocument(input(wrapped), new AbortController().signal);
    expect(restored).toStrictEqual(whole(input(wrapped)));

    // The offline adapter can decline a region. Its fallback still delivers
    // resolved nodes and must discard them on a late definition mismatch.
    useRegionParser(() => undefined);
    const tasks = Array.from({ length: 150 }, (_, i) =>
      "## Batch " + i + "\n\n- [x] **Résumé** 😀 &amp; `test`\n- Review [map](./guide)\n\n" +
      "| A | B |\n| :- | -: |\n| " + i + " | |\n\n" + "Plain text ".repeat(14) + "\n\n").join("");
    const manual = input(tasks + "~~~\n[false]: /hidden\n~~~\n");
    replies.length = 0;
    const result = await loadDocument(manual, new AbortController().signal);
    expect(richBatches).toBeGreaterThan(1);
    expect(replies).toContain("reset");
    expect(result).toStrictEqual(whole(manual));
    expect(findMatches(result, "Résumé").matches).toHaveLength(150);
    expect(Object.isFrozen(result.root.children[1].position?.end)).toBe(true);
    richBatches = 0;
    scope.onmessage?.({ data: { text: tasks, preview: false, proseVersion: 1 } });
    while (replies.at(-1) === "pause") scope.onmessage?.({ data: { type: "resume" } });
    expect(replies.at(-1)).toBe("complete");
    expect(richBatches).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});
