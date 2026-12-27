import { expect, test, type Page } from "@playwright/test";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";
import type { ReaderLink, ReaderState } from "../packages/engine/src/reader";

async function embed(page: Page) {
  await page.route("**/scorro-embed-test.html", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><style>main, aside { height: 340px; width: 700px }</style><main></main><aside></aside>',
  }));
  await page.goto("/scorro-embed-test.html");
  return page.evaluateHandle(async () => {
    const load = (path: string) => import(path);
    await load("/packages/engine/src/page.css");
    const { createReader, createSectionView } = await load("/packages/engine/src/reader.ts") as typeof import("../packages/engine/src/reader");
    const states: ReaderState[] = [], links: ReaderLink[] = [];
    const host = document.querySelector("main")!;
    const a = createReader(host, { onState: s => states.push(s), onLink: l => links.push(l) });
    const b = createReader(document.querySelector("aside")!, { label: "Notes" });
    function controlIdle() {
      Object.defineProperty(navigator, "deviceMemory", { value: 8, configurable: true });
      const callbacks = new Map<number, IdleRequestCallback>();
      let id = 0;
      window.requestIdleCallback = fn => { callbacks.set(++id, fn); return id; };
      window.cancelIdleCallback = key => { callbacks.delete(key); };
      function tick(remaining: () => number) {
        for (const [key, fn] of [...callbacks]) {
          callbacks.delete(key);
          fn({ didTimeout: false, timeRemaining: remaining });
        }
      }
      return { callbacks, scheduled: () => id, tick };
    }
    return { a, b, states, links, host, createReader, createSectionView, controlIdle };
  });
}

test("a long standalone reader keeps selections local and rejects stale jumps across revisions", async ({ page }) => {
  const harness = await embed(page);
  const opening = await harness.evaluate(async ({ a, b, states }, text) => {
    const input = { id: "report", revision: "1", text };
    const ready = a.open(input);
    input.text = "mutated";
    await b.open({ id: "notes", revision: "1", text: "# Notes" });
    const doc = await ready;
    const result = a.find("Hawthorn").matches[0];
    return { stages: states.map(s => s.stage), drawn: states.at(-1)!.drawn, count: doc.root.children.length,
      revealed: a.reveal(result), wrong: b.reveal(result) };
  }, scorroReport(160));
  expect(opening.stages).toEqual(["loading", "preview", "drawing", "ready"]);
  expect(opening.drawn).toBe(opening.count);
  expect(opening.revealed).toBe(true);
  expect(opening.wrong).toBe(false);
  await expect(page.getByText(LAST_REFERENCE)).toBeInViewport();
  await expect(page.getByRole("region", { name: "Notes" })).toHaveText("Notes");

  const captured = await harness.evaluateHandle(({ a, b, host }, quote) => {
    const match = a.find(quote).matches[0];
    const node = host.querySelector(`.sc-batch [data-block="${match.block}"]`)!.firstChild!;
    document.getSelection()!.setBaseAndExtent(node, quote.length, node, 0);
    if (b.selection()) throw new Error("Selection leaked");
    const anchor = a.selection()!;
    const place = a.location()!;
    if (!a.goTo(0) || !a.restore(place)) throw new Error("Position lost");
    return { anchor, match, place };
  }, LAST_REFERENCE);
  expect(await captured.evaluate(s => s.anchor.quote)).toBe(LAST_REFERENCE);
  await expect(page.getByText(LAST_REFERENCE)).toBeInViewport();
  await harness.evaluate(async ({ a }) => {
    await a.open({ id: "report", revision: "2", text: "# Meridian observations\n\n" + "Paragraph.\n\n".repeat(50) + "## Sources\n\nHawthorn observatory archive, leaf 938" });
  });
  expect(await harness.evaluate(({ a }, { anchor, match, place }) =>
    [a.restore(place), a.reveal(match), a.location()?.block, a.revealAnchor(anchor).status], captured))
    .toEqual([false, false, 0, "moved"]);
  await expect(page.getByText(LAST_REFERENCE)).toBeInViewport();
});

test("reader reflows without replacing prose and delegates links to the host", async ({ page }) => {
  const harness = await embed(page);
  await harness.evaluate(async ({ a }) => {
    await a.open({ id: "a", revision: "1", text: "[Read](https://example.org)\n\n" +
      Array.from({ length: 60 }, (_, i) => i + " " + "A passage of text. ".repeat(10)).join("\n\n") });
    await document.fonts.ready;
  });
  await page.getByText("Read", { exact: true }).click();
  expect(await harness.evaluate(({ links }) => links)).toEqual([
    { id: "a", revision: "1", href: "https://example.org", label: "Read", block: undefined },
  ]);
  expect(await harness.evaluate(({ a, host }) => {
    const node = host.querySelector("p");
    a.goTo(30);
    a.setAppearance({ theme: "deep", fontSize: 25, width: 23, lineHeight: 1.7 });
    return [a.location()?.block, host.querySelector("p") === node, getComputedStyle(node!).fontSize];
  })).toEqual([30, true, "25px"]);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await harness.evaluate(({ host }) => { host.style.width = "380px"; });
  await expect.poll(() => harness.evaluate(({ a }) => a.location()?.block)).toBe(30);
});

test("changing desktop type keeps the current passage and defers offscreen reflow", async ({ page }) => {
  const harness = await embed(page);
  const check = await harness.evaluateHandle(async ({ a, host, controlIdle }, text) => {
    const { callbacks, tick } = controlIdle();
    await a.open({ id: "changing", revision: "1", text });
    const match = a.find("Exposure 82.3.").matches[0];
    a.goTo(match.block);
    const node = host.querySelector<HTMLElement>(`[data-block="${match.block}"]`)!;
    const first = host.querySelector(".sc-batch")!;
    a.setAppearance({ theme: "deep" });
    const before = getComputedStyle(first).contentVisibility;
    a.setAppearance({ fontSize: 24, width: 22 });
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    let reads = 0;
    for (const block of host.querySelectorAll(".sc-batch > :first-child")) {
      const rect = block.getBoundingClientRect.bind(block);
      block.getBoundingClientRect = () => { reads++; return rect(); };
    }
    return {
      state: { before, after: getComputedStyle(first).contentVisibility, connected: node.isConnected,
        size: getComputedStyle(node).fontSize, located: a.location()?.block === match.block },
      pending: () => callbacks.size,
      measure: (ms: number) => {
        reads = 0;
        tick(() => ms);
        return reads;
      },
    };
  }, scorroReport(120));
  expect(await check.evaluate(x => x.state)).toEqual({
    before: "visible", after: "auto", connected: true, size: "24px", located: true,
  });
  await expect.poll(() => check.evaluate(x => x.pending())).toBe(1);
  expect(await check.evaluate(x => [x.measure(5), x.measure(50)])).toEqual([0, 1]);
  await harness.evaluate(({ a }) => a.close());
  expect(await check.evaluate(x => x.pending())).toBe(0);
});

test("reader cancellation, failure and disposal release only the affected revision", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, b, host, states, createReader }) => {
    const input = { id: "a", revision: "1", text: "Good" };
    const failed = (p: Promise<unknown>) => p.then(() => "unexpected success", e => e.name);
    const old = failed(a.open(input));
    await a.open({ ...input, revision: "2" });
    const canceled = await failed(a.open(input, AbortSignal.abort()));
    const current = a.document?.input.revision;
    const signal = new AbortController();
    const loading = failed(a.open(input, signal.signal));
    signal.abort();
    const empty = !a.document && !host.querySelector("article")?.childNodes.length;
    const error = await failed(a.open({ ...input, text: "---\ntitle: Open" }));
    await a.open(input);
    let duplicate = true;
    try { createReader(host); } catch { duplicate = false; }
    a.close();
    const closed = !a.document && !a.location() && !host.querySelector("[aria-busy]");
    const pending = failed(a.open(input));
    a.dispose();
    a.dispose();
    return { old: await old, canceled, current, loading: await loading, empty, error, duplicate, closed,
      pending: await pending, disposed: await failed(a.open(input)), children: host.childElementCount,
      states: states.map(s => s.stage), other: !!(await b.open(input)) };
  });
  expect(result).toEqual({ old: "AbortError", canceled: "AbortError", current: "2", loading: "AbortError",
    empty: true, error: "Error", duplicate: false, closed: true, pending: "AbortError", disposed: "Error",
    children: 0, states: ["loading", "ready", "loading", "failed", "loading", "ready"], other: true });
});

test("Find reaches a specific cell in a wide table and a canceled append never leaks rows", async ({ page }) => {
  const harness = await embed(page);
  const data = await harness.evaluate(async ({ host, a, createReader }) => {
    const text = "| A | B | C | D | E | F |\n|---|---|---|---|---|---|\n" +
      Array.from({ length: 430 }, (_, i) => `| Site | 2026 | Main | East | Station | **Record ${i}** |`).join("\n") + "\n";
    host.style.width = "340px";
    const input = { id: "log", revision: "1", text };
    await a.open(input);
    const revealed = a.reveal(a.find("Record 420").matches[0]);
    const target = host.querySelector("tbody tr:nth-child(421) strong")!;
    const rect = target.getBoundingClientRect();
    getSelection()!.selectAllChildren(target);
    const anchor = a.selection();
    const selected = anchor?.ranges.map(({ start, end }) => text.slice(start, end)).join("");
    getSelection()!.removeAllRanges();
    const pane = host.getBoundingClientRect();
    const visible = rect.top > pane.top && rect.bottom < pane.bottom && rect.left < pane.right && rect.right > pane.left;
    a.dispose();
    let partial = 0;
    const abort = new AbortController();
    const reader = createReader(host, { onState(s) {
      if (s.stage === "drawing") {
        partial = host.querySelectorAll("tbody tr").length;
        abort.abort();
      }
    } });
    const error = await reader.open(input, abort.signal).then(() => "unexpected success", e => e.name);
    await reader.open({ id: "log", revision: "2", text: "New revision" });
    await new Promise<void>(done => requestAnimationFrame(() => done()));
    return { revealed, visible, selected, partial, error, content: host.textContent };
  });
  expect(data.partial).toBeGreaterThan(0);
  expect(data.partial).toBeLessThan(430);
  expect(data).toMatchObject({ revealed: true, visible: true, selected: "Record 420", error: "AbortError", content: "New revision" });
});

test("a host retaining an old paragraph does not pin the closed revision", async ({ page }) => {
  const harness = await embed(page);
  const saved = await harness.evaluateHandle(async ({ a, host }) => {
    const doc = await a.open({ id: "draft", revision: "1", text: "An old paragraph.\n\nA separate private passage." });
    const saved = { revision: new WeakRef(doc), paragraph: host.querySelector("p")! };
    a.close();
    return saved;
  });
  const client = await page.context().newCDPSession(page);
  try {
    await expect.poll(async () => {
      await client.send("HeapProfiler.collectGarbage");
      return saved.evaluate(s => !!s.revision.deref());
    }).toBe(false);
    expect(await saved.evaluate(s => s.paragraph.textContent)).toBe("An old paragraph.");
  } finally {
    await saved.dispose();
    await client.detach();
  }
});

for (const kind of ["paragraphs", "headings", "compact prose", "long paper"]) test("eager desktop batches back off and recover for " + kind, async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle }, kind) => {
    controlIdle();
    const article = host.querySelector("article")!;
    const batches: number[] = [];
    const now = performance.now;
    // Hold construction time fixed. Vary the elapsed time between appends
    // without depending on the speed of the machine running Chromium.
    let clock = 100;
    performance.now = () => clock;
    const observer = new MutationObserver(records => {
      if (!article.classList.contains("sc-eager")) return;
      let count = 0;
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLElement) count += node.matches(".sc-batch") ? node.childElementCount : 1;
      }
      batches.push(count);
      clock += batches.length >= 3 && batches.length <= 6 ? 70 : 16;
    });
    observer.observe(article, { childList: true });
    try {
      // Headings remain direct children while paragraphs enter layout groups.
      const prefix = kind === "headings" ? "## " : "";
      const suffix = kind === "long paper" ? " We recorded each measurement.".repeat(6) : "";
      const text = Array.from({ length: 3000 }, (_, i) => prefix + "Passage number " + i + "." + suffix).join("\n\n");
      const input = { id: "frames", revision: "1", text };
      const load = (path: string) => import(path);
      const { proseDocument } = await load("/packages/engine/src/loader.ts") as typeof import("../packages/engine/src/loader");
      const doc = await a.open(kind === "compact prose" ? proseDocument(input)! : input);
      await Promise.resolve();
      const groups = [...article.querySelectorAll(".sc-batch")];
      return { batches, total: doc.root.children.length,
        eager: article.classList.contains("sc-eager") && (kind === "headings" ? groups.length === 0 :
          groups.length > 0 && groups.every(group => getComputedStyle(group).contentVisibility === "visible")),
        found: window.find("Passage number 2999.") && getSelection()?.toString() === "Passage number 2999." };
    } finally {
      observer.disconnect();
      performance.now = now;
      a.close();
    }
  }, kind);
  expect(result.eager).toBe(true);
  expect(result.found).toBe(true);
  expect(result.batches.reduce((n, count) => n + count, 0)).toBe(result.total);
  expect(result.batches.slice(0, 8)).toEqual(kind === "compact prose"
    ? [24, 640, 704, 352, 176, 160, 160, 224]
    : [kind === "long paper" ? 24 : 160, 320, 352, 288, 224, 160, 160, 192]);
});

test("nested Find preparation yields at short deadlines and retires on a structural edit", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle }) => {
    const { callbacks, tick } = controlIdle();
    // Hold resize notifications so only the controlled idle callbacks run.
    const observe = ResizeObserver.prototype.observe;
    ResizeObserver.prototype.observe = () => {};
    try {
      const text = Array.from({ length: 180 }, (_, i) =>
        "## Check " + i + "\n\n- Read **scale** " + i + "\n\n| Item |\n| --- |\n| Gauge " + i + " |").join("\n\n");
      const input = { id: "checks", revision: "1", text };
      await a.open(input);
      const first = host.querySelector("h2")!;
      const pending = callbacks.size;
      tick(() => 1);
      const yielded = callbacks.size;
      // Search can run to completion even if preparation hasn't started.
      const before = a.find("Gauge 179").matches[0];
      await a.update({ ...input, revision: "2", text: text.replace("Gauge 179", "Updated gauge") });
      tick(() => 1);
      const after = a.find("Updated gauge").matches[0];
      return { pending, yielded, remaining: callbacks.size, retained: first.isConnected,
        stale: a.reveal(before), sameBlock: before.block === after.block,
        visible: a.reveal(after), obsolete: a.find("Gauge 179").matches.length };
    } finally {
      ResizeObserver.prototype.observe = observe;
      a.close();
    }
  });
  expect(result).toEqual({ pending: 1, yielded: 1, remaining: 0, retained: true,
    stale: false, sameBlock: true, visible: true, obsolete: 0 });
});

test("native Find keeps a distant line fixed when kerning changes the paragraph height", async ({ page }) => {
  const harness = await embed(page);
  const hits = await harness.evaluate(async ({ a, host, controlIdle }) => {
    controlIdle();
    host.style.width = "900px";
    const view = host.querySelector(".sc-scroll")!;
    await document.fonts.load('400 20px "IBM Plex Serif"');
    // AV pairs make the paragraph fit one fewer line with normal kerning.
    const text = Array.from({ length: 4800 }, (_, i) =>
      (i % 32 ? "" : "## Section " + i + "\n\n") + "Passage " + (1000 + i) + ". " + "AV ".repeat(37).trim()
    ).join("\n\n");
    await a.open({ id: "kerning", revision: "1", text });
    const hits = [];
    for (const query of ["Passage 2776.", "Passage 4715.", "Passage 3637."]) {
      const selection = getSelection()!;
      selection.removeAllRanges();
      if (!window.find(query)) throw Error("Missing native match");
      const range = selection.getRangeAt(0);
      const p = range.startContainer.parentElement!;
      p.scrollIntoView({ block: "center" });
      const start = range.getBoundingClientRect().top;
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      const box = range.getBoundingClientRect(), pane = view.getBoundingClientRect();
      hits.push(box.top >= pane.top && box.bottom <= pane.bottom && Math.abs(box.top - start) < 2 &&
        getComputedStyle(p).fontKerning === "normal" && selection.toString() === query);
    }
    return hits;
  });
  expect(hits).toEqual([true, true, true]);
});

test("long desktop paragraphs stay within the rendered-text budget without changing selections", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle }) => {
    const { callbacks, tick } = controlIdle();
    const paragraphs = Array.from({ length: 540 }, (_, i) => `Passage ${i}. ` + "Astronomers review the plates. ".repeat(38).trim());
    const reads = new Set<Element>();
    const getter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText")!;
    Object.defineProperty(HTMLElement.prototype, "innerText", { ...getter, get() {
      if (this.matches(".sc-batch")) reads.add(this);
      return getter.get!.call(this);
    } });
    try {
      const doc = await a.open({ id: "prose", revision: "1", text: paragraphs.join("\n\n") });
      const groups = [...host.querySelectorAll<HTMLElement>(".sc-batch")];
      for (let i = 0; callbacks.size && i < groups.length; i++) tick(() => 50);
      const spans = groups.map(group => {
        const first = Number(group.firstElementChild!.getAttribute("data-block"));
        const last = first + group.childElementCount - 1;
        return doc.root.children[last].position!.end.offset! - doc.root.children[first].position!.start.offset!;
      });
      const end = groups[0].lastElementChild!, next = groups[1].firstElementChild!;
      const gap = next.getBoundingClientRect().top - end.getBoundingClientRect().bottom;
      const selection = getSelection()!;
      selection.setBaseAndExtent(end, 0, next, next.childNodes.length);
      const copy = selection.toString();
      selection.removeAllRanges();
      const joined = window.find("plates.  Passage") || window.find("plates.\n\nPassage");
      selection.removeAllRanges();
      return { largest: Math.max(...spans), prepared: groups.every(group => reads.has(group)),
        joined, gapError: Math.abs(gap - parseFloat(getComputedStyle(end).marginBottom)),
        separate: copy === end.textContent + "\n\n" + next.textContent,
        found: window.find("Passage 539.") && selection.toString() === "Passage 539." };
    } finally {
      Object.defineProperty(HTMLElement.prototype, "innerText", getter);
      a.close();
    }
  });
  expect(result.largest).toBeLessThanOrEqual(32768);
  expect(result.gapError).toBeLessThan(0.1);
  expect(result).toMatchObject({ prepared: true, separate: true, joined: false, found: true });
});

test("desktop layout is searchable before any spare time and warming preserves the selected link", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle }, text) => {
    const { callbacks, tick } = controlIdle();
    const reads: Element[] = [];
    // Charge three milliseconds per read so the frame budget expires after
    // one group and there is always work left for the idle deadline tests.
    let elapsed = 0;
    const now = performance.now.bind(performance);
    performance.now = () => now() + elapsed;
    const getter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText")!;
    Object.defineProperty(HTMLElement.prototype, "innerText", { ...getter, get() {
      if (this.matches(".sc-batch")) {
        reads.push(this);
        elapsed += 3;
      }
      return getter.get!.call(this);
    } });
    const doc = await a.open({ id: "full", revision: "1", text });
    const groups = host.querySelectorAll<HTMLElement>(".sc-batch");
    const visible = [...groups].every(group => getComputedStyle(group).contentVisibility === "visible");
    const quote = "Exposure 193.4.";
    if (!window.find(quote)) throw Error("Missing native match");
    const selection = document.getSelection()!;
    const range = selection.getRangeAt(0);
    range.startContainer.parentElement!.scrollIntoView({ block: "center" });
    await new Promise(requestAnimationFrame);
    const top = range.getBoundingClientRect().top;
    const link = range.startContainer.parentElement!.querySelector("a")!;
    selection.selectAllChildren(link);
    const original = a.selection()!;
    const drawn = reads.length;
    tick(() => 1);
    const blocked = reads.length - drawn;
    tick(() => reads.length > drawn ? 0 : 50);
    const single = reads.length - drawn;
    tick(() => 50);
    const batch = reads.length - drawn - single;
    Object.defineProperty(HTMLElement.prototype, "innerText", getter);
    performance.now = now;
    const selected = a.selection();
    const match = { quote: selected?.quote, same: selected?.match.block === original.match.block,
      height: range.getBoundingClientRect().height, top, drift: range.getBoundingClientRect().top - top };
    const nodes = host.querySelectorAll("[data-block]").length;
    const pending = callbacks.size;
    a.close();
    return { visible, nodes, total: doc.root.children.length, match, blocked, single, batch, drawn,
      remaining: groups.length - reads.length,
      unique: new Set(reads).size === reads.length, pending, canceled: callbacks.size === 0 };
  }, scorroReport(240));
  expect(result).toMatchObject({ visible: true, nodes: result.total, blocked: 0, unique: true,
    canceled: true, match: { quote: "the catalogue", same: true, drift: 0 } });
  expect(result.drawn).toBeGreaterThan(0);
  expect(result.single).toBe(1);
  expect(result.batch).toBeGreaterThan(0);
  expect(result.remaining).toBeGreaterThan(0);
  expect(result.pending).toBe(1);
  expect(result.match.top).toBeGreaterThan(0);
  expect(result.match.top).toBeLessThan(350);
  expect(result.match.height).toBeGreaterThan(0);
  expect(result.batch).toBeLessThanOrEqual(16);
});

test("speculative layout waits on large reports and stops when the reader switches files", async ({ page }) => {
  const harness = await embed(page);
  const tasks = await harness.evaluateHandle(async ({ a, host, controlIdle }, text) => {
    const { callbacks, scheduled } = controlIdle();
    await a.open({ id: "report", revision: "1", text });
    const scheduledOnReady = scheduled();
    const view = host.querySelector(".sc-scroll")!;
    view.scrollTop = view.clientHeight * 10;
    view.dispatchEvent(new Event("scroll"));
    const scheduledOnJump = scheduled();
    view.scrollTop += 100;
    view.dispatchEvent(new Event("scroll"));
    const scheduledOnScroll = scheduled();
    a.close();
    const pendingAfterClose = callbacks.size;
    await a.open({ id: "other", revision: "2", text });
    return { scheduledOnReady, scheduledOnJump, scheduledOnScroll, pendingAfterClose,
      scheduled, pending: () => callbacks.size };
  }, scorroReport(300) + "\n" + "Long passage. ".repeat(700));
  expect(await tasks.evaluate(t => [t.scheduledOnReady, t.scheduledOnJump, t.scheduledOnScroll, t.pendingAfterClose]))
    .toEqual([0, 0, 1, 0]);
  await expect.poll(() => tasks.evaluate(t => t.pending())).toBe(1);
  expect(await tasks.evaluate(t => t.scheduled())).toBe(2);
  await harness.evaluate(({ a }) => a.close());
  expect(await tasks.evaluate(t => t.pending())).toBe(0);
});

test("a drawing reader navigates out of order and fills each block once without moving the selection", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ host, a, createReader, controlIdle }, text) => {
    a.dispose();
    controlIdle();
    let first: HTMLElement | undefined;
    let selected: HTMLElement | undefined;
    let top = 0;
    const events: string[] = [];
    let early = false, dragged = false;
    const reader = createReader(host, { onLink() {}, onState(state) {
      events.push(state.stage);
      if (!state.navigable || state.stage !== "drawing") return;
      const last = reader.find("Exposure 597.3.").matches[0];
      const middle = reader.find("Exposure 310.4.").matches[0];
      if (!reader.reveal(last)) return;
      first = host.querySelector<HTMLElement>(`[data-block="${last.block}"]`)!;
      const view = host.querySelector(".sc-scroll")!;
      early = !!first && reader.document === undefined && view.getAttribute("aria-busy") === "true" &&
        !!host.querySelector("[data-pending]") && !reader.reveal({ ...last, revision: "stale" });
      view.scrollTop = view.scrollHeight / 3;
      const spot = reader.location();
      dragged = !!spot && Number.isInteger(spot.block) && !!host.querySelector(`[data-block="${spot.block}"]`);
      reader.goTo(0);
      reader.reveal(middle);
      selected = host.querySelector<HTMLElement>(`[data-block="${middle.block}"]`)!;
      getSelection()!.selectAllChildren(selected.querySelector("a")!);
      top = selected.getBoundingClientRect().top;
    } });
    const doc = await reader.open({ id: "report", revision: "1", text });
    await new Promise(requestAnimationFrame);
    const blocks = host.querySelectorAll<HTMLElement>("[data-block]");
    return { events, early, dragged, top, moved: Math.abs(top - selected!.getBoundingClientRect().top),
      connected: first?.isConnected && selected!.isConnected, quote: reader.selection()?.quote,
      complete: blocks.length === doc.root.children.length && [...blocks].every((b, i) => Number(b.dataset.block) === i),
      pending: host.querySelectorAll("[data-pending]").length };
  }, scorroReport(600));
  expect(result).toMatchObject({ events: ["loading", "preview", "drawing", "ready"], early: true, dragged: true,
    connected: true, quote: "the catalogue", complete: true, pending: 0 });
  expect(result.top).toBeGreaterThan(0);
  expect(result.top).toBeLessThan(350);
  expect(result.moved).toBeLessThan(3);
});

test("deferred desktop papers let indexed Find reach the end during drawing within the reservation limit", async ({ page }) => {
  const harness = await embed(page);
  const results = await harness.evaluate(async ({ host, a, createReader, controlIdle }) => {
    a.dispose();
    controlIdle();
    const results = [];
    for (const count of [24576, 24577]) {
      let early = false;
      const reader = createReader(host, { onState(state) {
        if (state.stage !== "drawing" || !state.navigable) return;
        const hit = reader.find("Hawthorn").matches[0];
        early = hit.block === count - 1 && reader.reveal(hit) && !!host.querySelector("[data-pending]");
      } });
      const text = "# Paper\n\n" + "A sentence.\n\n".repeat(count - 2) + "Final reference Hawthorn.";
      const doc = await reader.open({ id: "paper", revision: String(count), text });
      results.push({ early, blocks: doc.root.children.length, deferred: !!host.querySelector(".sc-long"),
        complete: !host.querySelector("[data-pending]") && reader.find("Hawthorn").matches.length === 1 });
      reader.dispose();
    }
    return results;
  });
  expect(results).toEqual([
    { early: true, blocks: 24576, deferred: true, complete: true },
    { early: false, blocks: 24577, deferred: true, complete: true },
  ]);
});

test("replacing a navigable drawing rejects the unfinished open and cancels reserved groups", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ host, a, createReader, controlIdle }, text) => {
    a.dispose();
    const { callbacks } = controlIdle();
    let next: Promise<unknown> | undefined;
    const reader = createReader(host, { onState(state) {
      if (state.stage !== "drawing" || !state.navigable) return;
      reader.reveal(reader.find("Exposure 310.4.").matches[0]);
      next = reader.open({ id: "other", revision: "2", text: "# New article" });
    } });
    const error = await reader.open({ id: "first", revision: "1", text }).then(() => "resolved", e => e.name);
    await next;
    await new Promise(requestAnimationFrame);
    return { error, text: host.textContent, pending: callbacks.size, revision: reader.document?.input.revision };
  }, scorroReport(400));
  expect(result).toEqual({ error: "AbortError", text: "New article", pending: 0, revision: "2" });
});

test("copy during a jump includes intervening passages and keeps unrelated groups pending", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ host, a, createReader, controlIdle }, text) => {
    a.dispose();
    controlIdle();
    let copied = false, local = false, partial = false;
    const reader = createReader(host, { onState(state) {
      if (state.stage !== "drawing" || !state.navigable) return;
      const mid = reader.find("Exposure 197.2.").matches[0];
      reader.reveal(mid);
      const end = host.querySelector(`[data-block="${mid.block}"]`)!;
      const selection = getSelection()!;
      selection.selectAllChildren(end);
      const before = host.querySelectorAll("[data-pending]").length;
      end.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }));
      local = before > 0 && host.querySelectorAll("[data-pending]").length === before;
      selection.setBaseAndExtent(host.querySelector("h1")!, 0, end, end.childNodes.length);
      const clipboardData = new DataTransfer();
      end.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
      const contents = clipboardData.getData("text/plain");
      copied = contents.includes("Exposure 107.3.") && contents.includes("Exposure 197.2.") &&
        !contents.includes("Exposure 197.3.") && contents.includes("\\sum");
      partial = !!host.querySelector("[data-pending]") && !reader.selection();
      selection.removeAllRanges();
    } });
    await reader.open({ id: "partial", revision: "v", text });
    return { copied, local, partial };
  }, scorroReport(400));
  expect(result).toEqual({ copied: true, local: true, partial: true });
});

test("a quick switch followed by a middle jump still prepares the last screen for native Find", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ host, a, createReader, controlIdle }, { text, target }) => {
    a.dispose();
    controlIdle();
    let jumped = false;
    const reader = createReader(host, { onState(state) {
      if (state.id === "second" && state.navigable && state.stage === "drawing") {
        jumped = reader.reveal(reader.find("Exposure 384.3.").matches[0]);
      }
    } });
    await reader.open({ id: "first", revision: "v", text });
    await reader.open({ id: "second", revision: "v", text });
    const end = host.querySelector("article")!.lastElementChild!;
    if (!window.find(target)) throw Error("Missing reference");
    const range = getSelection()!.getRangeAt(0);
    range.startContainer.parentElement!.scrollIntoView({ block: "center" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const box = range.getBoundingClientRect(), pane = host.querySelector(".sc-scroll")!.getBoundingClientRect();
    return { jumped, prepared: end.matches(".sc-long > .sc-arrival"), visible: box.top < pane.bottom && box.bottom > pane.top };
  }, { text: scorroReport(500), target: LAST_REFERENCE });
  expect(result).toEqual({ jumped: true, prepared: true, visible: true });
});

test("long pages preserve paper-specific selection on links and override an embedding page's colors", async ({ page }) => {
  const harness = await embed(page);
  const open = async (id: string) => harness.evaluate(async ({ a, controlIdle }, { id, text }) => {
    controlIdle();
    await a.open({ id, revision: "1", text });
  }, { id, text: scorroReport(100) });
  const styles = () => harness.evaluate(({ host }) => {
    const colors = (selector: string) => {
      const style = getComputedStyle(host.querySelector(selector)!, "::selection");
      return [style.backgroundColor, style.color];
    };
    return { inherited: !!host.querySelector(".sc-inherit-selection"), page: colors("article"),
      bold: colors(".sc-batch strong"), link: colors(".sc-batch a"), formula: colors(".scorro-math") };
  });
  await open("one");
  const light = await styles();
  expect(light).toMatchObject({ inherited: true, link: light.page, bold: light.page });
  expect(light.formula[0]).toBe("rgba(0, 0, 0, 0)");
  await harness.evaluate(({ a }) => a.setAppearance({ theme: "deep" }));
  const dark = await styles();
  expect(dark.page).not.toEqual(light.page);
  expect(dark).toMatchObject({ link: dark.page, bold: dark.page });
  await page.addStyleTag({ content: "::selection { background: red; color: purple; }" });
  await open("two");
  expect(await styles()).toMatchObject({ inherited: false, page: dark.page, link: dark.page, bold: dark.page });
});

test("disposing an old mount twice cannot clear a new revision in the same host", async ({ page }) => {
  const harness = await embed(page);
  const text = await harness.evaluate(async ({ a, host }) => {
    a.dispose();
    const path = "/packages/engine/src/reader.ts";
    const { mountPage } = await import(path) as typeof import("../packages/engine/src/reader");
    const article = document.createElement("article");
    host.append(article);
    const stop = mountPage(article, host, { id: "first", revision: "1", text: "First" }, () => {});
    stop();
    await new Promise<void>((resolve, reject) => {
      mountPage(article, host, { id: "second", revision: "1", text: "Second" }, state => {
        if (state.stage === "ready") resolve();
        if (state.stage === "failed") reject(Error(state.error));
      });
    });
    stop();
    return article.textContent;
  });
  expect(text).toBe("Second");
});

test("a desktop prose preview appears before worker delivery and cannot publish a stale revision", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle, states }) => {
    controlIdle();
    const text = "# Opening\n\nA **bright** start.\n\n" + "Long introduction. ".repeat(2000);
    const start = (id: string) => a.open({ id, revision: "1", text }).then(() => "ready", error => error.name);
    const pending = start("first");
    // No worker message task can run during these microtasks.
    await Promise.resolve();
    const preview = host.querySelector("p strong")?.textContent;
    const unavailable = !a.document && !a.goTo(1) && a.find("bright").truncated;
    const next = start("second");
    const final = a.open({ id: "final", revision: "1", text: "Only the replacement." });
    const canceled = await Promise.all([pending, next]);
    await final;
    const current = host.querySelector("article")?.textContent;
    const stale = states.some(s => s.id === "second" && s.stage !== "loading");
    Object.defineProperty(navigator, "deviceMemory", { value: 4, configurable: true });
    const constrained = start("small");
    await Promise.resolve();
    const deferred = !host.querySelector("p");
    a.close();
    return { preview, unavailable, stale, current, canceled, deferred, closed: await constrained };
  });
  expect(result).toEqual({ preview: "bright", unavailable: true, current: "Only the replacement.", stale: false,
    canceled: ["AbortError", "AbortError"], deferred: true, closed: "AbortError" });
});

test("a paper can show its introduction before resolving late bibliography links", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle, links }) => {
    controlIdle();
    const citation = "[12, 15–17]";
    const text = ["# Paper", "See García [17].", "$$\nx^2\n$$",
      ...Array.from({ length: 340 }, (_, i) =>
        `## ${i + 1}. Results\n\nWe repeated the **experiment** in 東京 [17].\r\nSee García ${citation} for additional data.`),
      "## Sources", "[17]: https://example.org/17"].join("\n\n");
    const ready = a.open({ id: "paper", revision: "1", text });
    await Promise.resolve();
    const lead = host.querySelector("p")!;
    const preview = lead.textContent;
    getSelection()!.setBaseAndExtent(lead.firstChild!, 0, lead.firstChild!, 3);
    const provisional = !a.selection() && !host.querySelector("a, [role=link]") && !a.document;
    getSelection()!.removeAllRanges();
    await ready;
    const refs = host.querySelectorAll<HTMLElement>("p a, p [role=link]");
    refs[refs.length - 1].click();
    const hits = a.find(citation).matches;
    const last = hits.at(-1)!;
    const jumped = a.reveal(last);
    const node = host.querySelector(`p[data-block="${last.block}"]`)!.lastChild as Text;
    const from = node.data.indexOf(citation);
    getSelection()!.setBaseAndExtent(node, from, node, from + citation.length);
    const anchor = a.selection();
    return { preview, provisional, references: refs.length, href: links[0]?.href, hits: hits.length, jumped,
      quote: anchor?.quote, exact: anchor?.ranges[0].start === text.lastIndexOf(citation) };
  });
  expect(result).toEqual({ preview: "See García [17].", provisional: true, references: 341, href: "https://example.org/17",
    hits: 340, jumped: true, quote: "[12, 15–17]", exact: true });
});

test("formatted prose keeps native text without live equation collections on unrelated blocks", async ({ page }) => {
  const harness = await embed(page);
  const check = await harness.evaluate(async ({ a, host }) => {
    const get = Element.prototype.getElementsByClassName;
    let unrelated = 0;
    Element.prototype.getElementsByClassName = function (name) {
      const list = get.call(this, name);
      if (name === "scorro-math" && this.matches("p") && !list.length) unrelated++;
      return list;
    };
    try {
      const text = "Plain **marked** words beside [a link](/reading).\n\n".repeat(50) + "Check $x_i$.";
      await a.open({ id: "notes", revision: "1", text });
      const first = host.querySelector("p")!;
      const strong = first.querySelector("strong")!;
      const link = first.querySelector("a")!;
      const selection = getSelection()!;
      selection.setBaseAndExtent(strong.firstChild!, 0, link.firstChild!, 6);
      return { quote: a.selection()?.quote, link: link.getAttribute("role"), unrelated,
        math: host.querySelectorAll("p .scorro-math").length,
        nodes: Array.from(first.childNodes, node => node.nodeName) };
    } finally {
      Element.prototype.getElementsByClassName = get;
    }
  });
  expect(check).toEqual({ quote: "marked words beside a link", link: "link", unrelated: 0, math: 1,
    nodes: ["#text", "STRONG", "#text", "A", "#text"] });
});

test("a preview spanning two frames announces the provisional stage once", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, states, controlIdle }) => {
    controlIdle();
    const originalFrame = window.requestAnimationFrame, now = performance.now;
    let next: FrameRequestCallback | undefined;
    let time = 0;
    // Spend the full slice on the heading. Run the second frame before
    // any worker task can deliver the authoritative document.
    performance.now = () => time += 10;
    window.requestAnimationFrame = callback => { next = callback; return 1; };
    try {
      const text = "# Opening\n\nA short paragraph.\n\n" + "Long introduction. ".repeat(2000);
      const open = a.open({ text, id: "split", revision: "1" }).catch(error => error.name);
      await Promise.resolve();
      const first = host.querySelectorAll("[data-block]").length;
      next!(time);
      await Promise.resolve();
      const second = host.querySelectorAll("[data-block]").length;
      a.close();
      return { first, second, stages: states.map(state => state.stage), closed: await open };
    } finally {
      window.requestAnimationFrame = originalFrame;
      performance.now = now;
    }
  });
  expect(result).toEqual({ first: 1, second: 2, stages: ["loading", "preview"], closed: "AbortError" });
});

test("readers reuse complete models without a worker and reject previews or copies before replacement", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, b, states, host }, text) => {
    const input = { id: "log", revision: "1", text };
    const model = await b.open(input);
    const load = (path: string) => import(path);
    const { previewDocument } = await load("/packages/engine/src/loader.ts") as typeof import("../packages/engine/src/loader");
    const preview = previewDocument(input)!;
    const { parseDocument } = await load("/packages/engine/src/core.ts") as typeof import("../packages/engine/src/core");
    const parsed = parseDocument({ id: "other", revision: "1", text: "# Local\n\nAlready parsed." });
    const failed = (p: Promise<unknown>) => p.then(() => "unexpected success", e => e.name);
    const worker = window.Worker;
    let workers = 0;
    window.Worker = class extends worker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        workers++;
        super(...args);
      }
    };
    try {
      const controller = new AbortController();
      const pending = failed(a.open(model, controller.signal));
      controller.abort();
      const same = await a.open(model) === model;
      const sync = await b.open(parsed) === parsed && b.find("Already").matches.length === 1;
      const copy = await failed(a.open({ ...model }));
      const partial = await failed(a.open(preview));
      const changed = await failed(a.open({ ...input, text: "Different" }));
      b.dispose();
      const hit = a.find("Hawthorn").matches[0];
      return { workers, same, sync, copy, partial, changed, canceled: await pending, stages: states.map(s => s.stage),
        intact: a.document === model && a.reveal(hit) && !!host.querySelector("a") };
    } finally { window.Worker = worker; }
  }, scorroReport(80));
  expect(result).toEqual({ workers: 0, same: true, sync: true, copy: "TypeError", partial: "TypeError", changed: "Error",
    canceled: "AbortError", stages: ["loading", "drawing", "ready"], intact: true });
  await expect(page.getByText(LAST_REFERENCE)).toBeInViewport();
});

test("updating a paragraph preserves both panes and moves selection and link ownership to the new revision", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, b, host, links, states }) => {
    const text = "# Notes\n\nA short **sentence** about [a map][map].\n\n| Item |\n| --- |\n| Beacon |\n\n[map]: map.md";
    const first = await a.open({ id: "draft", revision: "1", text });
    await b.open(first);
    const oldMatch = a.find("short").matches[0], place = a.location()!;
    const p = host.querySelector("p")!, leaf = p.firstChild!, cell = host.querySelector("td")!.firstChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(cell, 0, cell, 6);
    const initial = a.selection()!;
    states.length = 0;
    const next = { id: "draft", revision: "2", text: text.replace("short", "much longer 🐦") };
    const doc = await a.update(next);
    const anchor = a.selection()!;
    host.querySelector<HTMLElement>('[role="link"]')!.click();
    const match = a.find("longer").matches[0];
    const visible = a.reveal(match);
    selection.setBaseAndExtent(leaf, 2, leaf, 6);
    const edited = a.selection();
    const other = document.querySelector("aside p")!.firstChild!;
    selection.setBaseAndExtent(other, 2, other, 7);
    return { same: leaf === host.querySelector("p")!.firstChild && cell.isConnected,
      old: b.selection()?.quote, edited: edited?.quote, quote: anchor.quote, revision: anchor.revision,
      offset: anchor.ranges[0].start === next.text.indexOf("Beacon"), previous: initial.ranges[0].start === text.indexOf("Beacon"),
      stale: a.reveal(oldMatch) || a.restore(place), visible, links, stages: states.map(s => s.stage),
      oldCount: a.find("short").matches.length, peer: b.document === first, current: a.document === doc };
  });
  expect(result).toEqual({ same: true, old: "short", edited: "much", quote: "Beacon", revision: "2",
    offset: true, previous: true, stale: false, visible: true, stages: ["ready"], oldCount: 0, peer: true, current: true,
    links: [expect.objectContaining({ href: "map.md", revision: "2", id: "draft" })] });
});

test("updates validate revisions, preserve canceled work and fully reopen structural changes", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, states }) => {
    const input = { id: "draft", revision: "a", text: "First sentence." };
    const first = await a.update(input);
    const next = { ...input, revision: "b", text: "Another sentence." };
    const error = await a.update({ ...next, revision: "a" }).catch(e => e.message);
    const aborted = await a.update(next, AbortSignal.abort()).catch(e => e.name);
    const preserved = a.document === first && await a.update(input) === first;
    const obsolete = a.update(next);
    const current = a.update({ ...next, revision: "c", text: "Final sentence." });
    await Promise.all([obsolete, current]);
    const p = host.querySelector("p")!;
    const changed = await a.update({ ...input, revision: "d", text: "# New heading" });
    a.dispose();
    return { error, aborted, preserved, stale: states.some(s => s.revision === "b"),
      stages: states.filter(s => s.revision === "d").map(s => s.stage),
      heading: changed.headings[0]?.title, replaced: !p.isConnected,
      disposed: await a.update(input).catch(e => e.message) };
  });
  expect(result).toEqual({ error: "Changed text requires a new revision", aborted: "AbortError", preserved: true,
    stale: false, stages: ["loading", "ready"], heading: "New heading", replaced: true, disposed: "Reader has been disposed" });
});

test("updates keep an untouched phrase selected in the edited text node and rebuild image metadata", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }) => {
    const first = { id: "notes", revision: "1", text: "The old object in the harbour." };
    await a.open(first);
    const leaf = host.querySelector("p")!.firstChild!;
    const at = first.text.indexOf("harbour");
    document.getSelection()!.setBaseAndExtent(leaf, at, leaf, at + 7);
    const next = { ...first, revision: "2", text: first.text.replace("old", "newly discovered") };
    await a.update(next);
    const selected = a.selection();
    const withImage = { ...first, revision: "3", text: first.text + "\n\n![Chart](chart.png)" };
    await a.open(withImage);
    const image = host.querySelector(".scorro-image")!;
    await a.update({ ...withImage, revision: "4", text: withImage.text.replace("old", "new") });
    return { quote: selected?.quote, correct: selected?.ranges[0].start === next.text.indexOf("harbour"),
      replaced: !image.isConnected && !!host.querySelector(".scorro-image") };
  });
  expect(result).toEqual({ quote: "harbour", correct: true, replaced: true });
});

test("structural edits preserve untouched nodes, move links and reindex a later cell in one pane", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, b, host, states, links }) => {
    const source = (body: string) => ["# Start", "[Jump](#end)", body, "## End", "| Name |\n| --- |\n| Harbour |"]
      .filter(Boolean).join("\n\n");
    const first = await a.open({ id: "doc", revision: "0", text: source("Text.") });
    await b.open(first);
    const link = host.querySelector("a")!, heading = host.querySelector("h2")!;
    const cell = host.querySelector("td")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(cell, 0, cell, 7);
    const oldMatch = a.find("Harbour").matches[0];
    states.length = 0;
    const jumps = [];
    for (const [i, body] of ["Text.\n\nAdded.", "## End", "## Renamed\n\n- First\n- Second",
      "## Renamed\n\n- First\n- Third", "| A |\n| --- |\n| Extra |", "", "Final."].entries()) {
      const text = source(body), revision = String(i + 1);
      const doc = await a.update({ id: "doc", revision, text });
      const selected = a.selection();
      if (!heading.isConnected || !link.isConnected || !cell.isConnected || selected?.quote !== "Harbour" ||
          selected.revision !== revision || selected.ranges[0].start !== text.indexOf("Harbour") ||
          a.find("Harbour").matches[0].block !== selected.match.block) throw Error("Lost selection at " + i);
      if (i === 1 && heading.dataset.anchor !== "end-1") throw Error("Duplicate slug");
      if (i === 3 && host.querySelector("li:last-child")?.textContent !== "Third") throw Error("Old list");
      if (i === 4 && host.querySelector("td")?.textContent !== "Extra") throw Error("Old table");
      link.click();
      const target = links.at(-1)!;
      if (target.revision !== revision || target.block !== doc.headings.find(h => h.id === "end")?.block)
        throw Error("Stale target");
      jumps.push(target.block);
    }
    return { jumps, stages: states.map(s => s.stage), old: b.document === first && b.find("Text.").matches.length,
      stale: a.reveal(oldMatch), final: a.find("Final.").matches.length };
  });
  expect(result).toEqual({ jumps: [4, 2, 4, 4, 3, 2, 3], stages: Array(7).fill("ready"), old: 1, stale: false, final: 1 });
});

test("edited tasks retain exact selections and links use only their own page's navigation", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, b, host, links }) => {
    const input = (body: string, revision: string) => ({ id: "tasks", revision, text:
      "# Notes\n\n[Keep](/old)\n\n" + body + "\n\n## End" });
    const first = await a.open(input("Before.", "0"));
    await b.open(first);
    const keep = host.querySelector("a")!;
    const tasks = "- [x] **東京** [Jump](#end \"go\")\n- [ ] [blocked](javascript:alert)\n- [X] [Mail](mailto:x@example.org)";
    await a.update(input(tasks, "1"));
    await b.update(input(tasks, "1"));
    const jump = host.querySelector("li a") as HTMLAnchorElement;
    const leaf = host.querySelector("li strong")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(leaf, 0, leaf, 2);
    const selected = a.selection();
    jump.click();
    const second = await a.update(input(tasks.replace("[x]", "[ ]").replace("#end", "/new"), "2"));
    jump.click();
    host.querySelector("li a")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    keep.click();
    const checks = Array.from(host.querySelectorAll<HTMLInputElement>("li input"));
    return { active: keep.isConnected, quote: selected?.quote, from: selected?.ranges[0].start,
      expected: second.input.text.indexOf("東京"), oldTitle: jump.title,
      checked: checks.map(c => c.disabled && c.checked), links: links.map(l => [l.href, l.revision, l.block ?? null]),
      actions: host.querySelectorAll("li a").length, hrefs: document.querySelectorAll("[href]:not(link)").length,
      other: document.querySelectorAll("aside a").length };
  });
  expect(result).toEqual({ active: true, quote: "東京", from: result.expected, expected: result.expected,
    oldTitle: "go", checked: [false, false, true], links: [["#end", "1", 3], ["/new", "2", null], ["/old", "2", null]],
    actions: 2, hrefs: 0, other: 0 });
});

test("editing quoted code preserves the page and maps repeated text past its container prefixes", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }) => {
    const input = (body: string, revision: string) => ({ id: "code", revision,
      text: "# Notes\n\n" + body + "\n\nTail." });
    await a.open(input("Before.", "0"));
    const title = host.querySelector("h1")!;
    const body = "> ~~~~js title=match\n> match\n>   match\n> ~~~~";
    const next = await a.update(input(body, "1"));
    const code = host.querySelector("pre code")!;
    const leaf = code.firstChild!;
    const start = leaf.textContent!.lastIndexOf("match");
    document.getSelection()!.setBaseAndExtent(leaf, start, leaf, start + 5);
    const anchor = a.selection();
    const typed = await a.update(input(body.replace("  match", "  edited"), "2"));
    const before = { stable: title.isConnected, old: next.input.text === input(body, "1").text,
      exact: anchor?.ranges[0].start === next.input.text.lastIndexOf("match"), quote: anchor?.quote,
      hits: a.find("match").matches.length, edited: a.find("edited").matches.length,
      detached: !code.isConnected, revision: typed.input.revision };
    await a.update(input("~~~~js\nmatch\n~~~", "3"));
    return { ...before, reopened: !title.isConnected, swallowed: host.querySelector("pre code")!.textContent!.includes("Tail.") };
  });
  expect(result).toEqual({ stable: true, old: true, exact: true, quote: "match", hits: 1, edited: 1,
    detached: true, revision: "2", reopened: true, swallowed: true });
});

test("local HTML edits stay literal and searchable while open blocks trigger a fresh parse", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }) => {
    const input = (body: string, revision: string) => ({
      id: "literal", revision, text: "# Start\n\n" + body + "\n\n## Tail",
    });
    await a.open(input("Change me.", "0"));
    const title = host.querySelector("h1")!;
    const sample = '<div>\n<img src="never.png" onerror="throw 1">\n</div>\n\nSee <b>ab</b>.';
    await a.update(input(sample, "1"));
    const inline = host.querySelector("p .scorro-source")!;
    const leaf = inline.firstChild!;
    document.getSelection()!.setBaseAndExtent(leaf, 0, leaf, 3);
    const selection = a.selection();
    const wrapper = document.createElement("span");
    wrapper.append(leaf);
    inline.append(wrapper);
    document.getSelection()!.setBaseAndExtent(leaf, 0, leaf, 3);
    const rejected = !a.selection();
    inline.replaceChildren(leaf);
    const patched = { same: title.isConnected, literal: host.textContent!.includes("never.png"),
      elements: host.querySelectorAll("img,b").length, hits: a.find("never.png").matches.length,
      quote: selection?.quote, start: selection?.ranges[0].start, expected: a.document!.input.text.indexOf("<b>") };
    const next = await a.update(input("<!-- open", "2"));
    return { patched, rejected, detached: !title.isConnected, headings: next.headings.length,
      tail: host.querySelector("h2") !== null };
  });
  expect(result.patched).toEqual({ same: true, literal: true, elements: 0, hits: 1,
    quote: "<b>", start: result.patched.expected, expected: expect.any(Number) });
  expect(result).toMatchObject({ rejected: true, detached: true, headings: 1, tail: false });
});

test("syntax colors respect the fence language, selection, theme and pane lifetime", async ({ page }) => {
  const harness = await embed(page);
  const sample = '# Example\n\n~~~RS\npub fn answer() -> i32 { 42 } // 東京\n~~~\n\nTail.';
  const original = await harness.evaluateHandle(async ({ a, b, host }, text) => {
    await a.open({ id: "syntax", revision: "1", text });
    await b.open({ id: "py", revision: "1", text: '~~~py\ndef greet(): return "<script>"\n~~~' });
    const leaf = host.querySelector("pre code")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(leaf, 4, leaf, 13);
    return leaf;
  }, sample);
  const highlighted = () => page.evaluate(() => {
    const output: Record<string, string[]> = {};
    for (const [name, layer] of CSS.highlights) {
      if (!name.startsWith("scorro-code-")) continue;
      output[name.slice(12)] = [...layer].map(r =>
        r.startContainer.textContent!.slice(r.startOffset, r.endOffset)).sort();
    }
    return output;
  });
  await expect.poll(highlighted).toMatchObject({ keyword: ["def", "fn", "pub", "return"],
    literal: ["42"], string: ['"<script>"'], comment: ["// 東京"] });
  const result = await harness.evaluate(({ a, host }, leaf) => {
    const code = host.querySelector("pre code")!;
    const color = () => getComputedStyle(code, "::highlight(scorro-code-keyword)").color;
    const light = color();
    a.setAppearance({ theme: "deep" });
    const selected = a.selection();
    return { dark: color(), light, same: code.childNodes.length === 1 && code.firstChild === leaf,
      hit: a.find("fn answer").matches.length, quote: selected?.quote, start: selected?.ranges[0].start,
      text: document.getSelection()?.toString(), script: !!document.querySelector("aside script") };
  }, original);
  expect(result).toEqual({ dark: "rgb(255, 158, 186)", light: "rgb(144, 52, 98)", same: true, hit: 1,
    quote: "fn answer", text: "fn answer", start: sample.indexOf("fn answer"), script: false });
  const heading = await page.locator("main h1").elementHandle();
  await harness.evaluate(({ a }) => a.update({ id: "syntax", revision: "2",
    text: "# Example\n\n~~~ts\nconst id: number = 123;\n~~~\n\nTail." }).then(() => {}));
  await expect.poll(highlighted).toMatchObject({ keyword: ["const", "def", "return"], literal: ["123"] });
  expect(await heading!.evaluate(h => h.isConnected)).toBe(true);
  await harness.evaluate(({ a }) => a.dispose());
  expect(await highlighted()).toMatchObject({ keyword: ["def", "return"] });
  await harness.evaluate(({ b }) => b.close());
  expect(await highlighted()).toEqual({});
});

test("syntax colors follow the visible blocks as Find navigates a long page", async ({ page }) => {
  const harness = await embed(page);
  await harness.evaluate(async ({ a }) => {
    const text = "~~~js\nconst first = 42;\n~~~\n\n" + "Paragraph.\n\n".repeat(100) +
      "~~~py\ndef last(): pass\n~~~";
    await a.open({ id: "scroll", revision: "1", text });
  });
  const keywords = () => page.evaluate(() => Array.from(CSS.highlights.get("scorro-code-keyword") ?? [],
    r => r.startContainer.textContent!.slice(r.startOffset, r.endOffset)));
  await expect.poll(keywords).toEqual(["const"]);
  for (const [query, expected] of [["def last", ["def", "pass"]], ["const first", ["const"]]] as const) {
    expect(await harness.evaluate(({ a }, q) => a.reveal(a.find(q).matches[0]), query)).toBe(true);
    await expect.poll(keywords).toEqual(expected);
  }
});

test("syntax colors skip unknown, oversized and unlabelled blocks and retire stale work", async ({ page }) => {
  const harness = await embed(page);
  const idle = await harness.evaluateHandle(async ({ a, controlIdle }) => {
    const idle = controlIdle();
    await a.open({ id: "syntax", revision: "1", text: "~~~js\nconst n = 1;\n~~~" });
    return idle;
  });
  await expect.poll(() => idle.evaluate(i => i.scheduled())).toBeGreaterThan(0);
  await harness.evaluate(async ({ a }) => {
    const text = ["~~~unknown-xyz\nconst n = 1;\n~~~", "~~~\nconst n = 1;\n~~~",
      "~~~js\nconst n = 1;" + " ".repeat(32768) + "\n~~~"].join("\n\n");
    await a.open({ id: "syntax", revision: "2", text });
  });
  await idle.evaluate(i => i.tick(() => 50));
  await expect(page.locator("pre code")).toHaveCount(3);
  expect(await page.evaluate(() => Array.from(CSS.highlights.keys()).filter(n => n.startsWith("scorro-code-")))).toEqual([]);
});

test("bounded worker edits abort without displacing a newer revision", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, states }) => {
    const input = { id: "log", revision: "a", text: "# Header\n\nOld sentence.\n\nTail." };
    const first = await a.open(input);
    const h = host.querySelector("h1")!;
    const change = { ...input, revision: "b", text: input.text.replace("Old sentence.", "- One\n- Two") };
    const controller = new AbortController();
    const canceled = a.update(change, controller.signal).catch(e => e.name);
    controller.abort();
    const aborted = await canceled;
    const unchanged = a.document === first && h.isConnected;
    const pending = a.update(change).catch(e => e.name);
    const latest = await a.update({ ...input, revision: "c", text: input.text.replace("Old", "New") });
    const superseded = await pending;
    const updated = h.isConnected && latest === a.document;
    const closed = a.update(change).catch(e => e.name);
    a.close();
    return { aborted, unchanged, superseded, updated, closed: await closed, stale: states.some(s => s.revision === "b") };
  });
  expect(result).toEqual({ aborted: "AbortError", unchanged: true, superseded: "AbortError", updated: true,
    closed: "AbortError", stale: false });
});

test("grouped edits preserve the visible passage and native Find through later blocks", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }, text) => {
    const input = { id: "report", revision: "1", text };
    await a.open(input);
    const target = a.find("Observation 110").matches[0];
    a.goTo(target.block);
    await new Promise(requestAnimationFrame);
    const heading = host.querySelector<HTMLElement>('[data-block="' + target.block + '"]')!;
    const top = heading.getBoundingClientRect().top;
    const next = text.replace("## Observation 89", "Added paragraph.\n\n## Observation 89");
    await a.update({ ...input, revision: "2", text: next });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const distance = Math.abs(heading.getBoundingClientRect().top - top);
    const shifted = a.find("Observation 110").matches[0];
    document.getSelection()!.removeAllRanges();
    const found = (window as Window & typeof globalThis & { find: (s: string) => boolean }).find("Hawthorn observatory archive");
    const selected = a.selection();
    return { same: heading.isConnected, distance, found, shifted: shifted.block === target.block + 1 &&
      heading.dataset.block === String(shifted.block), mapped: selected?.ranges[0].start === next.indexOf("Hawthorn"),
      reveal: a.reveal(shifted), stale: a.reveal(target) };
  }, scorroReport(160));
  expect(result).toMatchObject({ same: true, found: true, shifted: true, mapped: true, reveal: true, stale: false });
  expect(result.distance).toBeLessThan(3);
});

test("structural updates shift footnote targets and reopen when heading slugs conflict", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, links, states }) => {
    const input = { id: "log", revision: "1", text: "# Notes\n\nSee this.[^one]\n\nTail.\n\n[^one]: The note." };
    await a.open(input);
    const ref = host.querySelector<HTMLElement>("sup a")!;
    const text = input.text.replace("Tail.", "Added.\n\nTail.");
    await a.update({ ...input, revision: "2", text });
    ref.click();
    const preserved = ref.isConnected;
    states.length = 0;
    await a.update({ ...input, revision: "3", text: text.replace("Added.", "## fn-one") });
    host.querySelector<HTMLElement>("sup a")!.click();
    return { preserved, href: links.map(l => l.href), blocks: links.map(l => l.block),
      revisions: links.map(l => l.revision), reopened: !ref.isConnected && states[0].stage === "loading" };
  });
  expect(result).toEqual({ preserved: true, href: ["#fn-one", "#fn-one-"], blocks: [4, 4], revisions: ["2", "3"], reopened: true });
});

test("simple row edits preserve native selections and do not start another worker", async ({ page }) => {
  const harness = await embed(page);
  let workers = 0;
  page.on("worker", () => workers++);
  const result = await harness.evaluate(async ({ a, host }) => {
    const initial = "# Report\n\n- Check `sensor`.\n- Keep this.\n\n| Name | Unit |\n| --- | ---: |\n| Speed | `mph` |\n| Length | cm |\n\nEnd.";
    await a.open({ id: "log", revision: "0", text: initial });
    const li = host.querySelector("li:last-child p")!.firstChild!;
    const td = host.querySelector("tbody tr:last-child td")!.firstChild!;
    const selection = document.getSelection()!;
    const hits = [];
    let text = initial;
    for (const [i, [from, to]] of [
      ["- Keep", "- Calibrate.\n- Keep"], ["- Calibrate.\n", ""],
      ["| Length", "| Time | seconds |\n| Length"], ["| Time | seconds |\n", ""],
    ].entries()) {
      const node = i < 2 ? li : td, query = i < 2 ? "Keep" : "Length";
      selection.setBaseAndExtent(node, 0, node, query.length);
      text = text.replace(from, to);
      const revision = String(i + 1);
      await a.update({ id: "log", revision, text });
      const selected = a.selection();
      if (!li.isConnected || !td.isConnected || selected?.quote !== query || selected.revision !== revision ||
          selected.ranges[0].start !== text.indexOf(query)) throw Error("Stale row at " + revision);
      hits.push(a.find(i < 2 ? "Calibrate" : "seconds").matches.length);
    }
    return hits;
  });
  expect(result).toEqual([1, 0, 1, 0]);
  expect(workers).toBe(1);
});

test("a detached cell cannot recover its old identity after a row replacement", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }) => {
    const input = { id: "log", revision: "1", text: "# Log\n\n| Name | Count |\n| --- | --- |\n| Oak | 1 |\n| Elm | 2 |" };
    await a.open(input);
    const stale = host.querySelector("td")!;
    const grid = host.querySelector("table")!;
    await a.update({ ...input, revision: "2", text: input.text.replace("Oak | 1", "Oak | 3") });
    const valid = host.querySelector("td")!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(valid.firstChild!, 0, valid.firstChild!, 3);
    const quote = a.selection()?.quote;
    valid.replaceWith(stale);
    selection.setBaseAndExtent(stale.firstChild!, 0, stale.firstChild!, 3);
    return { kept: grid.isConnected, quote, rejected: !a.selection() };
  });
  expect(result).toEqual({ kept: true, quote: "Oak", rejected: true });
});

test("table patches stage only changed rows and keep original selection coordinates", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host }) => {
    let text = "# Log\n\n| Name | Unit |\n| --- | ---: |\n" +
      Array.from({ length: 12 }, (_, i) => "| Key " + i + " | " + i + " |").join("\n") + "\n\nEnd.";
    let revision = 0;
    const input = () => ({ id: "log", text, revision: String(revision) });
    await a.open(input());
    const grid = host.querySelector("table")!;
    const cell = grid.rows[10].cells[0];
    document.getSelection()!.setBaseAndExtent(cell.firstChild!, 0, cell.firstChild!, 5);
    const create = document.createElement.bind(document);
    let rows = 0;
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      if (tag === "tr") rows++;
      return create(tag, options);
    }) as typeof document.createElement;
    const counts = [];
    try {
      for (const [from, to] of [
        ["| Key 1 | 1 |", "| Key 1 | **changed** |"],
        ["| Key 1 | **changed** |", "| Key 1 | 1 |"],
        ["| Key 4 |", "| Added | 12 |\n| Key 4 |"],
        ["| Added | 12 |\n", ""],
        ["| Key 2 | 2 |", "| Key 2 | `x\\|y` |"],
      ]) {
        rows = 0;
        revision++;
        text = text.replace(from, to);
        await a.update(input());
        const selected = a.selection();
        if (!grid.isConnected || !cell.isConnected || selected?.quote !== "Key 9" ||
          selected.revision !== String(revision) || selected.ranges[0].start !== text.indexOf("Key 9"))
          throw Error("Lost selection at " + revision);
        counts.push(rows);
      }
    } finally {
      document.createElement = create;
    }
    const value = grid.rows[3].cells[1];
    return { counts, aligned: value.style.textAlign, code: value.querySelector("code")?.textContent,
      hit: a.find("x|y").matches.length, length: grid.rows.length };
  });
  expect(result).toMatchObject({ aligned: "right", code: "x|y", hit: 1, length: 13 });
  expect(result.counts.every(n => n <= 2)).toBe(true);
});

test("duplicate rows, moved cells and header changes retire the old table", async ({ page }) => {
  const harness = await embed(page);
  await harness.evaluate(async ({ a, host }) => {
    const original = "# Log\n\n| A | B |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |\n| d | 4 |\n\nEnd.";
    for (const [i, text] of [
      original.replace("| b | 2 |", "| b | 2 |\n| b | 2 |"),
      original.replace("| c | 3 |", "| c | 30 |"),
      original.replace("| --- | --- |", "| --- | ---: |"),
      original.replace("| d | 4 |", "| d | 40 |"),
    ].entries()) {
      const id = "table-" + i;
      await a.open({ id, text: original, revision: "0" });
      const grid = host.querySelector("table")!;
      const stale = grid.rows[1].cells[0];
      if (i === 1) grid.rows[1].append(stale);
      if (i === 3) grid.rows[0].cells[0].replaceWith(grid.rows[0].cells[0].cloneNode(true));
      await a.update({ id, text, revision: "1" });
      if (grid.isConnected) throw Error("Kept unsafe table " + i);
      const updated = host.querySelector("table")!;
      if (i === 2 && updated.rows[1].cells[1].style.textAlign !== "right") throw Error("Lost alignment");
      updated.rows[1].cells[0].replaceWith(stale);
      document.getSelection()!.setBaseAndExtent(stale.firstChild!, 0, stale.firstChild!, 1);
      if (a.selection()) throw Error("Old cell accepted");
    }
  });
});

test("section view resolves the full paper, verifies selection and can return to continuous reading", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, links, createReader, createSectionView }) => {
    const text = ["# Report", "Read [Results](#results) and [the source][late]. See [^a].",
      "## Results", "The distant measurement is **precise**.", "### Detail", "Temperature $x^2$.",
      "## End", "Last sentence.", "[late]: https://example.org/paper", "[^a]: Note body."].join("\n\n");
    const doc = await a.open({ id: "study", revision: "one", text });
    a.dispose();
    const view = createSectionView(host, doc, { label: "Current chapter", onLink: link => links.push(link) });
    const first = view.range;
    const hidden = !window.find("distant measurement") && !host.textContent?.includes("distant");
    const opening = host.querySelector("article")!;
    const targets = opening.querySelectorAll<HTMLElement>("[role=link]");
    targets.forEach(link => link.click());
    const [hit] = view.find("distant measurement").matches;
    const stale = view.reveal({ ...hit, revision: "old" }) || view.reveal({ ...hit, id: "other" });
    const stayed = opening.isConnected && !view.goTo(-1) && !view.goTo(doc.root.children.length);
    const jumped = view.reveal(hit);
    const second = view.range;
    targets[1].click();
    const local = window.find("distant measurement");
    const anchor = view.selection();
    getSelection()!.removeAllRanges();
    const retained = host.querySelector("p");
    const same = view.goTo(links[0].block!) && host.querySelector("p") === retained;
    const note = view.goTo(links[2].block!) && host.querySelector("aside")?.textContent;
    view.dispose();
    const inert = !view.reveal(hit) && !view.goTo(0) && !view.selection() && view.find("Report").truncated;
    const whole = createReader(host);
    const reused = await whole.open(doc) === doc;
    view.dispose();
    const complete = whole.reveal(hit) && host.querySelectorAll("[data-block]").length === doc.root.children.length &&
      window.find("Last sentence.");
    return { first, second, hidden, stale, stayed, jumped, local, same, note, inert, reused, complete,
      quote: anchor?.quote, exact: anchor?.ranges[0].start === text.indexOf("distant"), links };
  });
  expect(result).toMatchObject({ first: { start: 0, end: 2 }, second: { start: 2, end: 6 }, hidden: true,
    stale: false, stayed: true, jumped: true, local: true, same: true, note: "1Note body.",
    inert: true, reused: true, complete: true, quote: "distant measurement", exact: true,
    links: [{ href: "#results", block: 2 }, { href: "https://example.org/paper" }, { block: 9 }] });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("main article p").first()).toContainText("Read Results");
  await expect(page.locator("main article aside")).toContainText("Note body");
});

test("section view covers long chapters without splitting blocks or accepting provisional models", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, createSectionView }) => {
    const text = ["# Title", ...Array.from({ length: 148 }, (_, i) => "Paragraph " + i),
      "X".repeat(18000), "Last visible line", ...Array.from({ length: 80 }, (_, i) => "[id" + i + "]: /path")].join("\n\n");
    const doc = await a.open({ id: "long", revision: "one", text });
    a.dispose();
    const issues: string[] = [];
    for (const invalid of [structuredClone(doc), { ...doc, partial: true }]) {
      try { createSectionView(host, invalid); issues.push("accepted"); } catch { /* required */ }
    }
    const view = createSectionView(host, doc, { block: 150 });
    const late = host.textContent?.includes("Last visible line");
    const pages: number[] = [];
    for (let i = 0; i < doc.root.children.length;) {
      if (!view.goTo(i) || view.range.start !== i || view.range.end <= i) throw Error("Invalid range");
      const blocks = host.querySelectorAll("[data-block]");
      pages.push(blocks.length);
      for (const block of blocks) {
        if (Number(block.getAttribute("data-block")) === 149 && block.textContent?.length !== 18000)
          issues.push("split");
      }
      i = view.range.end;
    }
    const previous = view.goTo(view.range.start - 1) && view.range.start;
    view.dispose();
    return { late, pages, previous, issues, empty: !host.childNodes.length };
  });
  expect(result).toEqual({ late: true, pages: [64, 64, 21, 1, 1], previous: 149, issues: [], empty: true });
});
