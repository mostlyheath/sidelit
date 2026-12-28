import { chromium } from "@playwright/test";
import { createAnchor, findMatches, parseDocument, resolveAnchor, sourceRanges } from "../packages/engine/dist/core.js";
import { preview } from "vite";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Compare raw assets separately from browser navigation, where Cloudflare
// can inject an analytics script into an otherwise identical HTML response.
async function checkPublished(request, path) {
  const file = path.endsWith("/") ? path + "index.html" : path;
  const staged = await readFile("test-results/scorro-site" + file);
  const served = await request.get(new URL(path, url).href);
  assert(served.ok(), path);
  assert(staged.equals(await served.body()), "Published file differs from release build: " + path);
}

// Reconstruct the Markdown shown in the diagram. Its lines, blocks and
// anchor outcomes must match Scorro even if the parser changes.
async function checkRevisions(page) {
  const figure = page.locator(".revisions");
  let anchor;
  for (const [edit, expected, title] of [
    ["original", "unchanged", "Passage anchor"],
    ["text", "moved", "Anchor moved"],
    ["heading", "modified", "Review match"],
  ]) {
    await figure.locator(`button[value="${edit}"]`).click();
    const text = await figure.locator(".sample > div:visible span:last-child").allTextContents();
    const doc = parseDocument({ id: "notes", revision: edit, text: text.join("\n\n") });
    const quote = await figure.locator(".quote mark").innerText();
    const match = findMatches(doc, quote).matches[0];
    anchor ??= createAnchor(doc, match);
    assert.equal(resolveAnchor(doc, anchor).status, expected);
    assert.equal(await figure.locator("figcaption b").innerText(), title);
    assert.equal(await figure.locator("[data-block]").innerText(), String(match.block));
    const start = sourceRanges(doc, match)[0].start;
    const line = String(doc.input.text.slice(0, start).split("\n").length);
    assert.deepEqual(await figure.locator("[data-line]").allTextContents(), [line, line]);
  }
}

const server = process.argv[2] ? undefined : await preview({
  configFile: "vite.scorro-site.config.ts", preview: { host: "127.0.0.1", port: 0 },
});
const url = process.argv[2] || "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch();
try {
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ colorScheme: "light", viewport: { width, height: 890 } });
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: "test-results/scorro-docs-" + width + ".png" });
    assert.equal(await page.locator("h1").innerText(), "Scorro");
    const font = selector => page.locator(selector).first().evaluate(el =>
      getComputedStyle(el).fontFamily.split(",")[0].replaceAll('"', ""));
    assert.equal(await font("h1"), "National Park");
    assert.equal(await font(".brand"), "National Park");
    assert.equal(await font("main p"), "IBM Plex Sans");
    assert.equal(await font("main h2"), "IBM Plex Sans");
    assert.equal(await page.evaluate(() => [...document.fonts].every(face => face.status === "loaded")), true);
    const theme = page.getByRole("combobox", { name: "Color theme" });
    const scheme = color => page.locator("html" + (color === "dark" ? ".dark" : ":not(.dark)")).waitFor();
    assert.equal(await theme.inputValue(), "system");
    await scheme("light");
    await page.emulateMedia({ colorScheme: "dark" });
    await scheme("dark");
    await page.reload();
    await scheme("dark");
    await theme.selectOption("light");
    await scheme("light");
    await page.emulateMedia({ colorScheme: "light" });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.keyboard.press("/");
    const search = page.getByRole("searchbox");
    await search.fill("resolveAnchors");
    await page.locator("#results a").first().waitFor();
    await search.press("Enter");
    await page.waitForURL(/#(anchor-functions|review-many-notes)$/);
    assert.equal(await theme.inputValue(), "light");
    await scheme("light");
    await theme.selectOption("system");
    await scheme("dark");
    assert.equal(await page.evaluate(() => localStorage.getItem("scorroTheme")), null);
    await page.emulateMedia({ colorScheme: "light" });
    await scheme("light");
    await theme.selectOption("dark");
    await scheme("dark");
    if (width < 800) await page.locator("#menu").click();
    await page.locator('#sidebar a[href="/quickstart/"]').click();
    assert.equal(await font("main h1"), "IBM Plex Sans");
    assert.equal(await font("pre code"), "IBM Plex Sans");
    await page.locator(".code button").first().click();
    await page.locator(".code button").filter({ hasText: /Copied|Selected/ }).first().waitFor();
    const links = await page.locator("#sidebar a").evaluateAll(nodes => nodes.map(a => a.href));
    assert(links.some(link => link.endsWith("/bb/")));
    assert(links.some(link => link.endsWith("/architecture/")));
    const reader = page.frameLocator("#playground");
    const targets = new Set();
    const references = new Set();
    for (const link of links) {
      await page.goto(link);
      assert.equal(await page.locator('#sidebar [aria-current="page"]').evaluate(a => a.href), link);
      assert.equal(await font(".brand"), "National Park");
      assert.equal(await font("main p"), "IBM Plex Sans");
      await scheme("dark");
      assert.equal(await theme.inputValue(), "dark");
      const path = new URL(link).pathname;
      if (width === 1280 && !server) await checkPublished(page.request, path);
      if (path === "/anchors/" || path === "/updates/") await checkRevisions(page);
      if (["/", "/architecture/", "/anchors/", "/updates/"].includes(path)) {
        const diagram = page.locator(".diagram");
        const palette = () => diagram.evaluate(el => getComputedStyle(el).backgroundColor);
        const dark = await palette();
        await theme.selectOption("system");
        await scheme("light");
        assert.notEqual(await palette(), dark);
        await theme.selectOption("dark");
        assert.equal(await palette(), dark);
        if (await diagram.locator("button").count()) {
          assert.equal(await diagram.getAttribute("data-edit"), "heading");
        }
      }
      if (link.endsWith("/bb/")) {
        await page.locator("#install-the-plugin").waitFor();
        assert((await page.locator("main").textContent()).includes("bb plugin install"));
      }
      if (link.endsWith("/render/")) {
        assert((await page.locator("main").textContent()).includes("proseDocument(input) ?? input"));
      }
      if (link.endsWith("/updates/")) {
        assert((await page.locator("main").textContent()).includes("reader.update("));
        await page.locator("#update-without-a-browser").waitFor();
      }
      if (link.endsWith("/playground/")) {
        await reader.locator('[data-paper="deep"] article h1').filter({ hasText: "Two waves, one recording" }).waitFor({timeout: 9000});
        const readerColor = () => reader.locator(".scorro-reader").evaluate(el => getComputedStyle(el).backgroundColor);
        const docsColor = () => page.locator("html").evaluate(el => getComputedStyle(el).backgroundColor);
        assert.equal(await readerColor(), await docsColor());
        await page.screenshot({ path: "test-results/scorro-playground-" + width + ".png" });
        await reader.locator('input[type=file]').setInputFiles({
          name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Local notes"),
        });
        await reader.locator("article h1").filter({ hasText: "Local notes" }).waitFor();
        await theme.selectOption("system");
        await reader.locator('[data-paper="paper"] article h1').filter({ hasText: "Local notes" }).waitFor();
        assert.equal(await readerColor(), await docsColor());
        if (await page.locator("#expand").isVisible()) {
          await page.locator("#expand").click();
          await page.getByText("Exit full screen", { exact: true }).click();
          await reader.locator("article h1").filter({ hasText: "Local notes" }).waitFor();
        }
        await page.emulateMedia({ colorScheme: "dark" });
        await reader.locator('[data-paper="deep"] article h1').filter({ hasText: "Local notes" }).waitFor();
        await theme.selectOption("dark");
        await page.emulateMedia({ colorScheme: "light" });
        await page.goto(link + "?sample=experts");
        await reader.locator("article h1").filter({ hasText: "Why tokens travel" }).waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, link);
      const { ids, fragments } = await page.evaluate(() => ({
        ids: [...document.querySelectorAll("[id]")].map(el => location.pathname + "#" + el.id),
        fragments: [...document.links].filter(a => a.origin === location.origin && a.hash)
          .map(a => a.pathname + a.hash),
      }));
      ids.forEach(id => targets.add(id));
      fragments.forEach(fragment => references.add(fragment));
    }
    assert.deepEqual([...references].filter(fragment => !targets.has(fragment)), []);
    if (width === 1280 && !server) {
      await checkPublished(page.request, "/search.json");
      await checkPublished(page.request, "/downloads/SHA256SUMS.txt");
      const sums = await readFile("test-results/scorro-site/downloads/SHA256SUMS.txt", "utf8");
      for (const line of sums.trim().split("\n")) {
        await checkPublished(page.request, "/downloads/" + line.split("  ")[1]);
      }
    }
    await page.goto(new URL("/examples/", url).href);
    const mark = page.locator("#paper mark");
    await mark.waitFor({ timeout: 12000 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: "test-results/scorro-" + width + ".png" });
    const heading = await page.locator("#paper h1").elementHandle();
    const quote = await mark.textContent();
    await page.locator("#move").click();
    await page.getByText("Found the same sentence one paragraph down.").waitFor();
    assert.equal(await mark.textContent(), quote);
    await page.locator("#remove").click();
    await page.getByText(/No exact match/).waitFor();
    assert.equal(await mark.count(), 0);
    await page.locator("#reset").click();
    await mark.waitFor();
    assert(await heading.evaluate(el => el.isConnected), "Demo remounted the page");
    assert.equal(await mark.count(), 1);
    const cell = await page.locator("#stations tbody tr:last-child td").first().elementHandle();
    await page.locator("#select-station").click();
    const offset = async () => Number((await page.locator("#station-result").innerText()).split(" ").at(-1));
    const initial = await offset();
    assert(initial > 0);
    await page.locator("#toggle-station").click();
    await page.locator("#station-revision").filter({ hasText: "Revision 2" }).waitFor();
    assert.equal(await offset(), initial + "| Pier | 17 |\n".length);
    await page.locator("#toggle-station").click();
    await page.locator("#station-revision").filter({ hasText: "Revision 3" }).waitFor();
    assert.equal(await offset(), initial);
    assert(await cell.evaluate(el => el.isConnected && document.getSelection().toString() === "Harbour"));
    await page.evaluate(() => document.getSelection().removeAllRanges());
    await page.locator("#toggle-station:disabled").waitFor();
    await cell.evaluate(el => document.getSelection().selectAllChildren(el));
    await page.locator("#toggle-station:enabled").waitFor();
    assert.equal(await offset(), initial);
    const log = await page.locator("#stream h1").elementHandle();
    const result = page.locator("#stream-result");
    await result.filter({ hasText: "Open fence. “Harbour” has 0 matches." }).waitFor();
    for (let i = 2; i <= 4; i++) {
      await page.locator("#append").click();
      await page.locator("#stream-revision").filter({ hasText: "Revision " + i }).waitFor();
      assert.equal(await result.innerText(), (i === 4 ? "Closed" : "Open") + " fence. “Harbour” has 1 match.");
      assert(await log.evaluate(el => el.isConnected), "Stream remounted the title");
    }
    assert.equal(await page.locator("#stream pre code").textContent(), 'const site = "Harbour";\nconst tide = 17;');
    assert(await page.locator("#append").isDisabled());
    await page.locator("#restart").click();
    await result.filter({ hasText: "Open fence. “Harbour” has 0 matches." }).waitFor();
    assert(await page.locator("#restart").isDisabled());
    for (const name of ["react","pdf","node","vanilla"]) {
      await page.locator('[data-example="' + name + '"]').click();
      assert((await page.locator("#snippet").textContent()).includes("@sidelit/scorro"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await page.goto(new URL("/examples/#bench", url).href);
    await page.waitForURL("**/benchmarks/");
    await page.locator("#metrics strong").first().waitFor();
    await page.screenshot({ path: "test-results/scorro-benchmarks-" + width + ".png" });
    const selected = group => page.locator("#" + group + ' [aria-pressed="true"]');
    assert.equal(await selected("builds").getAttribute("data-build"), "main");
    assert.equal(await selected("sizes").getAttribute("data-size"), "1280");
    const format = n => Math.round(n).toLocaleString("en-US");
    let fixtures;
    for (const [build, version] of [["main", "7c40476"], ["release", "0.1.0"]]) {
      const report = await page.evaluate(async path => (await fetch(path)).json(),
        "/downloads/scorro-" + version + ".json");
      assert.equal(report.samples.length, 72);
      fixtures ??= report.fixtures;
      assert.deepEqual(report.fixtures, fixtures);
      if (build === "release") await page.locator('[data-build="release"]').click();
      assert.equal(await selected("builds").getAttribute("data-build"), build);
      assert((await page.locator("#metrics .run").innerText()).includes(version));
      for (const size of [1280, 420, 80]) {
        if (await selected("sizes").getAttribute("data-size") !== String(size)) {
          await page.locator('[data-size="' + size + '"]').click();
        }
        const medians = [], ranges = [];
        for (const metric of ["first", "complete", "find"]) {
          for (const name of ["scorro", "markdown-it"]) {
            const values = report.samples.filter(s => s.name === name && s.chapters === size && s.open === 1)
              .map(s => s[metric]).sort((a, b) => a - b);
            assert.equal(values.length, 4);
            medians.push(format((values[1] + values[2]) / 2) + " ms");
            ranges.push(format(values[0]) + "–" + format(values[3]) + " ms");
          }
        }
        assert.deepEqual(await page.locator("#metrics strong").allTextContents(), medians);
        assert.deepEqual(await page.locator("#metrics small").allTextContents(), ranges);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Scorro site passed at", width);
  }
} finally {
  await browser.close();
  await server?.close();
}
