// Disposable builds. The prepared comparison enables Wasm on both sides.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { parseTree } from "../../packages/engine/dist/parse.js";
import { scorroReport, scorroManual, stationSections, LAST_REFERENCE } from "../scorro-report.ts";
import { trial, router, split, lazy, delivery, opening, recordRoute, overlap } from "./plugin.mjs";

async function site(candidate) {
  const trialBuild = candidate || preparedPair || deliveryPair;
  const packed = candidate && (deliveryPair || process.env.VITE_WASM_PACK === "1");
  const useSplit = candidate ? split : preparedPair;
  const outDir = resolve("test-results/wasm", candidate ? "candidate" : "control");
  await build({ configFile: false, root: "bench/wasm-parser", publicDir: false, logLevel: "error",
    resolve: { conditions: ["worker", "module", "browser", "production"] },
    build: { target: "es2022", outDir, emptyOutDir: true },
    worker: { format: "es", plugins: () => trialBuild ? [trial(useSplit), packed && delivery(), candidate && overlap()] : [] },
    plugins: [trialBuild && router(useSplit), candidate && opening(), packed && delivery(),
      recordRoute("counts"), candidate && overlap()],
  });
  return preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
}

const protocol = readFileSync("docs/host-protocol.md", "utf8");
const manual = stationSections(240) + "\n\nLast station verified.\n";
const broad = process.env.VITE_WASM_BROAD === "1";
const cases = [
  ["compatibility", readFileSync("COMPATIBILITY.md", "utf8"), "Their private v1 page", "mixed"],
  ["performance", readFileSync("docs/performance.md", "utf8"), "compare full snapshots", "wasm"],
  ["protocol", protocol, "Deliberately absent", "wasm"],
  ["manual", manual, "Last station verified", "wasm"],
  ["html", protocol + "\n\nAn <em>inert</em> tag.", "Deliberately absent", "mixed"],
  ["quote", protocol + "\n\n> A quoted passage.", "Deliberately absent", "wasm"],
  ["blocked", protocol, "Deliberately absent", "js"],
  ["math", protocol + "\n\nA final $x_i$ equation.", "Deliberately absent", "mixed"],
  ["declined", protocol + "\n\nSee https://example.org", "Deliberately absent", "mixed"],
  ["meridian", scorroReport(80), LAST_REFERENCE, broad ? "mixed" : "js"],
];
if (process.env.VITE_WASM_PACK === "1") cases.push(["stations", scorroManual(), LAST_REFERENCE, "wasm"]);
const overlapMode = process.env.VITE_WASM_OVERLAP;
if (overlapMode) cases.push(["reset", manual.repeat(2) +
  "\n\n## Appendix\n\nSee [this][fake].\n\n~~~\n[fake]: /not-a-definition\n~~~\n\nReset verified.\n", "Reset verified", "mixed"]);
// Exercise the actual worker, including section overlap, rebasing, compact
// prose, fallback and final assembly. Serialize away from any performance run.
async function corpus(server) {
  const files = execFileSync("git", ["ls-files", "-z", "*.md"], { encoding: "utf8" }).split("\0").filter(Boolean);
  const page = await browser.newPage();
  try {
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    const inputs = files.map(name => [name, readFileSync(name, "utf8")]).filter(([, text]) => text.length >= 16384);
    inputs.push(["synthetic/comments", manual + "\n\n<!-- only metadata -->\n\n## End\n\nNothing hidden."],
      ["synthetic/late-labels", manual + "\n\n## More\n\nSee [notes][end].\n\n## Last\n\n[end]: /notes"],
      ["synthetic/false-heading", manual + "\n\n```md\n\n## Code\n\n```\n\n## Last\n\nDone"],
      ["synthetic/row", manual + "\n\n## End\n\n| A | B |\n| - | - |\n| *A* | 東京 | 😀 |\n| short |"],
      ["synthetic/bad-width", manual + "\n\n## End\n\n| A | B |\n| - | - |\n" + "| one |\n".repeat(7)],
      ["synthetic/CRLF", protocol.replaceAll("\n", "\r\n")],
      ["synthetic/small", "# Small\n\nA `sample`."],
      ["synthetic/unbroken", "`code` ".repeat(9600) + "https://example.org"],
      ["synthetic/meridian", scorroReport(1280)]);
    if (process.env.VITE_WASM_PACK === "1") inputs.push(["synthetic/stations", scorroManual()],
      ["synthetic/long-manual", manual.repeat(6)]);
    for (const [sample, text] of inputs) {
      let fetched = false, adapter = false;
      const record = request => {
        if (request.url().endsWith(".wasm")) fetched = true;
        if (/\/model-[^/]+\.js$/.test(request.url())) adapter = true;
      };
      page.on("request", record);
      const { json, counts } = await page.evaluate(text => window.check(text), text);
      page.off("request", record);
      assert.ok(isDeepStrictEqual(JSON.parse(json), parseTree(text)), "Worker tree mismatch in " + sample);
      assert.equal(adapter, lazy && fetched, "Unexpected adapter request on " + sample);
      if (sample === "synthetic/CRLF" || sample === "synthetic/small") assert.equal(fetched, false);
      if (sample === "synthetic/unbroken") {
        assert.ok(counts.js && !counts.declined && !counts.wasm);
      }
      if (sample === "synthetic/stations" || sample === "synthetic/long-manual") assert.ok(counts.packedNodes);
      if (sample === "synthetic/row") assert.equal(counts.repairedRows, 2);
      if (sample === "synthetic/bad-width") assert.ok(counts.declined && counts.js);
      if (sample === "synthetic/meridian") assert.equal(fetched, broad);
      if ((sample === "synthetic/meridian" && broad) || sample === "synthetic/late-labels") {
        assert.ok(counts.wasm && counts.js, sample);
      }
      console.log(JSON.stringify({ sample, length: text.length, fetched, adapter, counts }));
    }
    // Hold the network response until after the worker has resolved. A
    // stalled download must fall back without an external nudge.
    let pending;
    await page.route("**/*.wasm", route => { pending = route; });
    const stalled = await page.evaluate(async text => Promise.race([
      window.check(text),
      new Promise((_, reject) => setTimeout(() => reject(Error("Stalled module blocked reading")), 5000)),
    ]), protocol);
    assert.ok(pending);
    assert.equal(stalled.counts.wasm, 0);
    assert.deepEqual(JSON.parse(stalled.json), parseTree(protocol));
    await pending.abort().catch(() => {});
    pending = undefined;
    const request = page.waitForRequest("**/*.wasm");
    await page.evaluate(text => window.beginCheck(text), protocol);
    await request;
    assert.equal(await page.evaluate(() => window.cancelCheck()), "AbortError");
    await page.unroute("**/*.wasm");
    if (lazy) {
      const pattern = "**/model-*.js";
      for (const failure of ["blocked", "stalled"]) {
        let intercepted;
        await page.route(pattern, route => {
          intercepted = route;
          if (failure === "blocked") return route.abort();
        });
        const result = await page.evaluate(async text => Promise.race([
          window.check(text),
          new Promise((_, reject) => setTimeout(() => reject(Error("Adapter blocked reading")), 5000)),
        ]), protocol);
        assert.ok(intercepted);
        assert.equal(result.counts.wasm, 0);
        assert.deepEqual(JSON.parse(result.json), parseTree(protocol));
        if (failure === "stalled") await intercepted.abort().catch(() => {});
        await page.unroute(pattern);
        console.log(JSON.stringify({ sample: "synthetic/adapter-" + failure, fallback: "js" }));
      }
    }
    // File pickers can start a worker before the document type is known.
    // Confirm that a queued worker is either used or retired with no leak.
    const prepared = page.waitForEvent("worker");
    await page.evaluate(() => window.prepare());
    const idle = await prepared;
    const retired = new Promise(resolve => idle.once("close", resolve));
    const replacements = [];
    page.on("worker", worker => replacements.push(worker));
    const reopened = await page.evaluate(text => window.check(text), manual);
    assert.equal(replacements.length, split ? 1 : 0);
    await Promise.race([retired, new Promise((_, reject) => {
      setTimeout(() => reject(Error("Prepared worker leaked")), 3000).unref();
    })]);
    assert.ok(reopened.counts.wasm);
    assert.deepEqual(JSON.parse(reopened.json), parseTree(manual));
    console.log(JSON.stringify({ sample: "synthetic/recovery", stalled: "js", canceled: true, retired: true, reused: !split, reopened: "wasm" }));
  } finally { await page.close(); }
}

// Each open gets a fresh browser context. The prepared comparison waits
// for the parser's message handler without giving it any document text.
async function prepareWorker(page) {
  const pending = page.waitForEvent("worker");
  await page.evaluate(() => window.prepare());
  const worker = await pending;
  await worker.evaluate(async () => {
    const deadline = performance.now() + 5000;
    while (typeof self.onmessage !== "function") {
      if (performance.now() > deadline) throw Error("Worker never became ready");
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  });
}

async function workers() {
  const samples = ["docs/host-protocol.md", "docs/development.md", "docs/performance.md", "COMPATIBILITY.md"];
  const cases = samples.map(name => [name, readFileSync(name, "utf8")]);
  if (deliveryPair) cases.push(["synthetic/manual", manual], ["synthetic/long-manual", manual.repeat(6)]);
  cases.push(["synthetic/meridian", scorroReport(1280)]);
  for (let round = 0; round < 6; round++) {
    for (const [sample, text] of cases) {
      let previous;
      for (const candidate of round % 2 ? [1, 0] : [0, 1]) {
        const page = await browser.newPage();
        try {
          let fetched = false;
          page.on("request", request => { if (request.url().endsWith(".wasm")) fetched = true; });
          await page.goto("http://127.0.0.1:" + servers[candidate].httpServer.address().port);
          if (preparedPair) await prepareWorker(page);
          const replacements = [];
          if (preparedPair) page.on("worker", worker => replacements.push(worker));
          const { elapsed, blocks, end, counts } = await page.evaluate(text => window.check(text, false), text);
          assert.equal(end, text.length);
          assert.equal(blocks, previous ?? blocks);
          previous = blocks;
          const expected = (preparedPair || deliveryPair || !!candidate) && (broad || sample !== "synthetic/meridian");
          if (preparedPair) assert.equal(replacements.length, !candidate && expected ? 1 : 0);
          assert.equal(fetched, expected);
          assert.equal(!!counts?.wasm, expected);
          if (deliveryPair) assert.equal(!!counts.packedNodes, !!candidate && expected, sample);
          console.log(JSON.stringify({ sample, round, candidate: !!candidate, fetched, counts,
            worker: deliveryPair ? (candidate ? "packed" : "cloned") : preparedPair ? (candidate ? "reused" : "split") : "cold",
            chromium: browser.version(), blocks, elapsed: +elapsed.toFixed(2) }));
        } finally { await page.close(); }
      }
    }
    cases.push(cases.shift());
  }
}

const deliveryPair = process.argv[2] === "--delivery";
if (process.env.VITE_WASM_PACK === "1") assert.ok(lazy, "Packed transfer requires the lazy Wasm build");
if (deliveryPair) assert.ok(lazy && !broad);
const checkCorpus = process.argv[2] === "--corpus";
const preparedPair = process.argv[2] === "--prepared";
if (preparedPair) assert.ok(lazy && !broad, "Compare prepared workers with default routing");
const checkWorkers = deliveryPair || preparedPair || process.argv[2] === "--workers";
const rounds = checkCorpus || checkWorkers ? 1 : Number(process.argv[2] ?? 8);
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
const servers = [];
const browser = await chromium.launch();
try {
  if (!checkCorpus) servers.push(await site(false));
  servers.push(await site(true));
  if (checkCorpus) await corpus(servers[0]);
  else if (checkWorkers) await workers();
  else for (const [sample, text, query, route] of cases) {
    const expected = parseTree(text);
    let reference, referenceHeadings, referenceDOM;
    for (let round = 0; round < (sample === "blocked" ? 1 : rounds); round++) {
      for (const candidate of round % 2 ? [1, 0] : [0, 1]) {
        const page = await browser.newPage({ viewport: {width: 1280, height: 860} });
        try {
          let fetched = false, blocked = false;
          page.on("request", request => { if (request.url().endsWith(".wasm")) fetched = true; });
          if (sample === "blocked") await page.route("**/*.wasm", route => {
            blocked = true;
            return route.abort();
          });
          await page.goto("http://127.0.0.1:" + servers[candidate].httpServer.address().port);
          const verifyDOM = !!overlapMode && round === 0 && (sample === "stations" || sample === "reset");
          const result = await page.evaluate(args => window.measure(...args), [text, query, verifyDOM]);
          assert.equal(fetched, !!candidate && (broad || sample !== "meridian"), "Unexpected Wasm fetch on " + sample);
          assert.equal(blocked, !!candidate && sample === "blocked");
          assert.equal(result.route, candidate ? route : "js", sample);
          if (candidate && sample === "stations") assert.ok(result.counts.packedNodes);
          if (candidate && sample === "declined") {
            assert.equal(result.counts.declined, 1);
            assert.ok(result.counts.maxDeclined < text.length / 2);
          }
          if (candidate && ["html", "math"].includes(sample)) assert.equal(result.counts.declined, 0);
          const { hit, anchor, ...metrics } = result;
          reference ??= { hit, anchor };
          assert.deepEqual({ hit, anchor }, reference);
          if (round === 0) {
            const { root, headings, rendered } = JSON.parse(await page.evaluate(() => JSON.stringify(window.evidence)));
            assert.deepEqual(root, expected);
            if (verifyDOM) {
              assert.equal(rendered.anchors.length, 12);
              if (!candidate) referenceDOM = rendered;
              else {
                assert.ok(result.counts.ahead);
                if (overlapMode === "stage") {
                  assert.ok(result.counts.staged > 0);
                  assert.equal(result.counts.resets, sample === "reset" ? 1 : 0);
                }
                assert.ok(isDeepStrictEqual(rendered, referenceDOM), "DOM or anchor mismatch in " + sample);
              }
            }
            if (!candidate) referenceHeadings = headings;
            else assert.deepEqual(headings, referenceHeadings);
          }
          console.log(JSON.stringify({ sample, round, candidate: !!candidate, fetched, chromium: browser.version(), ...metrics },
            (_, v) => typeof v === "number" ? +v.toFixed(2) : v));
        } finally { await page.close(); }
      }
    }
  }
} finally {
  await browser.close();
  for (const server of servers) await server.close();
}
