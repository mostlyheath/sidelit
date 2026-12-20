import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";

// Chromium may keep spare renderers. Identify this page's PID with one named
// event, then finish tracing before taking either memory or timing samples.
export async function rendererPid(page: Page) {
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
    if (!processInfo.some(p => p.id === pid && p.type === "renderer")) throw new Error("Could not identify the page renderer");
    return pid;
  } finally { await cdp.detach(); }
}

export async function memory(pid: number) {
  const status = await readFile(`/proc/${pid}/status`, "utf8");
  const rss = Number(status.match(/^VmRSS:\s+(\d+) kB/m)?.[1]);
  const peak = Number(status.match(/^VmHWM:\s+(\d+) kB/m)?.[1]);
  if (!rss || !peak) throw new Error("Renderer resident and peak memory unavailable");
  return { rss, peak };
}
