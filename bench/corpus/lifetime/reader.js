import { createReader } from "@sidelit/scorro/reader";
import "@sidelit/scorro/page.css";
import { LAST_REFERENCE, scorroReport } from "../../scorro-report.ts";

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const host = document.querySelector("main");
const reader = createReader(host, { onLink() {} });
const article = host.querySelector("article");
const view = article.parentElement;
const saved = [];
window.measure = async (i, chapters, retain) => {
  const id = String(i);
  // Give each open a distinct backing string. Never retain generated reports in the harness.
  const text = scorroReport(chapters, i % 2 === 1) + "\nRevision " + id + ".\n";
  await frame();
  const start = performance.now();
  let last = start, first = 0, gap = 0, done = false, moved = 0, movingGap = 0;
  const opening = reader.open({ id, revision: "1", text }).then(() => { done = true; });
  do {
    await frame();
    const now = performance.now();
    gap = Math.max(gap, now - last);
    if (moved > 0) movingGap = Math.max(movingGap, now - last);
    last = now;
    if (!first) {
      const p = article.querySelector("p");
      const rect = p?.getBoundingClientRect();
      if (rect?.height && rect.top >= 0 && rect.bottom <= innerHeight && p.textContent.startsWith("The observatory"))
        first = performance.now() - start;
    } else if (!done && view.scrollHeight >= view.clientHeight + 120) {
      const before = view.scrollTop;
      view.scrollTop += 120;
      if (view.scrollTop > before) moved++;
    }
    if (now - start > 30000) throw Error("Opening timeout");
  } while (!done);
  await opening;
  if (!first) throw Error("Missed opening");
  const ready = performance.now() - start;
  const begin = performance.now();
  const { matches } = reader.find(LAST_REFERENCE);
  const search = performance.now() - begin;
  if (matches.length !== 1 || !reader.reveal(matches[0])) throw Error("Missing indexed result");
  const jump = performance.now() - begin;
  await frame();
  const passage = article.querySelector('[data-block="' + matches[0].block + '"]');
  const rect = passage.getBoundingClientRect();
  if (!rect.height || rect.bottom <= 0 || rect.top >= innerHeight || passage.textContent !== LAST_REFERENCE)
    throw Error("Result offscreen");
  const visible = performance.now() - begin;
  const selection = getSelection();
  selection.selectAllChildren(passage);
  const anchor = reader.selection();
  selection.removeAllRanges();
  if (anchor?.source !== LAST_REFERENCE || anchor.id !== id) throw Error("Wrong passage");
  if (retain) saved.push(anchor);
  return { first, ready, gap, moved, movingGap, search, jump, visible };
};
window.finish = () => {
  reader.dispose();
  if (saved.some((a, i) => a.id !== String(i) || a.source !== LAST_REFERENCE)) throw Error("Stale anchor");
  return saved.length;
};
