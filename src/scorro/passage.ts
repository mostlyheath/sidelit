import { blockText, type plainText, type ScorroDocument, type ScorroMatch } from "@sidelit/scorro";
import { matchRange } from "@sidelit/scorro/reader";

interface Parts {
  ranges: Range[];
  formulas: HTMLElement[];
}

/** Map a resolved passage to the mounted block without touching its text or selection. */
export function passageParts(doc: ScorroDocument, match: ScorroMatch, block: HTMLElement): Parts {
  const empty: Parts = { ranges: [], formulas: [] };
  const root = doc.root.children[match.block];
  const { start, end } = match;
  if (!root || doc.partial || block.dataset.block !== String(match.block) ||
    !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return empty;

  if (root.type === "table" || (!block.matches(".scorro-math") && !block.querySelector(".scorro-math, sup.scorro-reference, br"))) {
    const range = matchRange(doc, match, block);
    if (range) return { ranges: [range], formulas: [] };
  }

  // Walk the same children as selectionAnchor. KaTeX glyphs and generated
  // footnote numbers can repeat the selected text at unrelated DOM offsets.
  const text = blockText(doc, match.block);
  if (end > text.length) return empty;
  const parts: Parts = { ranges: [], formulas: [] };
  let offset = 0;
  function visit(node: Parameters<typeof plainText>[0], el: Node): boolean {
    const from = offset;
    if (node.type === "inlineMath" || node.type === "math") {
      if (!(el instanceof HTMLElement) || !el.matches(".scorro-math") || el.dataset.tex !== node.value) return false;
      offset += node.value.length;
      if (start < offset && end > from) {
        if (start > from || end < offset) return false;
        parts.formulas.push(el);
      }
      return true;
    }
    if (node.type === "footnoteReference") return el instanceof HTMLElement && el.matches("sup.scorro-reference");
    if (node.type === "break") return el.nodeName === "BR" && text[offset++] === "\n";
    if (node.type === "text" || node.type === "inlineCode") {
      if (node.type === "inlineCode" && el.nodeName === "CODE" && el.childNodes.length === 1) el = el.firstChild!;
      if (el.nodeType !== Node.TEXT_NODE || el.textContent !== node.value) return false;
      offset += node.value.length;
      if (start < offset && end > from) {
        const range = new Range();
        range.setStart(el, Math.max(start - from, 0));
        range.setEnd(el, Math.min(end, offset) - from);
        parts.ranges.push(range);
      }
      return true;
    }
    if (node.type === "image" || node.type === "imageReference") {
      if (!(el instanceof HTMLElement) || !el.matches(".scorro-image") || el.textContent !== (node.alt || "Image")) return false;
      // The alternative is the original first text node even with a loaded
      // image. Never include the host's controls in a painted passage.
      if (!node.alt) return true;
      return !!el.firstChild && visit({ type: "text", value: node.alt }, el.firstChild);
    }
    if (!("children" in node)) return false;
    const skip = node.type === "footnoteDefinition" ? 1 : 0;
    if (skip && (!(el.firstChild instanceof HTMLElement) || !el.firstChild.matches("sup.scorro-reference"))) return false;
    if (node.children.length + skip !== el.childNodes.length) return false;
    const separated = ["blockquote", "list", "listItem", "footnoteDefinition"].includes(node.type);
    return node.children.every((child, i) => {
      if (i && separated && text[offset++] !== "\n") return false;
      return visit(child, el.childNodes[i + skip]);
    });
  }
  return visit(root, block) && offset === text.length ? parts : empty;
}
