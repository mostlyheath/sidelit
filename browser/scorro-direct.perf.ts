// BROWSER_PORT=5251 pnpm bench:browser scorro-direct
// For production timings, start vite preview on that port first.
import { expect, test } from "@playwright/test";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";
import { installMock } from "./mock";

const median = (values: number[]) => Math.round(values.sort((a, b) => a - b)[Math.floor(values.length / 2)]);

for (const chapters of [64, 420]) {
  test(`desktop Scorro entry, ${chapters} chapters`, async ({ browser, baseURL }) => {
    const path = "/reports/observations.md";
    const text = scorroReport(chapters);
    const observations: { direct: boolean; first: number; ready: number; editor: number }[] = [];
    // Fresh windows. Alternate order so the first page isn't always the same route.
    for (let round = 0; round < 5; round++) {
      for (const direct of round % 2 ? [false, true] : [true, false]) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        try {
          await page.addInitScript(installMock, {
            root: "/reports", files: { [path]: text }, storage: { openMarkdownInScorro: String(direct) },
          });
          await page.goto(baseURL!);
          await page.waitForFunction(() => window.__mock.calls.some(call => call.cmd === "ready"));
          const timing = await page.evaluate(({ path, direct }) => new Promise<{
            first: number; ready: number; editor: number;
          }>((resolve, reject) => {
            let first = 0, editor = 0;
            const start = performance.now();
            window.__mock.queue([{ path, chosen: true, directory: false, source: false, append: false, stops: [] }]);
            function check() {
              const elapsed = performance.now() - start;
              if (elapsed > 30000) return reject(new Error("Reader did not become ready"));
              const mounted = document.querySelector(".rich-editor .ProseMirror > *, .monaco-editor .view-line");
              if (mounted && !editor) {
                if (direct) return reject(new Error("An editor mounted under the direct reader"));
                editor = elapsed;
                window.__mock.emit("menu-action", "scorro");
              }
              const article = document.querySelector(".scorro-page");
              if (article && article.childElementCount > 1) {
                first ||= elapsed;
                if (article.closest('[data-state="ready"]')) return resolve({ first, ready: elapsed, editor });
              }
              requestAnimationFrame(check);
            }
            requestAnimationFrame(check);
          }), { path, direct });
          await expect(page.locator(".scorro-page p[data-block]").last()).toHaveText(LAST_REFERENCE);
          observations.push({ direct, ...timing });
          console.log(JSON.stringify({ bytes: Buffer.byteLength(text), round, direct, ...timing }));
        } finally { await page.close(); }
      }
    }
    for (const direct of [true, false]) {
      const samples = observations.filter(o => o.direct === direct);
      console.log({ bytes: Buffer.byteLength(text), direct, runs: samples.length,
        editorMs: median(samples.map(s => s.editor)), firstBlocksMs: median(samples.map(s => s.first)),
        readyMs: median(samples.map(s => s.ready)) });
    }
  });
}
