// Generated fixtures only. Never point this driver at an installed host.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { build, preview } from "vite";
import { chromium } from "@playwright/test";
import { config } from "./site.mjs";
import { fixtures, report } from "../pdf/fixtures.mjs";
import { openFixture, unit } from "./host.mjs";

const tern = process.argv.includes("--tern");
const rounds = Number(process.env.ROUNDS ?? 2);
assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 6);
const key = randomBytes(24).toString("hex");
const jobs = [];
const slices = process.env.SLICES === "1";
const tailTest = process.env.TAIL === "1";
const prefetch = process.env.PREFETCH === "1";
assert([slices, prefetch, tailTest].filter(Boolean).length <= 1);
for (const name of prefetch || tailTest || slices ? ["scans.pdf"] : ["atlas.pdf", "scans.pdf"]) {
  const input = report(fixtures[name.split(".")[0]]);
  for (let round = 0; round < rounds; round++) {
    const modes = slices ? [[unit, false], [65536, false]] : tailTest ? [[unit, false], [unit, true]] :
      (prefetch ? [unit, 8 * unit] : [0, unit]).map(initial => [initial, false]);
    for (const [initial, tail] of round % 2 ? modes.reverse() : modes) {
      const chunk = Math.min(initial, unit);
      jobs.push({ input, spec: { name, size: input.length, chunk, initial, tail, index: jobs.length, round } });
    }
  }
}
const done = Promise.withResolvers();
const references = new Map();
let current;
let index = 0;
async function serve(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const url = req.url;
  if (url === "/next" && req.method === "GET" && !current) {
    if (index === jobs.length) {
      res.writeHead(204).end();
      done.resolve();
      return;
    }
    const { input, spec } = jobs[index];
    const finish = Promise.withResolvers();
    current = { finish, spec };
    await openFixture(input, async ({ read, slice, stats }) => {
      current.read = spec.chunk === 65536 ? slice : read;
      current.sent = 0;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(spec));
      const result = await finish.promise;
      assert(result.name === spec.name && result.size === spec.size && result.chunk === spec.chunk);
      assert(result.bytes === current.sent && current.sent <= stats.hostBytes && result.firstMs > 0);
      if (spec.tail) assert(result.tailHit, "Prefetched tail was unused");
      assert(Array.isArray(result.pixels) && result.pixels.length === 2);
      if (!references.has(spec.name)) references.set(spec.name, result.pixels);
      assert.deepEqual(result.pixels, references.get(spec.name));
      const { firstMs, firstBytes, firstRequests, lastMs, bytes, requests } = result;
      console.log(JSON.stringify({ route: tern ? "tern" : "chromium", ...spec, ...stats,
        firstMs, firstBytes, firstRequests, lastMs, bytes, requests }));
    });
    index++;
    const ack = current.ack;
    current = undefined;
    ack.writeHead(204).end();
    return;
  }
  if (url === "/result" && req.method === "POST" && current && !current.ack) {
    let text = "";
    for await (const part of req) {
      text += part;
      assert(text.length < 4096);
    }
    const result = JSON.parse(text);
    assert(!result.failed, "The reader rejected a generated transfer");
    current.ack = res;
    current.finish.resolve(result);
    return;
  }
  const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
  if (req.method !== "GET" || !current?.read || url !== "/" + index || !match)
    return res.writeHead(404).end();
  const [, from, to] = match;
  const { body, tag } = await current.read(Number(from), Number(to) + 1, req.headers["if-match"]);
  current.sent += body.length;
  res.writeHead(206, { "Content-Range": `bytes ${from}-${to}/${current.spec.size}`,
    "Content-Type": "application/octet-stream", "Content-Length": body.length, ETag: tag }).end(body);
}

await build(config);
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 },
  plugins: [{ name: "scorro-host-probe", configurePreviewServer(server) {
    server.middlewares.use("/live/" + key, (req, res) => {
      serve(req, res).catch(error => {
        if (!res.headersSent) res.writeHead(409).end();
        done.reject(error);
      });
    });
  } }] });
const url = server.resolvedUrls.local[0] + "?live=" + key;
const command = input => {
  const reply = JSON.parse(execFileSync("tern", ["browser", JSON.stringify(input)],
    { timeout: 12000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  assert(reply.ok);
  return reply.ok;
};
let browser, block;
const timeout = setTimeout(() => done.reject(Error("Benchmark deadline expired")), 300000);
try {
  if (tern) {
    const owner = Number(process.env.TERN_PANE);
    assert(Number.isSafeInteger(owner) && owner > 0);
    block = command({ op: "open", owner, how: "beside", url }).block;
  } else {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(url);
  }
  await done.promise;
} finally {
  clearTimeout(timeout);
  current?.finish.reject(Error("Benchmark stopped"));
  await browser?.close();
  try {
    if (block) command({ op: command({ op: "state", block }).url === url ? "close" : "release", block });
  } finally { await server.close(); }
}
