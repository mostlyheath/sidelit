import { plainText, visitParagraph, type ScorroDocument } from "@sidelit/scorro";
import { papers, type Preferences } from "./preferences";

// A plain text projection is deliberately separate from source offsets, anchors
// and the Markdown serializer. All attributed ranges are UTF-16, like NSRange.
export function macText(doc: ScorroDocument, prefs: Preferences) {
  let text = "";
  const spans: number[] = [];
  const mark = (from: number, kind: number) => {
    if (text.length > from) spans.push(from, text.length - from, kind);
    if (spans.length > 300_000) throw Error("Too many styles");
  };
  function append(node: Parameters<typeof plainText>[0], depth: number) {
    if (depth > 64) throw Error("Too deeply nested");
    const start = text.length;
    switch (node.type) {
      case "heading":
      case "paragraph":
      case "strong":
      case "emphasis":
      case "delete":
      case "link":
      case "linkReference":
        for (const child of node.children) append(child, depth + 1);
        if (node.type === "heading") mark(start, 3 + Math.min(node.depth, 3));
        if (node.type === "strong") mark(start, 0);
        if (node.type === "emphasis") mark(start, 1);
        if (node.type === "delete") mark(start, 3);
        break;
      case "text": case "break": text += plainText(node); break;
      case "image": case "imageReference": text += node.alt || "[Image]"; break;
      case "inlineCode": case "code": text += node.value; mark(start, 2); break;
      default: {
        // Keep equations, tables, lists, raw HTML and note labels legible as
        // inert Markdown. Never interpret attributes or resolve resources.
        const from = node.position?.start.offset, to = node.position?.end.offset;
        if (from === undefined || to === undefined) throw Error("Missing source range");
        text += doc.input.text.slice(from, to);
        mark(start, 2);
      }
    }
  }
  for (const block of doc.root.children) {
    if (block.type === "definition") continue;
    if (text) text += "\n";
    // Preserve compact paragraph ownership for large reports.
    if (block.type === "paragraph" && visitParagraph(block, doc.input.text, (kind, value) => {
      const start = text.length;
      text += value;
      if (kind === "strong") mark(start, 0);
      if (kind === "emphasis") mark(start, 1);
    })) continue;
    append(block, 0);
  }
  const [, paper, ink] = papers[prefs.theme];
  return { text, spans, complete: !doc.partial, size: prefs.size ?? 20, serif: prefs.serif,
    gap: prefs.gap, leading: prefs.leading, paper: parseInt(paper.slice(1), 16), ink: parseInt(ink.slice(1), 16) };
}
