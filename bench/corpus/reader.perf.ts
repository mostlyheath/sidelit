import { expect, test, chromium, type Page, type CDPSession } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { corpus, type ReadingCase } from "./fixtures";
import { summarize, type Result } from "./report";

async function memory(cdp: CDPSession) {
  if (process.platform !== "linux") return null;
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const renderers = processInfo.filter(p => p.type === "renderer").map(p => {
    const status = readFileSync("/proc/" + p.id + "/status", "utf8");
    return {
      peak: Number(status.match(/^VmHWM:\s+(\d+) kB/m)![1]) / 1024,
      rss: Number(status.match(/^VmRSS:\s+(\d+) kB/m)![1]) / 1024,
    };
  });
  if (!renderers.length) throw Error("No renderer process for RSS");
  return renderers.sort((a, b) => b.peak - a.peak)[0];
}

async function open(page: Page, file: ReadingCase, index: number) {
  const name = file.id + "-" + index + ".md";
  const clock = await page.evaluateHandle(({ name, opening }) => {
    const clock = { first: 0, ready: 0, gap: 0, longTask: 0 };
    document.addEventListener("change", () => {
      const start = performance.now();
      let previous = start;
      // The file transfer task starts before the change event.
      const collect = (entries: PerformanceEntry[]) => {
        for (const task of entries)
          if (task.startTime >= start) clock.longTask = Math.max(clock.longTask, task.duration);
      };
      const tasks = new PerformanceObserver(list => collect(list.getEntries()));
      tasks.observe({ type: "longtask" });
      const check = () => {
        const now = performance.now();
        clock.gap = Math.max(clock.gap, now - previous);
        previous = now;
        const article = document.querySelector("article");
        if (article?.ariaLabel === name) {
          if (!clock.first) {
            const p = article.querySelector("p");
            if (p?.textContent?.startsWith(opening)) {
              const r = p.getBoundingClientRect();
              const pane = article.closest(".sc-scroll")!.getBoundingClientRect();
              // The first paragraph can be much taller than the entire viewport.
              const line = parseFloat(getComputedStyle(p).lineHeight);
              if (r.top >= pane.top && r.top + line <= pane.bottom && r.width && r.height)
                clock.first = performance.now() - start;
            }
          }
          if (clock.first && article.closest('.scorro-reader[data-state="ready"]')) {
            clock.ready = performance.now() - start;
            collect(tasks.takeRecords());
            tasks.disconnect();
            return;
          }
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, { capture: true, once: true });
    return clock;
  }, { name, opening: file.opening });
  await page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(file.text) });
  await page.waitForFunction(c => c.ready > 0, clock, { timeout: 15_000 });
  const times = await clock.jsonValue();
  await clock.dispose();
  return times;
}

async function exercise(page: Page, target: string) {
  const { scroll, native } = await page.evaluate(async target => {
    const view = document.querySelector(".sc-scroll")!;
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await document.fonts.ready;
    await frame();
    let previous = performance.now(), scroll = 0;
    for (let i = 0; i < 24; i++) {
      view.scrollTop += 180;
      await frame();
      const now = performance.now();
      scroll = Math.max(scroll, now - previous);
      previous = now;
    }
    if (view.scrollTop < 500) throw Error("No progress while scrolling");
    view.scrollTop = 0;
    getSelection()!.removeAllRanges();
    await frame();
    const start = performance.now();
    if (!(window as Window & { find(s: string): boolean }).find(target)) throw Error("Browser search missed target");
    const range = getSelection()!.getRangeAt(0);
    range.startContainer.parentElement!.scrollIntoView({ block: "center" });
    await frame();
    await frame();
    const rect = range.getBoundingClientRect();
    const pane = view.getBoundingClientRect();
    if (!view.contains(range.startContainer) || range.toString() !== target || !rect.height ||
        rect.bottom <= pane.top || rect.top >= pane.bottom) throw Error("Wrong browser search destination");
    const native = performance.now() - start;
    getSelection()!.removeAllRanges();
    view.scrollTop = 0;
    await frame();
    return { scroll, native };
  }, target);

  await page.locator(".sc-top").getByRole("button", { name: "Find in document" }).click();
  const end = page.locator("article [data-block]").filter({ hasText: target });
  await expect(end).not.toBeInViewport();
  const timer = await end.evaluateHandle(node => {
    const timer = { elapsed: 0 };
    document.addEventListener("input", () => {
      const start = performance.now();
      const check = () => {
        const r = node.getBoundingClientRect();
        const view = node.closest(".sc-scroll")!.getBoundingClientRect();
        if (r.bottom > view.top && r.top < view.bottom) timer.elapsed = performance.now() - start;
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, { capture: true, once: true });
    return timer;
  });
  await page.locator(".sc-find input").fill(target);
  await expect(page.locator(".sc-find [role=status]")).toHaveText("1 / 1");
  await page.waitForFunction(t => t.elapsed > 0, timer, { timeout: 10_000 });
  const find = (await timer.jsonValue()).elapsed;
  await timer.dispose();
  await page.getByRole("button", { name: "Close search" }).click();
  return { scroll, native, find };
}

const results: Result[] = [];
let version: string;
// Keep one results file even when a correctness check stops the suite early.
test.describe.configure({ mode: "serial" });
for (const file of corpus()) {
  test(file.id, async ({ baseURL, viewport }) => {
    const browser = await chromium.launch();
    version = browser.version();
    try {
      const cdp = await browser.newBrowserCDPSession();
      const page = await browser.newPage({ viewport });
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.name));
      await page.goto(baseURL!);
      await page.locator('.scorro-reader[data-state="ready"]').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const initial = await memory(cdp);
      const samples = [];
      for (let i = 1; i <= 3; i++) {
        const times = await open(page, file, i);
        const article = page.locator("article");
        await expect(article.locator("script,iframe,img,object,embed")).toHaveCount(0);
        for (const [selector, n] of Object.entries(file.minimum))
          expect(await article.locator(selector).count(), selector).toBeGreaterThanOrEqual(n);
        if (file.id === "table") {
          // Batch boundaries must not lose, reorder or duplicate rows.
          const intact = await article.locator("tbody tr").evaluateAll(rows => rows.length === 1200 &&
            rows.every((row, i) => row.children.length === 8 && row.firstElementChild?.textContent === "Site " + (i + 1)
              && row.lastElementChild?.querySelector("strong")?.textContent === "ready"));
          expect(intact).toBe(true);
        }
        if (file.id === "code") expect(await article.locator("h1").count()).toBe(1);
        if (file.id === "prose")
          expect(await article.locator("p").first().textContent() === file.text.split("\n")[0]).toBe(true);
        const actions = await exercise(page, file.target);
        expect(errors).toEqual([]);
        samples.push({ ...times, ...actions, memory: await memory(cdp) });
      }
      const result = { id: file.id, bytes: Buffer.byteLength(file.text),
        sha256: createHash("sha256").update(file.text).digest("hex"), initial, samples };
      results.push(result);
    } finally {
      await browser.close();
    }
  });
}

test.afterAll(() => {
  const dir = "test-results/scorro-corpus/";
  const report = {
    schema: 1, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model,
    node: process.version, chromium: version, results,
  };
  writeFileSync(dir + "results.json", JSON.stringify(report, null, 2) + "\n");
  const lines = results.map(summarize);
  const markdown = [
    "## Scorro corpus · Chromium " + version + " · " + report.platform,
    "Medians across three opens in ms. Ready 1 and 3 show individual opens. Peak renderer RSS in MiB.",
    "",
    "| Input | Bytes | First | Ready | Ready 1 | Ready 3 | Open gap | Long task | Scroll gap | Browser Find | Scorro Find | Peak RSS |",
    "|--|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|",
    ...lines.map(line => line.row),
    "",
    ...lines.flatMap(line => line.violations),
  ].join("\n") + "\n";
  console.log(markdown);
  writeFileSync(dir + "report.md", markdown);
  // A missed budget should still yield a complete report for comparison.
  expect(lines.flatMap(line => line.violations)).toEqual([]);
});
