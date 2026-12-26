import "@sidelit/scorro/page.css";
import { loadDocument, prepareParser } from "@sidelit/scorro/loader";
import { mountPage } from "@sidelit/scorro/reader";
import { findMatches } from "../../packages/engine/src/document";
import { createAnchor } from "../../packages/engine/src/anchors";

const page = document.querySelector("article");
const frame = () => new Promise(requestAnimationFrame);

window.check = async (text, evidence = true) => {
  const start = performance.now();
  const doc = await loadDocument({ id: "corpus", revision: "1", text }, new AbortController().signal);
  const elapsed = performance.now() - start;
  return { elapsed, blocks: doc.root.children.length, end: doc.root.position.end.offset,
    json: evidence ? JSON.stringify(doc.root) : undefined, counts: window.counts };
};

window.prepare = prepareParser;

window.beginCheck = text => {
  const controller = new AbortController();
  const work = loadDocument({ id: "corpus", revision: "stale", text }, controller.signal)
    .then(() => "completed", error => error.name);
  window.cancelCheck = () => {
    controller.abort();
    return work;
  };
};

window.measure = async (text, query) => {
  await Promise.all([400, 500, 600].map(weight => document.fonts.load(weight + ' 20px "IBM Plex Serif"')));
  await frame();
  let stop, model, first, drawing, ready;
  const start = performance.now();
  await new Promise((resolve, reject) => {
    stop = mountPage(page, page.parentElement, { text, id: "trial", revision: "1" }, state => {
      first ??= performance.now() - start;
      if (state.stage === "failed") reject(Error("Open failed"));
      if (state.stage === "drawing" || state.stage === "ready") drawing ??= performance.now() - start;
      if (state.stage === "ready") {
        model = state.doc;
        ready = performance.now() - start;
        resolve();
      }
    }, () => {});
  });
  await frame();
  await frame();
  const painted = performance.now() - start;
  const search = performance.now();
  if (!window.find(query)) throw Error("Missing native search target");
  const range = getSelection().getRangeAt(0);
  range.startContainer.parentElement.scrollIntoView({block:"center"});
  await frame();
  await frame();
  const rect = range.getBoundingClientRect();
  if (range.toString() !== query || rect.height <= 0 || rect.bottom <= 0 || rect.top >= innerHeight)
    throw Error("Wrong native search destination");
  const find = performance.now() - search;
  const hit = findMatches(model, query).matches[0];
  const anchor = createAnchor(model, hit);
  if (!anchor || anchor.quote !== query) throw Error("Missing anchor");
  const counts = window.counts;
  const route = counts?.wasm ? (counts.js || counts.repairedRows ? "mixed" : "wasm") : "js";
  const result = { route, counts, first, drawing, ready, painted, find, hit, anchor, count: model.root.children.length };
  // Compare the complete worker result outside the clocks.
  window.evidence = { root: model.root, headings: model.headings };
  stop();
  return result;
};
