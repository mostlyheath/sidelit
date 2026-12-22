// Diagnostic only. Some variants deliberately lose formatting or semantics.
// Reuse a warmed article to isolate traversal costs, never for competitive runs.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { resolve } from "node:path";
import { scorroReport, LAST_REFERENCE } from "../scorro-report.ts";

const outDir = resolve(process.argv[2] ?? "dist-playground");
const modes = (process.argv[3] ?? "stock,short,tiny,joined,unmarked,real,all,stock").split(",");
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.locator('.scorro-reader[data-state="ready"]').waitFor();
  await page.locator("input[type=file]").setInputFiles({ name: "report.md", mimeType: "text/markdown", buffer: Buffer.from(scorroReport(1280)) });
  await page.waitForFunction(() => document.querySelector('.scorro-reader[data-state="ready"] article')?.ariaLabel === "report.md");
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.original = document.querySelector("article").cloneNode(true);
    window.style = document.head.appendChild(document.createElement("style"));
  });
  for (const mode of modes) {
    if (!["stock", "short", "tiny", "joined", "unmarked", "real", "spacing", "all", "isolation", "pre"].includes(mode))
      throw Error("Unknown mode " + mode);
    const result = await page.evaluate(async ([mode, target, n]) => {
      const frame = () => new Promise(requestAnimationFrame);
      const a = document.querySelector("article"), pane = a.parentElement;
      const copy = window.original.cloneNode(true);
      const styles = {
        all: '.sc-batch>:is(p,h2,h3) {display:inline} .sc-batch>:is(p,h2,h3)::after {content:"\\A";white-space:pre}',
        isolation: '.sc-batch p {contain:layout}',
        real: '.sc-batch{white-space:pre-line;line-height:.89em;text-wrap:pretty} .sc-batch>p {display:inline;white-space:normal;line-height:1.63}',
        spacing: `
          .sc-batch { white-space: pre-line; line-height: 0; text-wrap: pretty }
          :where(.sc-batch) > * { white-space: normal; line-height: 1.63 }
          .sc-batch > p[role=paragraph] { display: inline }
          .sc-batch > p:has(+ p)::after, .sc-batch > p + p:last-child::after {
            content: "";
            vertical-align: -.89em;
          }`,
        pre: '.sc-batch>p {white-space:pre-wrap}',
      };
      window.style.textContent = styles[mode] ?? "";
      if (mode === "short" || mode === "tiny") {
        const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.length > 40) node.data = node.data.slice(0, mode === "tiny" ? 1 : 20);
        }
      }
      if (mode === "joined") {
        for (const group of copy.querySelectorAll(".sc-batch")) {
          const nodes = [...group.children];
          group.replaceChildren();
          for (let i = 0; i < nodes.length; i += 5) {
            const p = document.createElement("p");
            p.textContent = nodes.slice(i, i + 5).map(el => el.textContent).join(" ");
            group.appendChild(p);
          }
        }
      }
      if (mode === "unmarked") for (const el of copy.querySelectorAll("p")) el.textContent = el.textContent;
      if (mode === "real" || mode === "spacing") {
        for (const p of copy.querySelectorAll(".sc-batch > p + p")) {
          if (mode === "spacing") {
            p.previousElementSibling.setAttribute("role", "paragraph");
            p.setAttribute("role", "paragraph");
          }
          p.before("\n\n");
        }
      }
      a.replaceChildren(...copy.childNodes);
      pane.scrollTop = 0;
      await frame(); await frame();
      const chars = a.innerText.length;
      await frame();
      const sync = [], visible = [];
      for (let i = 0; i < n; i++) {
        getSelection().removeAllRanges();
        pane.scrollTop = 0;
        await frame(); await frame();
        const start = performance.now();
        if (!window.find(target)) throw Error("No result");
        sync.push(Math.round(performance.now() - start));
        const range = getSelection().getRangeAt(0);
        range.startContainer.parentElement.scrollIntoView({ block: "center" });
        await frame(); await frame();
        const box = range.getBoundingClientRect(), rect = pane.getBoundingClientRect();
        if (range.toString() !== target || !box.height || box.top >= rect.bottom || box.bottom <= rect.top) throw Error("Offscreen");
        visible.push(Math.round(performance.now() - start));
      }
      // A faster layout is not useful if it joins adjacent paragraphs in Find.
      const second = a.querySelector(".sc-batch > p + p");
      let boundary;
      if (second) {
        const left = second.previousElementSibling.textContent.slice(-16);
        const right = second.textContent.slice(0, 16);
        boundary = ["", " ", "  ", "\n", "\n\n"].map(separator => {
          getSelection().removeAllRanges();
          const query = left + separator + right;
          const found = window.find(query, false, false, true);
          return { query, found };
        });
      }
      return { mode, chars, elements: a.querySelectorAll("*").length, sync, visible, boundary };
    }, [mode, LAST_REFERENCE, Number(process.argv[4] ?? 5)]);
    console.log(JSON.stringify(result));
  }
} finally {
  await browser.close();
  await server.close();
}
