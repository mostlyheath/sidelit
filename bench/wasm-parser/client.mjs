import "@sidelit/scorro/page.css";
import { loadDocument, prepareParser } from "@sidelit/scorro/loader";
import { mountPage } from "@sidelit/scorro/reader";
import { findMatches } from "../../packages/engine/src/document";
import { selectionAnchor } from "../../packages/engine/src/render-anchor";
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

// Compare the actual per-block DOM after the clocks stop. The frame budget
// may change grouping, but each individual block and selection must match.
function rendered(model) {
  const markup = Array.from(page.querySelectorAll("[data-block]"), block => block.outerHTML);
  if (markup.length !== model.root.children.length) throw Error("Missing rendered blocks");
  const anchors = [];
  for (const selector of ["h2", "li code", "pre code", "td code"]) {
    const elements = page.querySelectorAll(selector);
    for (const index of [0, Math.floor(elements.length / 2), elements.length - 1]) {
      const node = elements[index].firstChild;
      const selection = getSelection();
      selection.setBaseAndExtent(node, 0, node, node.length);
      const anchor = selectionAnchor(page, model);
      if (!anchor || anchor.quote !== node.data) throw Error("Missing selection anchor for " + selector);
      anchors.push(anchor);
      selection.removeAllRanges();
    }
  }
  return { markup, anchors };
}

window.measure = async (text, query, verifyDOM) => {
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
  if (verifyDOM) window.evidence.rendered = rendered(model);
  stop();
  return result;
};
