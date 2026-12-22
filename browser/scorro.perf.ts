// pnpm bench:scorro:reader (optimized) or pnpm bench:browser scorro (dev).
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";

// Chromium can keep worker memory out of the page's JS heap. On Linux read
// the largest renderer RSS high-water mark from this test browser only. This
// includes Vite, the demo and prior loads, and is not an allocation delta.
async function rendererHighWater(page: Page) {
  if (process.platform !== "linux") return;
  const cdp = await page.context().browser()!.newBrowserCDPSession();
  try {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const peaks = await Promise.all(processInfo.filter(p => p.type === "renderer").map(async p => {
      const stats = await readFile(`/proc/${p.id}/status`, "utf8").catch(() => "");
      return Number(stats.match(/^VmHWM:\s+(\d+) kB/m)?.[1] ?? 0);
    }));
    const peak = Math.max(0, ...peaks);
    if (peak) return Math.round(peak / 1024);
  } finally { await cdp.detach(); }
}

async function readReport(page: Page, buffer: Buffer, run: number) {
  const name = `observations-${run}.md`;
  // Start in the capture phase. Playwright's file transfer and locator waits
  // shouldn't contribute to how long the reader takes to react to an event.
  const sample = await page.evaluateHandle(name => {
    const result = { firstBlocks: 0, ready: 0, longestFrame: 0, find: 0, back: 0, blocks: 0,
      from: "", through: "", at: 0, gaps: 0, longTask: 0 };
    document.addEventListener("change", () => {
      const start = performance.now();
      let previous = start, phase = "change";
      // Exclude the file transfer task, which starts before the change event.
      const collect = (entries: PerformanceEntry[]) => {
        for (const task of entries) {
          if (task.startTime >= start) result.longTask = Math.max(result.longTask, task.duration);
        }
      };
      const tasks = new PerformanceObserver(list => collect(list.getEntries()));
      tasks.observe({ type: "longtask" });
      const check = () => {
        const now = performance.now();
        const article = document.querySelector("article");
        const stage = article?.ariaLabel === name
          ? article.closest<HTMLElement>(".scorro-reader")?.dataset.state ?? "loading" : "replacing";
        if (now - previous >= 50) result.gaps++;
        if (now - previous > result.longestFrame) {
          result.longestFrame = now - previous;
          result.from = phase;
          result.through = stage;
          result.at = previous - start;
        }
        previous = now;
        phase = stage;
        if (article && stage !== "replacing" && article.childElementCount > 1) {
          result.firstBlocks ||= now - start;
          if (stage === "ready") {
            collect(tasks.takeRecords());
            tasks.disconnect();
            result.blocks = article.querySelectorAll("[data-block]").length;
            result.ready = now - start;
            return;
          }
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }, { once: true, capture: true });
    return result;
  }, name);

  await page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/markdown", buffer });
  await page.waitForFunction(s => s.ready > 0, sample);
  // Avoid repeatedly walking the entire article in the test harness. Even
  // checking visibility can force the browser to lay out offscreen text.
  const title = page.locator("article > h1");
  const last = page.locator("article p[data-block]").last();
  await expect(title).toHaveText("Meridian observations");
  await expect(last).toHaveText(LAST_REFERENCE);
  await expect(title).toBeInViewport();
  await expect(last).not.toBeInViewport();
  const toolbar = page.locator(".sc-top");
  await toolbar.getByRole("button", { name: "Find in document" }).click();
  const field = page.locator(".sc-find input");

  // Time each action to the first frame showing the expected passage.
  async function timeJump(target: typeof last, key: "find" | "back") {
    await target.evaluate((node, { key, result }) => {
      const view = node.closest(".sc-scroll")!;
      document.addEventListener(key === "find" ? "input" : "click", () => {
        const start = performance.now();
        const check = () => {
          const bounds = view.getBoundingClientRect();
          const rect = node.getBoundingClientRect();
          if (rect.bottom > bounds.top && rect.top < bounds.bottom) result[key] = performance.now() - start;
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, { once: true, capture: true });
    }, { key, result: sample });
    if (key === "find") await field.fill(LAST_REFERENCE);
    else await toolbar.getByRole("button", { name: "Back", exact: true }).click();
    await page.waitForFunction(({ key, result }) => result[key] > 0, { key, result: sample });
    await expect(target).toBeInViewport();
  }
  await timeJump(last, "find");
  await expect(page.locator(".sc-find [role=status]")).toHaveText("1 / 1");
  await timeJump(title, "back");
  const timings = await sample.jsonValue();
  await sample.dispose();
  return timings;
}

test("Scorro opens a technical report, finds the last reference and returns", async ({ page }) => {
  const preview = process.env.SCORRO_PREVIEW === "1";
  // Keep the diagram warmup independent of the playground's default sample.
  await page.goto((preview ? "/" : "/playground/") + "?sample=experts");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  await page.locator("svg.pele").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  // Exercise cumulative layout costs on a much larger public fixture.
  const report = process.env.SCORRO_STRESS === "1" ? scorroReport(1280) : scorroReport();
  const buffer = Buffer.from(report);
  const before = await rendererHighWater(page);
  const first = await readReport(page, buffer, 0);
  const afterFirst = await rendererHighWater(page);
  const { jsEventListeners } = await cdp.send("Memory.getDOMCounters");
  await cdp.detach();
  console.log(`Scorro ${preview ? "optimized" : "dev"} · ${jsEventListeners} JS event listeners after the first Back`);
  expect(first.blocks).toBeGreaterThan(3000);
  const warm = [];
  for (let run = 1; run <= 3; run++) {
    const timings = await readReport(page, buffer, run);
    expect(timings.blocks).toBe(first.blocks);
    warm.push(timings);
  }
  const afterWarm = await rendererHighWater(page);
  if (before && afterFirst && afterWarm) {
    console.log(`Largest renderer peak RSS (MiB) · demo ${before}, first ${afterFirst}, after warm runs ${afterWarm}`);
  }
  console.log(`Scorro synthetic report, ${report.length} UTF-16 units, ${first.blocks} blocks`);
  for (const [i, run] of [first, ...warm].entries()) {
    const task = run.longTask ? `${run.longTask} ms` : "none ≥50 ms";
    console.log(`Open ${i + 1} · largest gap ${run.longestFrame.toFixed(1)} ms at +${run.at.toFixed(1)} ms (${run.from} → ${run.through}), ${run.gaps} gaps ≥50 ms, longest main-thread task ${task}`);
  }
  console.log("| Elapsed (ms) | First | Warm median | Warm min | Warm max |");
  for (const key of ["firstBlocks", "ready", "longestFrame", "find", "back"] as const) {
    const [low, median, high] = warm.map(r => r[key]).sort((a, b) => a - b);
    console.log(`| ${key} | ${[first[key], median, low, high].map(n => n.toFixed(1)).join(" | ")} |`);
  }
});
