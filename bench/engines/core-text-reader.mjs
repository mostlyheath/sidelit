// Benchmark bridge. The JavaScriptCore host supplies strings as values, never script.
import { assemble, blockText, compactParagraph, findMatches, freezeTree, plainText, snapshot } from "../../packages/engine/src/document.ts";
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
  const input = snapshot({ id: "generated", revision: "1", text });
  const children = [], runs = [];
  const parts = reportBlocks(text);
  for (;;) {
    const part = parts.next();
    if (part.done) {
      freezeTree(part.value);
      doc = assemble(input, { ...part.value, children }, false, runs);
      return children.length;
    }
    if (!part.value) {
      children.length = runs.length = 0;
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

export function closeReport() {
  doc = undefined;
}
