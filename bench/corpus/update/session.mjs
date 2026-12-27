import "@sidelit/scorro/page.css";
import { createReader } from "@sidelit/scorro/reader";
import { createAnchor, resolveAnchor, sourceRanges, parseDocument } from "@sidelit/scorro";
import { edits, manualText, stationFor } from "./edits.mjs";
import { LAST_REFERENCE as target } from "../../scorro-report.ts";

const reader = createReader(document.querySelector("main"));
const frame = () => new Promise(requestAnimationFrame);
let revision = 0, heading, anchor;
const input = text => ({ id: "manual", text, revision: String(revision) });
function check(ok, reason) {
  if (!ok) throw Error("Edit " + revision + " " + reason);
}

window.start = async () => {
  const text = manualText();
  const doc = await reader.open(input(text));
  heading = document.querySelector("article h1");
  anchor = createAnchor(doc, reader.find(target).matches[0]);
  check(anchor && heading, "missing reference");
  await document.fonts.ready;
  await frame();
  await frame();
  return { units: text.length, blocks: doc.root.children.length };
};

function lookup() {
  const start = performance.now();
  const { matches } = reader.find(target);
  const ms = performance.now() - start;
  const doc = reader.document, hit = matches[0];
  check(matches.length === 1 && hit.revision === String(revision) &&
    sourceRanges(doc, hit)?.[0].start === doc.input.text.indexOf(target), "wrong indexed source");
  return ms;
}

// Each station retains "ab" once. The typing burst temporarily adds a
// second hit. Verify the actual text runs and their rebased source offsets.
function liveLookup(cycle, step) {
  const start = performance.now();
  const { matches, truncated } = reader.find("ab");
  const ms = performance.now() - start;
  const typed = step <= 46 ? step : Math.max(2, 92 - step);
  check(!truncated && matches.length === cycle + Number(typed >= 2) + Number(typed >= 28), "stale hit count");
  const doc = reader.document;
  let previous = -1;
  for (const hit of matches) {
    const at = sourceRanges(doc, hit)?.[0].start;
    check(hit.revision === String(revision) && at > previous && doc.input.text.slice(at, at + 2) === "ab",
      "incorrect live match");
    previous = at;
  }
  return ms;
}

window.run = async (first, count, readTree, activeFind) => {
  const updates = [], indexed = [];
  for (let cycle = first; cycle < first + count; cycle++) {
    const station = stationFor(cycle);
    for (const [kind, from, to] of edits(station)) {
      const old = reader.document.input.text;
      const text = old.replace(from, to);
      check(old !== text, "fixture did not change");
      revision++;
      const next = input(text);
      const start = performance.now();
      const doc = await reader.update(next);
      if (readTree) check(doc.root.children.at(-1).position.end.offset <= text.length, "invalid final block");
      updates.push([kind, performance.now() - start]);
      check(heading.isConnected && doc.input.revision === next.revision && doc.input.text === text,
        "lost mount or stale revision during " + kind);
      if (activeFind) indexed.push(liveLookup(cycle, revision - cycle * 100));
      else if (revision % 25 === 0) indexed.push(lookup());
      if (revision % 10 === 0) await frame();
    }
    const result = resolveAnchor(reader.document, anchor);
    check((result.status === "moved" || result.status === "unchanged") &&
      sourceRanges(reader.document, result.match)?.[0].start === reader.document.input.text.indexOf(target),
      "annotation lost");
  }
  return { updates, indexed };
};

window.probe = async () => {
  reader.goTo(0);
  const selection = document.getSelection();
  selection.collapse(heading.firstChild, 0);
  await frame();
  await frame();
  const start = performance.now();
  const found = window.find(target, true, false, false);
  const ms = performance.now() - start;
  const hit = reader.selection();
  check(found && hit?.quote === target && hit.revision === String(revision) &&
    hit.ranges[0].start === reader.document.input.text.indexOf(target), "wrong native source");
  selection.removeAllRanges();
  reader.goTo(0);
  await frame();
  await frame();
  return ms;
};

window.verify = () => {
  const doc = reader.document;
  const fresh = parseDocument(doc.input);
  // Property order differs between the worker and main-thread parser.
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  check(canonical(doc.headings) === canonical(fresh.headings) && canonical(doc.root) === canonical(fresh.root),
    "tree differs from full parse");
};
window.finish = () => {
  reader.dispose();
  heading = anchor = undefined;
};
