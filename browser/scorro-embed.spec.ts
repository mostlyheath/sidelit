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
    const { createReader } = await load("/packages/engine/src/reader.ts") as typeof import("../packages/engine/src/reader");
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
    return { a, b, states, links, host, createReader, controlIdle };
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
    const rect = host.querySelector("tbody tr:nth-child(421) strong")!.getBoundingClientRect();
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
    return { revealed, visible, partial, error, content: host.textContent };
  });
  expect(data.partial).toBeGreaterThan(0);
  expect(data.partial).toBeLessThan(430);
  expect(data).toMatchObject({ revealed: true, visible: true, error: "AbortError", content: "New revision" });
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

test("desktop layout is searchable before any spare time and warming preserves the selected link", async ({ page }) => {
  const harness = await embed(page);
  const result = await harness.evaluate(async ({ a, host, controlIdle }, text) => {
    const { callbacks, tick } = controlIdle();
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
    const reads: Element[] = [];
    const get = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText")!.get!;
    for (const group of groups) {
      Object.defineProperty(group, "innerText", { get() { reads.push(group); return get.call(group); } });
    }
    tick(() => 1);
    const blocked = reads.length;
    tick(() => reads.length ? 0 : 50);
    const single = reads.length;
    tick(() => 50);
    const batch = reads.length - single;
    const selected = a.selection();
    const match = { quote: selected?.quote, same: selected?.match.block === original.match.block,
      height: range.getBoundingClientRect().height, top, drift: range.getBoundingClientRect().top - top };
    const nodes = host.querySelectorAll("[data-block]").length;
    const pending = callbacks.size;
    a.close();
    return { visible, nodes, total: doc.root.children.length, match, blocked, single, batch,
      unique: new Set(reads).size === reads.length, pending, canceled: callbacks.size === 0 };
  }, scorroReport(240));
  expect(result).toMatchObject({ visible: true, nodes: result.total, blocked: 0, single: 1, unique: true,
    pending: 1, canceled: true, match: { quote: "the catalogue", same: true, drift: 0 } });
  expect(result.match.top).toBeGreaterThan(0);
  expect(result.match.top).toBeLessThan(350);
  expect(result.match.height).toBeGreaterThan(0);
  expect(result.batch).toBeGreaterThan(0);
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
