// Benchmark bridge. The JavaScriptCore host supplies strings as values, never script.
import { assemble, blockText, compactParagraph, findMatches, freezeTree, plainText, snapshot, visitParagraph } from "../../packages/engine/src/document.ts";
import { parseTree, reportBlocks } from "../../packages/engine/src/parse.ts";
import { expandBlock, prosePreview } from "../../packages/engine/src/prose.ts";
import { LAST_REFERENCE } from "../scorro-report.ts";

let doc;

function project(node, text) {
  const spans = [];
  if (node.type === "paragraph" || node.type === "heading") {
    let start = 0;
    for (const child of node.children) {
      const part = plainText(child);
      if (text.slice(start, start + part.length) !== part) throw Error("Block text mismatch");
      if (child.type === "strong" || child.type === "linkReference") {
        spans.push({ start, length: part.length, bold: child.type === "strong" });
      }
      start += part.length;
    }
    if (start !== text.length) throw Error("Missing inline span");
  }
  return { text, heading: node.depth ?? 0, spans };
}

// Mirror the bounded preview and keep it separate from the authoritative parse.
export function preview(text) {
  let prefix = prosePreview(text);
  if (!prefix) {
    prefix = parseTree(text.slice(0, 1024), true);
    prefix.children.pop();
  }
  const [heading, prose] = prefix.children;
  if (heading?.type !== "heading" || prose?.type !== "paragraph") throw Error("Missing opening");
  return JSON.stringify([heading, prose].map(node => project(node, plainText(node))));
}

// Consume Scorro's section parser in this VM. There is no DOM or worker
// boundary, so only the blocks needed by Core Text cross into Swift.
export function openReport(text) {
  startReport(text);
  while (!advanceReport()) { /* synchronous benchmark */ }
  return doc.root.children.length;
}

// An interactive host can stop between sections, including during a fallback.
let pending;
export function startReport(text) {
  closeReport();
  pending = buildReport(text);
}

export function advanceReport() {
  if (!pending.next().done) return false;
  pending = undefined;
  return true;
}

function* buildReport(text) {
  const input = snapshot({ id: "generated", revision: "1", text });
  const children = [], runs = [];
  const parts = reportBlocks(text);
  for (;;) {
    const part = parts.next();
    if (part.done) {
      freezeTree(part.value);
      doc = assemble(input, { ...part.value, children }, false, runs);
      return;
    }
    if (!part.value) {
      children.length = runs.length = 0;
      yield;
      continue;
    }
    const first = children.length;
    for (const block of part.value) {
      if (block.type === "prose") {
        if (children.length > first && runs.at(-1) === children.length) runs[runs.length - 1]++;
        else runs.push(children.length, children.length + 1);
        if (!block.depth) {
          children.push(compactParagraph(text, block));
          continue;
        }
      }
      const node = expandBlock(text, block);
      freezeTree(node);
      children.push(node);
    }
    yield;
  }
}

export function blockAt(i) {
  return JSON.stringify(project(doc.root.children[i], blockText(doc, i)));
}

export function search(tag = "") {
  // For the replacement workload, require the unique middle heading in the
  // currently indexed document before looking up the common destination.
  if (tag) {
    const check = findMatches(doc, "Observation " + tag + "V");
    if (check.truncated || check.matches.length !== 1) throw Error("Wrong revision");
  }
  const { matches, truncated } = findMatches(doc, LAST_REFERENCE);
  if (truncated || matches.length !== 1) throw Error("Expected one complete match");
  return JSON.stringify({ target: matches[0], query: LAST_REFERENCE });
}

// A single backing string lets TextKit own selection across distant passages.
// Coordinates and the newline separators are in UTF-16, as in NSRange.
export function textStorage() {
  const parts = [], starts = [], styles = [];
  let offset = 0;
  for (let i = 0; i < doc.root.children.length; i++) {
    const node = doc.root.children[i];
    const text = blockText(doc, i);
    parts.push(text);
    starts.push(offset);
    let at = offset;
    // Walking compact children would permanently expand the inline tree.
    if (node.type === "paragraph" && visitParagraph(node, doc.input.text, (kind, value) => {
      if (kind === "strong" || kind === "linkReference") styles.push(at, value.length, kind === "strong" ? -1 : 0);
      at += value.length;
    })) {
      if (at !== offset + text.length) throw Error("Wrong compact span length");
    } else {
      const { heading, spans } = project(node, text);
      if (heading) styles.push(offset, text.length, heading);
      for (const span of spans) styles.push(offset + span.start, span.length, span.bold ? -1 : 0);
    }
    offset += text.length + 1;
  }
  return { text: parts.join("\n"), ranges: JSON.stringify({ starts, styles }) };
}

export function closeReport() {
  pending = undefined;
  doc = undefined;
}
