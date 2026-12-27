import { chromium } from "@playwright/test";
import { preview } from "vite";
import assert from "node:assert/strict";

const server = process.argv[2] ? undefined : await preview({
  configFile: "vite.scorro-site.config.ts", preview: { host: "127.0.0.1", port: 0 },
});
const url = process.argv[2] || "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch();
try {
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 890 } });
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
    await page.keyboard.press("/");
    const search = page.getByRole("searchbox");
    await search.fill("resolveAnchors");
    await page.locator("#results a").first().waitFor();
    await search.press("Enter");
    await page.waitForURL(/#(anchor-functions|review-many-notes)$/);
    await page.locator("#theme").click();
    assert.equal(await page.locator("#theme").getAttribute("aria-pressed"), "true");
    if (width < 800) await page.locator("#menu").click();
    await page.locator('#sidebar a[href="/quickstart/"]').click();
    assert.equal(await font("main h1"), "IBM Plex Sans");
    assert.equal(await font("pre code"), "IBM Plex Sans");
    await page.locator(".code button").first().click();
    await page.locator(".code button").filter({ hasText: /Copied|Selected/ }).first().waitFor();
    const links = await page.locator("#sidebar a").evaluateAll(nodes => nodes.map(a => a.href));
    assert(links.some(link => link.endsWith("/bb/")));
    const reader = page.frameLocator("#playground");
    for (const link of links) {
      await page.goto(link);
      assert.equal(await page.locator('#sidebar [aria-current="page"]').evaluate(a => a.href), link);
      assert.equal(await font(".brand"), "National Park");
      assert.equal(await font("main p"), "IBM Plex Sans");
      assert.equal(await page.locator("#theme").getAttribute("aria-pressed"), "true");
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
        await page.locator("#theme").click();
        await reader.locator('[data-paper="paper"] article h1').filter({ hasText: "Local notes" }).waitFor();
        assert.equal(await readerColor(), await docsColor());
        if (await page.locator("#expand").isVisible()) {
          await page.locator("#expand").click();
          await page.getByText("Exit full screen", { exact: true }).click();
          await reader.locator("article h1").filter({ hasText: "Local notes" }).waitFor();
        }
        await page.locator("#theme").click();
        await page.goto(link + "?sample=experts");
        await reader.locator("article h1").filter({ hasText: "Why tokens travel" }).waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, link);
      const missing = await page.evaluate(() => [...document.links].filter(a =>
        a.pathname === location.pathname && a.hash && !document.getElementById(a.hash.slice(1))
      ).map(a => a.href));
      assert.deepEqual(missing, []);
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
