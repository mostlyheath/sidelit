import { mkdir, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { scorroReport } from "../bench/scorro-report";
import { installMock } from "./mock";
import { paper } from "./pdf-fixture";

const report = [
  "## Desktop reading session",
  "",
  "Median milliseconds across three fresh Chromium windows per width, with a mocked desktop bridge. Search includes the 180 ms typing delay.",
  "",
  "| Width | Markdown ready | PDF first page | Find bar | Find last page | Back to Markdown | Longest frame |",
  "|---|---:|---:|---:|---:|---:|---:|",
];
test.afterAll(async () => {
  await mkdir("test-results", { recursive: true });
  await writeFile("test-results/reading-session.md", report.join("\n") + "\n");
  console.log(report.join("\n"));
});

// Measure through the desktop shell. The native bridge is mocked, including
// document reads, so this cannot measure disk, host or network latency.
for (const width of [390, 1280]) {
  test("reading session at " + width + " px", async ({ browser, baseURL }) => {
    const md = "/samples/observations.md", pdf = "/samples/observations.pdf";
    const files = { [md]: scorroReport(64), [pdf]: paper().buffer.toString("latin1") };
    const samples: Record<"markdown" | "firstPage" | "find" | "search" | "back" | "longestFrame", number>[] = [];
    for (let run = 0; run < 3; run++) {
      const page = await browser.newPage({ viewport: { width, height: 840 } });
      const errors: string[] = [];
      page.on("pageerror", err => errors.push(err.name));
      try {
        await page.addInitScript(installMock, { root: "/samples", files, open: [], targets: [] });
        await page.goto(baseURL!);
        await page.locator(".app:not([inert]) .home-bar").waitFor();
        samples.push(await page.evaluate(async ({ md, pdf }) => {
          const queue = (path: string) => window.__mock.queue([{ path, directory: false, chosen: true, source: false, append: false, stops: [] }]);
          const ready = () => document.querySelector('.scorro-reader[data-state="ready"] .scorro-page p[data-block]');
          let longestFrame = 0;
          function measure(begin: () => void, complete: () => unknown): Promise<number> {
            return new Promise((resolve, reject) => {
              const start = performance.now();
              let previous = start;
              begin();
              function check() {
                const now = performance.now();
                longestFrame = Math.max(now - previous, longestFrame);
                previous = now;
                if (complete()) resolve(Math.round(now - start));
                else if (now - start > 10000) reject(new Error("Reading session stalled"));
                else requestAnimationFrame(check);
              }
              requestAnimationFrame(check);
            });
          }
          const markdown = await measure(() => queue(md), ready);
          const firstPage = await measure(() => queue(pdf), () =>
            document.querySelector('.pdf-page canvas') && document.querySelector('.pdf-text')?.textContent?.includes("Observation 1"));
          const find = await measure(() => window.__mock.emit("menu-action", "find"), () => document.querySelector(".pdf-find input"));
          const search = await measure(() => {
            const input = document.querySelector<HTMLInputElement>(".pdf-find input")!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Observation 32");
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }, () => document.querySelector('.pdf-page[data-page="32"] .pdf-hit'));
          const back = await measure(() => document.querySelector<HTMLButtonElement>(".tab.active .tab-close")!.click(), ready);
          return { markdown, firstPage, find, search, back, longestFrame: Math.round(longestFrame) };
        }, { md, pdf }));
        await expect(page.locator(".pdf-reader, .rich-editor, .monaco-editor")).toHaveCount(0);
        expect(errors).toEqual([]);
        expect(await page.evaluate(() => window.__mock.calls.filter(c => ["save_document", "save_copy"].includes(c.cmd)).length)).toBe(0);
      } finally { await page.close(); }
    }
    const median = (key: keyof typeof samples[number]) => samples.map(sample => sample[key]).sort((a, b) => a - b)[1];
    report.push("| " + [width, median("markdown"), median("firstPage"), median("find"), median("search"),
      median("back"), median("longestFrame")].join(" | ") + " |");
  });
}
