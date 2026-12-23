// Diagnostic only. Separate the first text field, pointer listener changes,
// sibling mutations, and focus invalidation from the packaged Mac comparison.
import { webkit } from "@playwright/test";
import { preview } from "vite";
import { installMock } from "../../browser/mock.ts";
import { scorroReport } from "../scorro-report.ts";

const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 5261, strictPort: true } });
const browser = await webkit.launch();
const viewport = { width: 1024, height: 653 };
try {
  const trials = [0, 80, 420, 1280].map(chapters => ({ chapters }));
  for (const css of ["box-shadow:none", "overflow:visible", "border-radius:0", "isolation:isolate",
    "transform:translateZ(0)", "position:fixed", ""]) {
    trials.push({ chapters: 80, css });
  }
  for (const { chapters, css } of trials) {
    const page = await browser.newPage({ viewport });
    if (chapters) {
      const path = "/samples/report.md";
      await page.addInitScript(installMock, { root: "/samples", open: [], files: { [path]: scorroReport(chapters) }, targets: [] });
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator(".app:not([inert]) .home-bar").waitFor();
      await page.evaluate(path => window.__mock.queue([{ path, directory: false, chosen: true, source: false, append: false, stops: [] }]), path);
      await page.locator('.scorro-reader[data-state="ready"]').waitFor();
      if (css !== undefined) await page.addStyleTag({ content: `.app[data-paper] .sc-main .sc-find {${css}}` });
    }
    const result = await page.evaluate(async controlsOnly => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
      const article = document.querySelector(".scorro-page");
      const pane = article?.parentElement;
      const main = pane?.parentElement;
      const find = document.querySelector('.sc-top button[aria-label="Find in document"]');
      const open = async () => {
        await frame();
        const start = performance.now();
        if (find) find.click();
        else document.body.append(document.createElement("input"));
        if (!find) document.querySelector("input").focus();
        await Promise.resolve();
        const sync = performance.now() - start;
        const next = await frame() - start;
        const input = document.querySelector(find ? ".sc-find input" : "input");
        if (!input || document.activeElement !== input) throw Error("Input did not receive focus");
        if (find) document.querySelector('button[aria-label="Close search"]').click();
        else input.remove();
        await frame();
        return { sync, next };
      };
      const initial = await open();
      await new Promise(resolve => setTimeout(resolve, 1000));
      const settled = await open();
      if (!article || controlsOnly) return { initial, settled };
      const samples = [];
      const style = document.createElement("style");
      document.head.append(style);
      const control = main.querySelector(".sc-paragraph-action");
      if (!control?.hidden || control.nextElementSibling) throw Error("Expected the resting paragraph control");
      // A read after each change makes its pending style/layout cost observable.
      const flush = action => {
        const start = performance.now();
        action();
        void article.offsetWidth;
        return performance.now() - start;
      };
      const noop = () => {};
      for (let round = 0; round < 3; round++) {
        const times = {};
        for (const type of ["pointerover", "pointerleave"]) {
          times[type] = flush(() => main.addEventListener(type, noop));
          times[type + "Off"] = flush(() => main.removeEventListener(type, noop));
        }
        const sibling = document.createElement("div");
        sibling.hidden = true;
        times.append = flush(() => main.append(sibling));
        times.remove = flush(() => sibling.remove());
        times.removeLast = flush(() => control.remove());
        times.restore = flush(() => main.append(control));
        // An unrelated selector never matches. Compare only how it is written.
        for (const kind of round === 1 ? ["combined", "split"] : ["split", "combined"]) {
          style.textContent = (kind === "split" ? ".unused:hover .icon, .unused:focus-within .icon"
            : ".unused:is(:hover,:focus-within) .icon") + " { opacity: 1 }";
          await frame();
          times[kind] = await open();
        }
        style.textContent = "";
        await frame();
        samples.push(times);
      }
      return { initial, settled, layout: article.className, samples };
    }, css !== undefined);
    console.log(JSON.stringify({ browser: browser.version(), platform: process.platform, chapters, css, ...result }));
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
