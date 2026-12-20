// SCORRO_PREVIEW=1 against the built playground. No private files or desktop bridge.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { ParseReply, ParseRequest } from "@sidelit/scorro/loader";
import { scorroReport } from "../bench/scorro-report";

// Chromium may keep spare renderers. Identify this page's PID with one named
// event, then finish tracing before taking either memory or timing samples.
async function rendererPid(page: Page) {
  const cdp = await page.context().browser()!.newBrowserCDPSession();
  const marker = "scorro-parser-baseline";
  let pid = 0;
  try {
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const event of value) if (event.name === marker) pid = Number(event.pid);
    });
    await cdp.send("Tracing.start", { categories: "blink.user_timing", transferMode: "ReportEvents" });
    await page.evaluate(name => { performance.mark(name); }, marker);
    const done = new Promise<void>(resolve => cdp.once("Tracing.tracingComplete", () => resolve()));
    await cdp.send("Tracing.end");
    await done;
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    if (!processInfo.some(p => p.id === pid && p.type === "renderer")) throw new Error("Could not identify the parser renderer");
    return pid;
  } finally { await cdp.detach(); }
}

async function memory(pid: number) {
  const status = await readFile(`/proc/${pid}/status`, "utf8");
  const rss = Number(status.match(/^VmRSS:\s+(\d+) kB/m)?.[1]);
  const peak = Number(status.match(/^VmHWM:\s+(\d+) kB/m)?.[1]);
  if (!rss || !peak) throw new Error("Renderer resident and peak memory unavailable");
  return { rss, peak };
}

test("Scorro parser worker on the public report without drawing the article", async ({ browser, browserName, baseURL, page }) => {
  test.skip(process.env.SCORRO_PREVIEW !== "1" || browserName !== "chromium" || process.platform !== "linux",
    "Requires the optimized playground, local Linux Chromium, CDP and /proc.");

  // Learn the bundled module URL from a disposable context. The measured
  // renderer loads only a blank same-origin page and the real parser worker.
  const demo = await browser.newPage({ baseURL });
  let url: string;
  try {
    const [worker] = await Promise.all([demo.waitForEvent("worker", { timeout: 30_000 }), demo.goto("/")]);
    url = worker.url();
    expect(new URL(url).origin).toBe(new URL(demo.url()).origin);
    expect(new URL(url).pathname).toMatch(/\.js$/);
  } finally { await demo.close(); }
  await page.route("**/parser-only.html", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/parser-only.html");
  const pid = await rendererPid(page);
  const text = scorroReport();
  // Keep the CDP transfer of the report outside the timed worker operation.
  const input = await page.evaluateHandle(data => data, { text, url });
  const before = await memory(pid);
  const result = await page.evaluate(async ({ text, url }) => {
    const start = performance.now();
    const worker = new Worker(url, { type: "module" });
    try {
      return await new Promise<{ blocks: number; compact: number; end?: number; ms: number }>((resolve, reject) => {
        let blocks = 0, compact = 0;
        worker.onerror = worker.onmessageerror = () => reject(new Error("Scorro parser worker failed"));
        worker.onmessage = ({ data }: MessageEvent<ParseReply>) => {
          // Count the wire format only. The full reader benchmark includes
          // reconstructing the prose nodes, freezing them and drawing them.
          if (data.type === "reset") blocks = compact = 0;
          if (data.type === "blocks") {
            blocks += data.children.length;
            for (const child of data.children) if (child.type === "prose") compact++;
          }
          if (data.type === "pause") worker.postMessage({ type: "resume" } satisfies ParseRequest);
          if (data.type === "complete") resolve({ blocks, compact, end: data.root.position?.end.offset, ms: performance.now() - start });
          if (data.type === "error") reject(new Error(data.reason));
        };
        worker.postMessage({ text, preview: false } satisfies ParseRequest);
      });
    } finally { worker.terminate(); }
  }, input);
  const after = await memory(pid);
  await input.dispose();
  expect(result.blocks).toBe(3843);
  expect(result.compact).toBeGreaterThan(0);
  expect(result.compact).toBeLessThan(result.blocks);
  expect(result.end).toBe(text.length);
  expect(await page.evaluate(() => document.body.childElementCount)).toBe(0);

  const mib = (kib: number) => (kib / 1024).toFixed(1);
  console.log(`Scorro worker · ${text.length} UTF-16 units · ${result.blocks} blocks · ${result.ms.toFixed(1)} ms from launch through final message, preview off`);
  console.log(`${result.compact} compact prose blocks. Loader reconstruction excluded.`);
  console.log(`Renderer ${pid} MiB · baseline RSS ${mib(before.rss)}, prior VmHWM ${mib(before.peak)}, final VmHWM ${mib(after.peak)}, peak minus baseline RSS ${mib(after.peak - before.rss)}`);
  console.log("RSS covers the entire renderer, including worker startup and message copies. VmHWM includes earlier peaks. Other processes are excluded.");
});
