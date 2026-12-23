// Isolated public fixture only. Keep the raw inspector graph in memory.
import { webkit } from "@playwright/test";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import { installMock } from "../../browser/mock.ts";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";

// A separate, instrumented run. Count explicit cleanup, never save a
// callback or observed node in a strong collection.
function traceLifetime() {
  const workers = new WeakSet(), observers = new WeakSet(), listeners = [];
  const counts = { workers: 0, terminated: 0, observers: 0, disconnected: 0 };
  function watch(prototype, method, before) {
    const original = prototype[method];
    prototype[method] = function(...args) {
      before(this, ...args);
      return original.apply(this, args);
    };
  }
  watch(Worker.prototype, "postMessage", (worker, message) => {
    if (message?.text && !workers.has(worker)) { workers.add(worker); counts.workers++; }
  });
  watch(Worker.prototype, "terminate", worker => {
    if (workers.delete(worker)) counts.terminated++;
  });
  for (const type of [ResizeObserver, IntersectionObserver]) {
    watch(type.prototype, "observe", (observer, node) => {
      if (node.closest(".scorro-reader") && !observers.has(observer)) {
        observers.add(observer);
        counts.observers++;
      }
    });
    watch(type.prototype, "disconnect", observer => {
      if (observers.delete(observer)) counts.disconnected++;
    });
  }
  watch(EventTarget.prototype, "addEventListener", (target, type, fn, options) => {
    if (!fn || !["copy", "scroll", "focusin", "selectionchange"].includes(type)) return;
    if (target !== document && !target.matches?.(".sc-scroll, .scorro-page")) return;
    const record = { target: new WeakRef(target), fn: new WeakRef(fn), type, removed: false };
    listeners.push(record);
    options?.signal?.addEventListener("abort", () => { record.removed = true; }, { once: true });
  });
  watch(EventTarget.prototype, "removeEventListener", (target, type, fn) => {
    for (const item of listeners) {
      if (item.type === type && item.fn.deref() === fn && item.target.deref() === target) item.removed = true;
    }
  });
  window.lifetime = () => ({ ...counts, listeners: listeners.length,
    removed: listeners.filter(item => item.removed).length, selections: getSelection().rangeCount,
    collapsed: getSelection().isCollapsed, anchorConnected: getSelection().anchorNode?.isConnected,
    anchorInPage: !!window.refs[1].deref()?.contains(getSelection().anchorNode),
    children: window.refs[1].deref()?.childElementCount,
    highlights: CSS.highlights?.get("scorro-found")?.size ?? 0 });
}

// JSC inspector snapshots v3 have four integers per node and edge. Walk
// outward from the synthetic root. Never publish arbitrary property names.
function summarize({ version, nodes, edges, nodeClassNames, edgeTypes, edgeNames }) {
  if (version !== 3 || nodes.length % 4 || edges.length % 4 || nodes[0] !== 0) throw Error("Unknown heap format");
  const classes = [], next = new Uint32Array(edges.length / 4), heads = [];
  let bytes = 0;
  for (let i = 0; i < nodes.length; i += 4) {
    classes[nodes[i]] = nodeClassNames[nodes[i + 2]];
    bytes += nodes[i + 1];
  }
  const model = new Map(), targets = new Map();
  for (let i = 0; i < edges.length; i += 4) {
    const from = edges[i], index = i / 4 + 1;
    next[index - 1] = heads[from] ?? 0;
    heads[from] = index;
    if (edgeTypes[edges[i + 2]] !== "Property") continue;
    const name = edgeNames[edges[i + 3]];
    if (name?.startsWith("scorroProbe")) targets.set(name.slice(11), from);
    const field = ["root", "headings", "input"].indexOf(name);
    if (field >= 0) model.set(from, (model.get(from) ?? 0) | 1 << field);
  }
  for (const [id, mask] of model) if (mask === 7) targets.set("Model", id);
  // Locate the array indexing the first and last real block by identity.
  if (targets.has("First")) {
    const sources = new Set();
    for (let i = 0; i < edges.length; i += 4) {
      if (classes[edges[i]] !== "Array" || edgeTypes[edges[i + 2]] !== "Index") continue;
      if (edges[i + 1] !== targets.get("First") && edges[i + 1] !== targets.get("Last")) continue;
      if (sources.has(edges[i])) targets.set("Ordered", edges[i]);
      sources.add(edges[i]);
    }
  }
  const parents = new Int32Array(classes.length).fill(-1);
  const queue = [0];
  for (let n = 0; n < queue.length; n++) {
    for (let j = heads[queue[n]]; j; j = next[j - 1]) {
      const i = (j - 1) * 4, to = edges[i + 1];
      if (!to || parents[to] !== -1) continue;
      parents[to] = i;
      queue.push(to);
    }
  }
  const paths = {}, unrooted = [];
  for (const [name, target] of targets) {
    const path = [];
    for (let id = target; id;) {
      const i = parents[id];
      // Some native wrappers have no path from JSC's synthetic root.
      if (i < 0) { unrooted.push(name); break; }
      const kind = edgeTypes[edges[i + 2]], key = edgeNames[edges[i + 3]];
      path.unshift([kind, ["memoizedState", "doc", "current", "children", "stateNode", "alternate",
        "child", "return", "sibling", "next", "root", "earlyControl"].includes(key) ? key : "", classes[id]]);
      id = edges[i];
    }
    if (!unrooted.includes(name)) paths[name] = path;
  }
  return { nodes: nodes.length / 4, bytes, paths, unrooted };
}

function rss(pid) {
  // Linux WebProcess RSS, separate from the physical footprint on macOS.
  const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(" ").filter(Boolean);
  const status = readFileSync(`/proc/${pid}/status`, "utf8");
  return (/^Name:\s+WPEWebProcess/m.test(status) ? Number(status.match(/VmRSS:\s+(\d+)/)[1]) : 0)
    + children.reduce((sum, child) => sum + rss(child), 0);
}

const server = await preview({ configFile: false, build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 5261, strictPort: true } });
try {
  for (const mode of ["untouched", "closed", "live"]) {
    const browser = await webkit.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
      const file = "/samples/report.md";
      await page.addInitScript(installMock, { root: "/samples", open: [], files: { [file]: scorroReport(1280) }, targets: [] });
      await page.goto(server.resolvedUrls.local[0]);
      const home = page.locator(".app:not([inert]) .home-bar");
      await home.waitFor();
      const trace = process.env.SCORRO_TRACE_CLOSE === "1";
      if (trace) await page.evaluate(traceLifetime);
      await page.evaluate(path => {
        window.earlyControl = { scorroProbeEarly: {} };
        window.__mock.queue([{ path, directory: false, chosen: true, source: false, append: false, stops: [] }]);
      }, file);
      await page.locator('.scorro-reader[data-state="ready"]').waitFor();
      await page.evaluate(async () => {
        const reader = document.querySelector(".scorro-reader");
        const article = reader.querySelector(".scorro-page");
        const pane = reader.querySelector(".sc-scroll");
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        for (let i = 0; i < 30; i++) { pane.scrollTop += 80; await frame(); }
        pane.scrollTop = 0;
        await frame();
        let fiber = reader[Object.keys(reader).find(k => k.startsWith("__reactFiber$"))], model;
        for (; fiber; fiber = fiber.return) {
          for (let hook = fiber.memoizedState; hook; hook = hook.next) {
            if (hook.memoizedState?.stage === "ready") model = hook.memoizedState.doc;
          }
          if (model) break;
        }
        if (!model || model.root.children.length < 10000) throw Error("Missing final model");
        article.scorroProbePage = {};
        article.lastElementChild.scorroProbeGroup = {};
        fiber.scorroProbeFiber = {};
        window.refs = [window.earlyControl, article, article.lastElementChild, fiber, model].map(x => new WeakRef(x));
      });
      if (trace) {
        await page.locator('.sc-top [aria-label="Find in document"]').click();
        await page.locator(".sc-find input").fill(LAST_REFERENCE);
        await page.waitForFunction(() => CSS.highlights?.get("scorro-found")?.size === 1);
        await page.evaluate(query => {
          const mark = CSS.highlights.get("scorro-found");
          const range = [...mark][0];
          if (range.toString() !== query) throw Error("Wrong highlight");
          const page = document.querySelector(".scorro-page");
          const first = page.firstElementChild, last = page.lastElementChild.lastElementChild;
          first.scorroProbeFirst = {};
          last.scorroProbeLast = {};
          mark.scorroProbeHighlight = {};
          range.scorroProbeRange = {};
          window.refs.push(...[first, last, mark, range].map(x => new WeakRef(x)));
        }, LAST_REFERENCE);
      }
      const lifetime = () => trace ? page.evaluate(() => window.lifetime()) : undefined;
      const open = await lifetime();
      if (mode !== "live") {
        await page.evaluate(() => {
          delete window.earlyControl;
          document.querySelector('.sc-top [aria-label="Close document"]').click();
        });
        await home.waitFor();
      }
      const check = () => page.evaluate(() => window.refs.map(ref => !!ref.deref()));
      const pid = process.pid;
      const before = await check(), rssKiB = rss(pid);
      if (!rssKiB) throw Error("No WebProcess reading");
      const current = await lifetime();
      let snapshot, enabled;
      if (mode !== "untouched") {
        const session = page._connection.toImpl(page).delegate._session;
        await session.send("Heap.enable");
        enabled = await check();
        snapshot = summarize(JSON.parse((await session.send("Heap.snapshot")).snapshotData));
      } else await page.waitForTimeout(500);
      console.log(JSON.stringify({ mode, browser: browser.version(), rssKiB, open, current, before, enabled, after: await check(), snapshot }));
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
