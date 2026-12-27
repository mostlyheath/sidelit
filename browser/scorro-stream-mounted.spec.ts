import { expect, test, type Page } from "@playwright/test";

async function mount(page: Page, body: string) {
  await page.route("**/stream.html", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><main style="height:400px"></main>',
  }));
  await page.goto("/stream.html");
  return page.evaluateHandle(async text => {
    const entry = "/packages/engine/src/reader.ts";
    const { createReader } = await import(entry) as typeof import("../packages/engine/src/reader");
    const reader = createReader(document.querySelector("main")!);
    let revision = 0;
    const snapshot = () => ({ id: "stream", revision: String(++revision), text });
    await reader.open(snapshot());
    const code = document.querySelector("pre code")!;
    const leaf = code.firstChild as Text;
    async function append(chunk: string) {
      text += chunk;
      return reader.update(snapshot());
    }
    return { reader, code, leaf, append };
  }, body);
}

test("streamed code keeps source selections, Find and syntax colors across text boundaries", async ({ page }) => {
  const start = "# Example\r\n\r\n~~~ts\r\n" + "// instrument\r\n".repeat(32) + "const city = '東京';\r\ncon";
  const harness = await mount(page, start);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("scorro-code-keyword")?.size)).toBe(1);
  const retained = await harness.evaluate(async ({ reader, code, leaf, append }) => {
    const at = leaf.data.indexOf("東京");
    getSelection()!.setBaseAndExtent(leaf, at + 2, leaf, at);
    const previous = reader.find("city").matches[0];
    await append("st sample = '");
    await append("\uD83D");
    await append("\uDE80';\r\n");
    const doc = await append("~~~\r\n");
    const active = reader.selection();
    return { same: code.isConnected && leaf === code.firstChild, quote: active?.quote,
      at: active?.ranges[0].start, revision: active?.revision, stale: reader.reveal(previous),
      text: code.textContent === (doc.root.children.at(-1) as { value: string }).value, rocket: reader.find("🚀").matches.length };
  });
  expect(retained).toEqual({ same: true, quote: "東京", at: start.indexOf("東京"), revision: "5",
    stale: false, text: true, rocket: 1 });
  await expect.poll(() => harness.evaluate(({ leaf }) => {
    const keywords = [...(CSS.highlights.get("scorro-code-keyword") ?? [])];
    return keywords.map(r => [r.startContainer === leaf, r.endContainer === leaf, r.endOffset]);
  })).toEqual([[true, true, "// instrument\r\n".length * 32 + 5], [true, false, 2]]);
  const target = await harness.evaluate(({ reader, code, leaf }) => {
    const selection = getSelection()!;
    const hit = reader.find("const sample").matches[0];
    const jump = reader.reveal(hit);
    selection.setBaseAndExtent(leaf, leaf.length - 3, code.childNodes[1], 9);
    const anchor = reader.selection();
    selection.removeAllRanges();
    const browser = (window as Window & { find(query: string): boolean }).find("const sample");
    const found = reader.selection();
    reader.dispose();
    return { jump, browser, quote: anchor?.quote, source: anchor?.ranges[0].start,
      native: found?.ranges[0].start, cleaned: !CSS.highlights.has("scorro-code-keyword") };
  });
  expect(target).toEqual({ jump: true, browser: true, quote: "const sample",
    source: start.length - 3, native: start.length - 3, cleaned: true });
});

test("tiny appends stay bounded and a modified sample falls back to rendering", async ({ page }) => {
  const harness = await mount(page, "# Start\n\n~~~text\nInitial");
  const result = await harness.evaluate(async ({ reader, code, leaf, append }) => {
    for (let i = 0; i < 200; i++) await append("a");
    const count = code.childNodes.length;
    const selected = getSelection()!;
    selected.setBaseAndExtent(code, 1, code, 4);
    const a = reader.selection();
    const intact = code.firstChild === leaf && code.isConnected && code.textContent === "Initial" + "a".repeat(200);
    const altered = document.createElement("span");
    altered.textContent = leaf.data;
    leaf.replaceWith(altered);
    const rejected = !reader.selection();
    await append("<img src=x>");
    const value = document.querySelector("pre code")!.textContent;
    reader.dispose();
    return { count, intact, quote: a?.quote, rejected, clean: !code.isConnected && value ===
      "Initial" + "a".repeat(200) + "<img src=x>" };
  });
  expect(result).toEqual({ count: 128, intact: true, quote: "aaa", rejected: true, clean: true });
});

test("crossing the 32768-unit budget reopens the reader and retires old colors", async ({ page }) => {
  let workers = 0;
  page.on("worker", () => workers++);
  const body = "# Sample\n\n~~~ts\nconst original = 1;\n// " + "a".repeat(32700);
  const harness = await mount(page, body);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("scorro-code-keyword")?.size)).toBe(1);
  const result = await harness.evaluate(async ({ reader, code, append }) => {
    const chunk = "\nconst finalValue = '<img src=x>';".repeat(3);
    const doc = await append(chunk);
    const next = document.querySelector("pre code")!;
    const hits = reader.find("finalValue").matches;
    const checked = { changed: !code.isConnected && next !== code, text: next.textContent!.endsWith(chunk),
      inert: !next.childElementCount, current: hits.length === 3 && hits.every(hit => hit.revision === doc.input.revision),
      retired: !CSS.highlights.has("scorro-code-keyword") };
    reader.dispose();
    return checked;
  });
  expect(result).toEqual({ changed: true, text: true, inert: true, current: true, retired: true });
  expect(workers).toBe(2);
});
