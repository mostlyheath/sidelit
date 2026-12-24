import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { fixtures, report } from "../pdf/fixtures.mjs";
import { scorroReport } from "../scorro-report.ts";
import { rendererPid, memory } from "../renderer-memory.ts";

const rounds = Number(process.env.ROUNDS ?? 3);
const rtt = Number(process.env.RTT_MS ?? 25);
const rate = Number(process.env.MIB_S ?? 10);
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 20 && rtt >= 0 && rtt <= 500 && rate >= 1 && rate <= 1000);
const text = scorroReport();
const docs = new Map([
  ["late.md", Buffer.from(text)],
  ["plain.md", Buffer.from(text.replace("[^ledger]", ""))],
  ["atlas.pdf", report(fixtures.atlas)],
  ["scans.pdf", report(fixtures.scans)],
]);
const tags = new Map([...docs].map(([key, data]) => [key, '"' + createHash("sha256").update(data).digest("hex") + '"']));
const config = { configFile: false, root: resolve("bench/remote"), publicDir: false, logLevel: "error",
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  worker: { format: "es" }, build: { outDir: resolve("test-results/remote/site"), emptyOutDir: true, target: "esnext" } };
await build(config);
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 },
  plugins: [{ name: "generated-only", configurePreviewServer(server) {
    let available = 0;
    server.middlewares.use("/fixture", (req, res) => {
      const key = req.url.slice(1);
      const data = docs.get(key);
      const tag = tags.get(key);
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
      if (!data || !match || (req.headers["if-match"] && req.headers["if-match"] !== tag))
        return res.writeHead(412).end();
      const [begin, end] = match.slice(1).map(Number);
      if (begin > end || end >= data.length) return res.writeHead(416).end();
      const body = data.subarray(begin, end + 1);
      // Requests can overlap their latency, but share one bandwidth budget.
      const now = performance.now();
      available = Math.max(now + rtt, available) + 1000 * body.length / (rate * 1048576);
      setTimeout(() => res.writeHead(206, { "Content-Range": `bytes ${begin}-${end}/${data.length}`,
        "Content-Length": body.length, "Cache-Control": "no-store", ETag: tag }).end(body),
        available - now);
    });
  } }] });
try {
  const browser = await chromium.launch();
  try {
    if (process.env.SWITCH_ONLY === "1") {
      const page = await browser.newPage();
      await page.goto(server.resolvedUrls.local[0]);
      const pid = await rendererPid(page);
      console.log(JSON.stringify({ phase: "start", ...await memory(pid) }));
      for (let batch = 0; batch < 5; batch++) {
        const result = await page.evaluate(() => window.switchReports(100));
        console.log(JSON.stringify({ batch, ...result, ...await memory(pid) }));
      }
      await page.waitForTimeout(2000);
      console.log(JSON.stringify({ phase: "idle", ...await memory(pid) }));
      await page.close();
    } else for (const [name, data] of docs) {
      const page = await browser.newPage();
      page.on("pageerror", error => console.error(error.message));
      await page.goto(server.resolvedUrls.local[0]);
      const pid = await rendererPid(page);
      const modes = name.endsWith(".pdf") ? [0, 1048576, 65536] : [0, 16384, 4096];
      let reference;
      for (let round = -1; round < rounds; round++) {
        for (const chunk of modes) {
          const record = await page.evaluate(input => Promise.race([window.measure(input),
            new Promise((_, reject) => setTimeout(() => reject(Error("Reader timeout")), 60000))]),
            { name, size: data.length, chunk });
          const { pixels, final, preview, ...stats } = record;
          reference ??= pixels ?? final;
          assert.deepEqual(pixels ?? final, reference);
          if (preview) stats.previewMatches = preview === final;
          console.log(JSON.stringify({ round, rtt, rate, ...stats, ...await memory(pid) }));
        }
        modes.push(modes.shift());
      }
      await page.close();
    }
  } finally { await browser.close(); }
} finally { await server.close(); }
