// Exercise the exact self-contained file delivered to WKWebView with no server.
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "@playwright/test";

const measure = await readFile(new URL("./measure.js", import.meta.url), "utf8");
const url = new URL("./dist/index.html", import.meta.url).href;
const text = [
  "# Paper", "One café &amp; two.", "A note[^a] and a [jump](#tail).", "Inline $x^2$.",
  "| Name | Count |\n|---|---|\n| Cell | 7 |", "```js\nlet x = 7;\n```",
  "[External](https://example.invalid/) [Unsafe](javascript:alert(1))",
  "![Hidden](https://example.invalid/photo.jpg)",
  '<img src="https://example.invalid/pixel" onerror="alert(1)">',
  "<script>window.ran = true</script>",
  ...Array.from({ length: 600 }, (_, i) => `Study result ${i}. This is a repeated passage with [citation](#tail).`),
  "## Tail", "An exact destination.", "[^a]: Notes and sources.",
].join("\n\n");

async function run(browser, sections) {
  const page = await browser.newPage({ viewport: { width: 390, height: 600 }, offline: true });
  const errors = [];
  page.on("request", request => {
    if (!request.url().startsWith("blob:") && request.url() !== url) errors.push("Unexpected request");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", async dialog => { errors.push("Unexpected dialog"); await dialog.dismiss(); });
  await page.addInitScript(() => {
    window.events = [];
    window.webkit = { messageHandlers: { reader: { postMessage: data => window.events.push(data) } } };
    document.addEventListener("securitypolicyviolation", () => window.events.push({ type: "violation" }));
  });
  await page.goto(url);
  const post = message => page.evaluate(message => window.sidelit(message), message);
  const latest = type => page.evaluate(type => window.events.findLast(e => e.type === type), type);
  async function wait(type) {
    await page.waitForFunction(type => window.events.some(e => e.type === type || e.type === "error"), type,
      { timeout: 10000 });
    assert.equal(await latest("error"), undefined);
    return latest(type);
  }
  const open = { type: "open", id: "local", revision: "a", text, sections };
  await post({ ...open, find: "exact destination" });
  const ready = await wait("ready");
  const family = () => page.locator("article").evaluate(e => getComputedStyle(e).fontFamily);
  assert.match(await family(), /IBM Plex Sans Variable/);
  for (const style of ["normal", "italic", "600"]) {
    const loaded = await page.evaluate(async style => {
      const faces = await document.fonts.load(style + ' 19px "IBM Plex Sans Variable"', "Reading");
      return faces.some(face => face.status === "loaded");
    }, style);
    assert.ok(loaded, "Offline Plex Sans " + style);
  }
  const visible = await wait("visible");
  const tail = ready.headings.at(-1);
  assert.equal(tail.text, "Tail");
  assert.equal(visible.block, tail.block + 1);
  assert.equal((await latest("results")).count, 1);
  assert.equal(await page.locator("article p").count() < 100, sections);
  const end = await latest("position");
  assert.ok(end.progress > 0.9);
  const passageTop = () => page.locator(`article [data-block="${visible.block}"]`)
    .evaluate(element => element.getBoundingClientRect().top);
  const before = await passageTop();
  assert.ok(before >= 0 && before < 600);
  const metrics = await page.evaluate(`(async terms => { ${measure} })(["Study result 517", "exact destination"])`);
  assert.equal(metrics.hits, 2);
  assert.equal(metrics.lookupMs.length, 2);
  assert.equal(metrics.scrollFrames, 90);
  await post({ type: "find", query: "study result" });
  assert.equal((await latest("results")).count, 600);
  await post({ type: "previous" });
  assert.equal((await latest("results")).index, 600);
  await post({ type: "next" });
  assert.equal((await latest("results")).index, 1);
  await post({ type: "jump", block: 0 });
  assert.equal((await latest("position")).block, 0);
  assert.equal(await page.locator("img, article script, a[href], iframe").count(), 0);
  assert.equal(await page.evaluate(() => window.ran), undefined);
  assert.equal(await page.locator(".katex").count() > 0, true);
  assert.equal(await page.locator("td").count(), 2);
  assert.equal(await page.locator("pre code").count(), 1);
  await page.getByText("External", { exact: true }).click();
  assert.equal((await latest("link")).url, "https://example.invalid/");
  assert.equal(page.url(), url);
  await page.locator("sup.scorro-reference a").first().click();
  assert.equal((await latest("history")).canGoBack, true);
  assert.ok((await latest("position")).progress > 0.9);
  await post({ type: "back" });
  assert.equal((await latest("position")).block, 0);
  assert.equal((await latest("history")).canGoBack, false);
  await page.locator("article p").first().evaluate(p => {
    const range = new Range();
    range.setStart(p.firstChild, 4);
    range.setEnd(p.firstChild, 8);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.waitForFunction(() => window.events.some(e => e.type === "selection" && e.anchor));
  const { text: quote, anchor } = await latest("selection");
  assert.equal(quote, "café");
  assert.equal(JSON.parse(anchor).ranges[0].start, text.indexOf("café"));
  const marked = () => page.evaluate(() => CSS.highlights.get("sidelit-mark")?.size);
  await post({ type: "marks", marks: [anchor] });
  assert.equal(await marked(), 1);
  await post({ type: "clearSelection" });
  assert.ok(await page.evaluate(() => getSelection().isCollapsed));
  await post({ type: "settings", settings: { theme: "paper", font: "serif" } });
  assert.match(await family(), /IBM Plex Serif/);
  assert.equal(await page.locator(".scorro").evaluate(e => getComputedStyle(e).backgroundColor), "rgb(250, 248, 242)");
  await post({ type: "settings", settings: {
    theme: "deep", font: "sans", fontSize: 40, margin: 28, lineHeight: 1.8,
  } });
  assert.equal(await page.locator("article").evaluate(e => getComputedStyle(e).fontSize), "40px");
  assert.equal(await page.locator(".scorro").getAttribute("data-paper"), "deep");
  assert.match(await family(), /IBM Plex Sans Variable/);
  assert.equal(await page.locator(".scorro").evaluate(e => getComputedStyle(e).backgroundColor), "rgb(23, 26, 36)");
  assert.equal(await marked(), 1);
  const hit = await page.evaluate(() => {
    const [range] = CSS.highlights.get("sidelit-mark");
    const rect = range.getClientRects()[0];
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  });
  await page.mouse.click(...hit);
  assert.equal((await wait("highlight")).anchor, anchor);
  assert.equal(await latest("tap"), undefined);
  await post({ type: "marks", marks: [] });
  assert.equal(await marked(), 0);
  await page.mouse.click(...hit);
  await wait("tap");
  assert.equal(await page.evaluate(() => window.events.filter(e => e.type === "highlight").length), 1);
  if (sections) {
    await post({ type: "nextSection" });
    assert.equal((await latest("position")).hasPrevious, true);
    await post({ type: "previousSection" });
    assert.equal((await latest("position")).hasPrevious, false);
  }

  // Reopen offline, then switch while parsing. No stale place, highlight,
  // parser event or late search response should leak into a changed revision.
  assert.equal(await latest("violation"), undefined);
  await page.evaluate(() => { window.events = []; });
  await post({ ...open, marks: [anchor], position: end.position });
  await wait("ready");
  // The reading line can fall in a paragraph gap. A render batch boundary
  // can assign that gap to either neighbor without moving the passage.
  const restored = await latest("position");
  assert.ok(Math.abs(restored.block - end.block) <= 1);
  const after = await passageTop();
  assert.ok(Math.abs(after - before) <= 2, `Passage moved from ${before} to ${after} CSS pixels`);
  await post({ type: "reveal", anchor });
  assert.equal(await marked(), 1);
  assert.equal((await latest("position")).block, 0);
  await page.evaluate(newOpen => {
    window.events = [];
    window.sidelit(newOpen);
    window.sidelit({ ...newOpen, revision: "b" });
  }, { ...open, marks: [anchor], position: end.position });
  assert.equal((await wait("ready")).revision, "b");
  assert.equal((await latest("position")).block, 0);
  assert.equal(await marked(), 0);
  assert.equal(await page.evaluate(() => window.events.every(e => e.revision === "b")), true);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(browser.browserType().name(), sections ? "sections" : "continuous", "passed");
}

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_BINARY : undefined });
  try {
    await run(browser, false);
    await run(browser, true);
  } finally {
    await browser.close();
  }
}
