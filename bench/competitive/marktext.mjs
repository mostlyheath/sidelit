// Linux, MarkText 0.24.0, synthetic files only. Run with the official binary in an isolated environment.
// pnpm exec node bench/competitive/marktext.mjs /absolute/path/to/marktext /path/to/fixtures
import { chromium } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import { scorroReport } from "../scorro-report.ts";

const [binary, reports] = process.argv.slice(2);
const fixtures = { small: 80, medium: 420, large: 1280 };
const sizes = Object.keys(fixtures);
const files = new Map();
for (const [size, chapters] of Object.entries(fixtures)) {
  const text = readFileSync(join(reports, size + ".md"), "utf8");
  if (text !== scorroReport(chapters)) throw new Error("Expected unmodified Meridian fixtures");
  files.set(size, text);
}

async function session(size, round) {
  const home = mkdtempSync(join(tmpdir(), "marktext-bench-"));
  const folder = join(home, "reports");
  mkdirSync(folder);
  for (const [name, text] of files) writeFileSync(join(folder, name + ".md"), text);
  writeFileSync(join(folder, "tiny.md"), "# Reset\n\nBetween trials.\n");
  const chapters = fixtures[size];
  const port = 19579;
  const child = spawn(resolve(binary), [
    "--user-data-dir=" + join(home, "profile"), "--ozone-platform=headless", "--disable-gpu",
    "--disable-background-networking", "--disable-component-update", "--proxy-server=127.0.0.1:9",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port,
    // Only for an already sandboxed, disposable Linux test environment without user namespaces.
    ...(process.env.MARKTEXT_DISPOSABLE === "1" ? ["--no-sandbox"] : []), folder
  ], { cwd: home, env: { PATH: "/usr/bin:/bin", USER: "benchmark", HOME: home, TMPDIR: home,
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local"), LANG: "C.UTF-8" }, stdio: "ignore" });
  const exited = once(child, "exit");
  let browser;
  try {
    const url = "http://127.0.0.1:" + port;
    for (let n = 0; n < 100; n++) {
      if (await fetch(url + "/json/version").then(r => r.ok).catch(() => false)) break;
      if (child.exitCode !== null) throw new Error("Launch failed");
      await sleep(100);
    }
    browser = await chromium.connectOverCDP(url);
    const cdp = await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    assert.equal(processInfo.find(p => p.type === "browser")?.id, child.pid);
    const context = browser.contexts()[0];
    const page = context.pages()[0] || await context.waitForEvent("page");
    await page.setViewportSize({ width: 1280, height: 860 });
    const file = name => page.locator('.side-bar-file[data-tree-path$="/' + name + '.md"]');
    await file(size).waitFor({state:"attached"});
    await page.locator(".mu-editor").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await sleep(300);
    async function peak() {
      const renderers = (await cdp.send("SystemInfo.getProcessInfo")).processInfo.filter(p => p.type === "renderer");
      return Math.max(...renderers.map(p => Number(readFileSync("/proc/" + p.id + "/status", "utf8").match(/VmHWM:\s+(\d+)/)[1]) / 1024));
    }
    const baselineMiB = await peak();
    for (let i = 0; i < 3; i++) {
      if (i) {
        await file("tiny").evaluate(n => n.click());
        await page.locator(".mu-editor p").filter({hasText:"Between trials."}).waitFor();
        await sleep(250);
      }
      const times = await file(size).evaluate(node => new Promise((resolve, reject) => {
        let previous = performance.now(), first = 0, gap = 0, gaps = 0;
        const start = previous;
        node.click();
        function frame() {
          const now = performance.now();
          gap = Math.max(now - previous, gap);
          if (now - previous >= 50) gaps++;
          previous = now;
          const editor = document.querySelector(".mu-editor");
          const prose = editor?.querySelector("p.mu-paragraph");
          if (!first && prose?.textContent.startsWith("The observatory logged")) {
            const rect = prose.getBoundingClientRect();
            if (rect.height && rect.top < innerHeight && rect.bottom > 0) first = performance.now() - start;
          }
          const last = editor?.querySelector(".mu-container")?.lastElementChild?.previousElementSibling?.previousElementSibling;
          if (first && last?.textContent === "Hawthorn observatory archive, leaf 938") {
            resolve({ first, complete: performance.now() - start, gap, gaps, width: editor.clientWidth, height: editor.clientHeight });
          } else if (now - start > 60000) reject(new Error("Missing visible prose or last reference"));
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }));
      const peakMiB = await peak();
      const counts = await page.evaluate(() => {
        const e = document.querySelector(".mu-editor");
        return ["h2","p.mu-paragraph","table",".katex"].map(sel => e.querySelectorAll(sel).length);
      });
      assert.deepEqual(counts, [chapters + 1, 7*chapters + 7, Math.ceil(chapters/24), Math.ceil(chapters/24)]);
      const scrollGap = await page.evaluate(async () => {
        const editor = document.querySelector(".mu-editor");
        const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
        let previous = await frame(), gap = 0;
        for (let i=0; i<24; i++) {
          editor.scrollTop += 240;
          const now = await frame();
          gap = Math.max(gap, now - previous);
          previous = now;
        }
        if (editor.scrollTop < 5000) throw new Error("Scroll did not advance");
        return gap;
      });
      console.log(JSON.stringify({size, round, open:i+1, ...times, baselineMiB, peakMiB, counts, scrollGap}));
    }
  } finally {
    await browser?.close();
    child.kill();
    await exited;
    rmSync(home, {recursive:true, force:true});
  }
}
for (let i=0; i < Number(process.env.MARKTEXT_ROUNDS ?? 1); i++) {
  const start = i % sizes.length;
  for (const size of sizes.slice(start).concat(sizes.slice(0,start))) await session(size,i+1);
}
