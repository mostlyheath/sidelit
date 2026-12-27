// Measure existing DOM under each built reader's actual stylesheet. No Markdown
// parsing, plugin startup, font loading or cloning inside the timed interval.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";

const rounds = Number(process.argv[2] ?? 12);
const baseline = process.argv[3];
assert.ok(baseline && Number.isInteger(rounds) && rounds > 0, "Pass rounds and a saved app.js");
const builds = [["before", baseline], ["current", process.env.SCORRO_CANDIDATE ?? "extensions/bb-plugin-scorro/dist/app.js"]];
const text = Array.from({ length: 600 }, (_, i) =>
  "## Task " + i + "\n\n- Run **step " + i + "** with `--check`.\n- Review the output before continuing.\n\n" +
  "| Name | Value |\n| --- | --- |\n| State | Running |\n| Index | " + i + " |\n\n").join("") + "## Final target";

async function prepare(browser, path) {
  const page = await browser.newPage();
  const attached = page.waitForEvent("frameattached");
  await openPlugin(page, await readFile(path, "utf8"), "manual.md", text);
  const frame = await attached;
  const render = await frame.locator('.scorro-reader[data-state="ready"]').evaluateHandle(async reader => {
    await document.fonts.ready;
    // Keep the reader's pane, theme, sizing and selectors but leave the live
    // reader's observer callbacks, ranges and mutable state on its old nodes.
    const shell = reader.cloneNode(true);
    const article = shell.querySelector(".scorro-page");
    const pane = article.parentElement;
    const templates = {};
    for (const [name, selector] of [["lists", "ul"], ["tables", ".scorro-table"], ["manual", "[data-block]"]]) {
      const fragment = document.createDocumentFragment();
      for (const node of article.querySelectorAll(selector)) fragment.append(node.cloneNode(true));
      if (name !== "manual") fragment.append(article.lastElementChild.cloneNode(true));
      templates[name] = fragment;
    }
    article.replaceChildren();
    reader.replaceWith(shell);
    return async name => {
      const nodes = templates[name].cloneNode(true);
      await new Promise(requestAnimationFrame);
      pane.scrollTop = 0;
      void article.offsetHeight;
      const start = performance.now();
      article.append(nodes);
      const height = article.offsetHeight;
      const end = performance.now();
      const found = window.find("Final target");
      const native = performance.now() - end;
      if (!found || getSelection()?.toString() !== "Final target") throw Error("Native Find missed the target");
      const width = article.querySelector("th")?.getBoundingClientRect().width;
      const count = article.childElementCount;
      getSelection().removeAllRanges();
      article.replaceChildren();
      return { count, height, width, mount: end - start, native };
    };
  });
  // The counters span the whole replay, including reset. The wall clocks
  // above cover just the append through layout, then the exact Find call.
  const client = await page.context().newCDPSession(page);
  await client.send("Performance.enable", { timeDomain: "threadTicks" });
  async function counters() {
    const { metrics } = await client.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map(m => [m.name, m.value]));
  }
  return async name => {
    const start = await counters();
    const result = await render.evaluate((measure, name) => measure(name), name);
    const end = await counters();
    const ms = key => (end[key] - start[key]) * 1000;
    return { ...result, style: ms("RecalcStyleDuration"), layout: ms("LayoutDuration") };
  };
}

const browser = await chromium.launch();
try {
  const readers = new Map();
  for (const [name, path] of builds) readers.set(name, await prepare(browser, path));
  for (let round = -1; round < rounds; round++) {
    for (const name of ["tables", "lists", "manual"]) {
      for (const [build] of round % 2 ? builds.slice().reverse() : builds) {
        const result = await readers.get(build)(name);
        assert.equal(result.count, name === "manual" ? 1801 : 601);
        assert.ok(result.style > 0 && result.layout > 0);
        if (round >= 0) console.log(JSON.stringify({ round, name, build, ...result }));
      }
    }
  }
} finally { await browser.close(); }
