import { pipeline } from "./pipelines";
import { scorroReport, scorroPaper, scorroManual, LAST_REFERENCE } from "../scorro-report";
import "@sidelit/scorro/page.css";
import "../../src/scorro/reader.css";
import "katex/dist/katex.min.css";

const params = new URLSearchParams(location.search);
const manual = params.get("fixture") === "manual";
const paper = params.get("fixture") === "paper";
const report = manual ? scorroManual : paper ? scorroPaper : scorroReport;
const host = document.querySelector<HTMLDivElement>("#root")!;
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
type Open = (text: string, ready: () => void) => () => void;
let failure: unknown;

async function setup(name: string): Promise<Open> {
  if (name === "crepe") {
    const { default: Rich } = await import("../../src/Rich");
    const { createRoot } = await import("react-dom/client");
    const { sourceReason } = await import("../../src/fidelity");
    await import("../../src/style.css");
    return (text, ready) => {
      const reason = sourceReason(text);
      if (reason) throw Error(reason);
      const root = createRoot(host);
      root.render(<Rich path="Meridian.md" text={text} history={null}
        onError={e => { failure = e; }} onChange={() => { failure = Error("Unexpected edit"); }} />);
      // The document and the asynchronous equation decorations must both be present.
      const observe = () => {
        if (failure) return;
        if (host.querySelectorAll(".katex").length === Math.ceil(chapters / 24) && host.textContent?.includes(LAST_REFERENCE)) ready();
        else requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
      return () => root.unmount();
    };
  }
  host.className = "scorro scorro-reader";
  const view = document.createElement("div");
  view.className = "sc-scroll";
  const article = document.createElement("article");
  article.className = "scorro-page";
  view.append(article);
  host.append(view);
  if (name === "scorro" || name === "scorro-preparsed") {
    const { mountPage } = await import("../../src/scorro/surface");
    // Diagnostic only. Keep the ordinary comparison inclusive of parsing.
    const prepared = name === "scorro-preparsed" ? await (await import("@sidelit/scorro/loader")).loadDocument(
      { text: report(chapters), id: "meridian", revision: "1" }, new AbortController().signal) : undefined;
    return (text, ready) => mountPage(article, view, prepared ?? { text, id: "meridian", revision: "1" }, state => {
      if (import.meta.env.MODE === "find-trace" && state.stage === "drawing") performance.mark("drawing");
      if (state.stage === "ready") ready();
      if (state.stage === "failed") failure = Error(state.error);
    }, () => {});
  }
  const render = await pipeline(name);
  return (text, ready) => {
    // Only generated inputs. Neither this benchmark page nor these adapters ship in the app.
    article.innerHTML = render(text);
    ready();
    return () => article.replaceChildren();
  };
}

const startPhrase = manual ? "Check each station" : "The observatory logged each exposure";
async function run(open: Open | undefined, chapters: number) {
  const text = report(chapters);
  getSelection()?.removeAllRanges();
  await frame();
  const start = performance.now();
  // In the startup trial both renderers pay for their dynamic imports.
  // Track setup separately so network waits aren't reported as frame stalls.
  let last = start, openGap = 0, first = 0, done = false;
  if (!open) {
    open = await setup(params.get("name")!);
    last = performance.now();
  }
  const setupMs = last - start;
  if (import.meta.env.MODE === "find-trace") performance.mark("open-start");
  const dispose = open(text, () => {
    if (import.meta.env.MODE === "find-trace") performance.mark("ready");
    done = true;
  });
  let observed = false;
  const intervals: number[] = [];
  while (true) {
    await frame();
    if (failure) throw failure;
    const now = performance.now();
    if (now - start > 30000) throw Error("Incomplete rendering: " + host.querySelectorAll(".katex").length + " equations");
    intervals.push(now - last);
    openGap = Math.max(openGap, now - last);
    last = now;
    if (!first) {
      const p = host.querySelector("p");
      if (p?.textContent?.includes(startPhrase)) {
        const rect = p.getBoundingClientRect();
        if (rect.top >= 0 && rect.bottom <= innerHeight && rect.width > 0) first = performance.now() - start;
      }
    }
    // Include a rendering opportunity after the last append for all adapters.
    if (observed) break;
    observed = done;
  }
  if (import.meta.env.MODE === "find-trace") performance.mark("complete");
  const complete = last - start;
  const fontsLoading = document.fonts.status === "loading";
  const view = host.querySelector<HTMLElement>(".sc-scroll, .rich-editor")!;
  const counts = {
    sections: Array.from(host.querySelectorAll("h2")).filter(h => h.textContent?.startsWith(manual ? "Station " : "Observation ")).length,
    // Crepe also creates tables for editor controls.
    tables: Array.from(host.querySelectorAll("table")).filter(t => t.textContent?.includes(manual ? "Station" : "Exposure")).length,
    math: host.querySelectorAll(".katex").length,
    links: Array.from(host.querySelectorAll('a, [role="link"]')).filter(a => a.textContent === (manual ? "the map" : "the catalogue")).length,
    ...(paper && { citations: host.textContent?.match(/García et al\. \[\d+(?:, \d+|–\d+)?\]/g)?.length }),
    ...(manual && { code: host.querySelectorAll("pre code").length, items: host.querySelectorAll("li").length }),
  };
  const valid = manual
    ? counts.math === 0 && counts.tables === chapters && counts.links === chapters &&
      counts.code === chapters && counts.items === chapters * 2
    : counts.math === Math.ceil(chapters / 24) && counts.tables === counts.math && counts.links === chapters * 6;
  if (!first || !host.textContent?.includes(LAST_REFERENCE) || counts.sections !== chapters || (paper && counts.citations !== chapters * 6) || !valid) {
    throw Error("Content check failed: " + JSON.stringify({ first, counts, end: host.textContent?.slice(-160) }));
  }
  await document.fonts.ready;
  await frame();
  // Includes the content assertions above. Keep the original DOM clock separate.
  const fontFrame = performance.now() - start;
  if (import.meta.env.MODE === "find-trace") performance.mark("scroll-start");
  last = performance.now();
  let scrollGap = 0;
  for (let i = 0; i < 48; i++) {
    view.scrollTop += 180;
    await frame();
    const now = performance.now();
    scrollGap = Math.max(scrollGap, now - last);
    last = now;
  }
  if (view.scrollTop < 8000) throw Error("Scrolling failed");
  view.scrollTop = 0;
  await frame();
  await frame();
  if (import.meta.env.MODE === "find-trace") {
    performance.mark("scroll-end");
    if (params.has("settled")) await new Promise(resolve => setTimeout(resolve, 5000));
    performance.mark("find-start");
  }
  const findStart = performance.now();
  // The same browser text search for every renderer, independent of app Find implementations.
  const found = window.find(LAST_REFERENCE);
  const native = performance.now() - findStart;
  if (import.meta.env.MODE === "find-trace") performance.mark("find-return");
  const selection = getSelection()!;
  if (!found || selection.toString() !== LAST_REFERENCE) throw Error("Missing final reference");
  const range = selection.getRangeAt(0);
  range.startContainer.parentElement!.scrollIntoView({block: "center"});
  if (import.meta.env.MODE === "find-trace") performance.mark("center-end");
  await frame();
  await frame();
  const rect = range.getBoundingClientRect();
  if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= innerHeight) throw Error("Reference not visible " + rect.top);
  const find = performance.now() - findStart;
  if (import.meta.env.MODE === "find-trace") performance.mark("visible");
  intervals.sort((a, b) => a - b);
  return { first, complete, native, frames: intervals.length,
    p95: intervals[Math.ceil(intervals.length * .95) - 1], stalls: intervals.filter(n => n > 50).length,
    fontFrame, fontsLoading, openGap, scrollGap, find, counts, setupMs, dispose: () => {
    selection.removeAllRanges();
    view.scrollTop = 0;
    dispose();
  }};
}

declare global {
  interface Window {
    measure?: () => Promise<Omit<Awaited<ReturnType<typeof run>>, "dispose">>;
    find(s: string): boolean;
  }
}
const chapters = Number(params.get("chapters"));
if (![80, 420, 1280].includes(chapters)) throw Error("Unknown fixture");
const loaded = params.has("startup") ? Promise.resolve(undefined) : setup(params.get("name")!);
void loaded.then(open => {
  let cleanup: (() => void) | undefined;
  window.measure = async () => {
    cleanup?.();
    const { dispose, ...result } = await run(open, chapters);
    cleanup = dispose;
    return result;
  };
});
