import "@sidelit/scorro/page.css";
import { loadDocument } from "@sidelit/scorro/loader";
import { createReader, createSectionView, matchRange } from "@sidelit/scorro/reader";

const host = document.querySelector("main");
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const now = () => performance.now();
const onLink = () => {};
let reader, model, input, last, queries;
const close = () => {
  reader?.dispose();
  if (host.childNodes.length) throw Error("Reader left attached elements");
  reader = model = input = last = queries = undefined;
};
window.closeReader = close;
window.openPaper = async ({ mode, report }) => {
  input = { id: "paper", revision: "1", text: report.text };
  last = report.terms[0];
  queries = report.terms.slice(1);
  await frame();
  const start = now();
  let previous = start, active = true;
  const gaps = [];
  function tick() {
    const t = now();
    gaps.push(Math.round((t - previous) * 10) / 10);
    previous = t;
    if (active) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  let target, available, firstModel;
  function seek() {
    available = now() - start;
    [target] = reader.find(last).matches;
    if (!target || !reader.reveal(target)) throw Error("Indexed lookup failed");
  }
  const visible = async () => {
    await frame();
    await frame();
    const el = host.querySelector('[data-block="' + target.block + '"]');
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = new Range();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.data.indexOf(last);
      if (at === -1) continue;
      range.setStart(node, at);
      range.setEnd(node, at + last.length);
      break;
    }
    const rect = range.getBoundingClientRect();
    if (!el?.textContent.includes(last) || !rect?.height || rect.bottom <= 0 || rect.top >= innerHeight)
      throw Error("Wrong destination");
    return now() - start;
  };
  let hit;
  if (mode === "section") {
    model = await loadDocument(input, new AbortController().signal);
    firstModel = now() - start;
    reader = createSectionView(host, model, { onLink });
    seek();
    hit = visible();
  } else {
    reader = createReader(host, { onLink, onState(state) {
      if (!hit && state.navigable) {
        seek();
        hit = visible();
      }
    } });
    model = await reader.open(input);
  }
  const mounted = now() - start;
  const reached = await hit;
  await document.fonts.ready;
  await frame();
  active = false;
  const ready = now() - start;
  await frame();
  const count = host.querySelectorAll("[data-block]").length;
  if (!reached || (mode === "section" ? count > 64 : count !== model.root.children.length))
    throw Error("Incomplete view");
  return { available, firstModel, reached, mounted, ready, gaps, count, blocks: model.root.children.length };
};
window.navigate = async () => {
  const jumps = [];
  for (const needle of queries) {
    const start = now();
    const [match] = reader.find(needle).matches;
    if (!match || !reader.reveal(match)) throw Error("Failed jump");
    await frame();
    await frame();
    const el = host.querySelector('[data-block="' + match.block + '"]');
    const range = matchRange(model, match, el);
    const rect = range?.getBoundingClientRect();
    if (range?.toString() !== needle || !rect.height || rect.top >= innerHeight || rect.bottom <= 0)
      throw Error("Missing exact match");
    jumps.push(now() - start);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const anchor = reader.selection();
    if (anchor?.quote !== needle || anchor.ranges[0].start !== input.text.indexOf(needle))
      throw Error("Wrong source position");
    selection.removeAllRanges();
  }
  return jumps;
};
window.whole = async mode => {
  const start = now();
  if (mode === "section") {
    reader.dispose();
    reader = createReader(host, { onLink });
    if (await reader.open(model) !== model) throw Error("Reparsed snapshot");
  }
  await frame();
  const full = now() - start;
  if (host.querySelectorAll("[data-block]").length !== model.root.children.length) throw Error("Missing blocks");
  const then = now();
  if (!window.find(last, true, false, true) || getSelection().toString() !== last) throw Error("Native search failed");
  const range = getSelection().getRangeAt(0);
  const view = host.querySelector(".sc-scroll");
  view.scrollTop += range.getBoundingClientRect().top - view.clientHeight / 2;
  await frame();
  await frame();
  const pos = range.getBoundingClientRect();
  if (!pos.height || pos.bottom <= 0 || pos.top >= innerHeight) throw Error("Wrong native position");
  return { full, native: now() - then, fullAndNative: now() - start };
};
