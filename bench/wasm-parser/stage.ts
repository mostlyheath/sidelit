// This module is only injected into disposable browser benchmarks.
import { isCompact, type ScorroDocument, type ScorroInput } from "../../packages/engine/src/document";
import { createRenderer, type ScorroRenderer } from "../../packages/engine/src/render";

type Block = ScorroDocument["root"]["children"][number];
type Descendant = Parameters<typeof isCompact>[0];

// No references, links, images, math, diagrams or raw HTML. Keep compact
// paragraphs lazy and leave large tables to the normal row scheduler.
function independent(node: Descendant, budget: { left: number }): boolean {
  if (--budget.left < 0) return false;
  switch (node.type) {
    case "text": case "inlineCode": case "break": return true;
    case "code": return node.lang?.toLowerCase() !== "mermaid";
    case "paragraph": if (isCompact(node)) return false; break;
    case "heading": case "table": case "tableRow": case "tableCell":
    case "list": case "listItem": case "strong": case "emphasis":
    case "delete": case "blockquote": break;
    default: return false;
  }
  for (const child of node.children) if (!independent(child, budget)) return false;
  return true;
}

// Keep detached elements private to this mount. A retry clears every
// prepared node. Only the exact, committed array can claim the result.
export function staging(input: ScorroInput, signal: AbortSignal) {
  let blocks: Block[] | undefined, painter: ScorroRenderer | undefined;
  let next = 0;
  const detached = new Map<Block, HTMLElement>();
  function reset() {
    detached.clear();
    next = 0;
    blocks = painter = undefined;
  }
  signal.addEventListener("abort", reset, { once: true });
  return {
    reset,
    prepare(children: Block[]) {
      if (signal.aborted || children.length <= next) return;
      if (blocks !== children) {
        reset();
        blocks = children;
        painter = createRenderer({ input, root: { type: "root", children }, headings: [], partial: true }, { signal });
      }
      const until = performance.now() + 5;
      for (let i = next; i < children.length && i < 16384; i++) {
        if ((i - next) % 16 === 0 && performance.now() >= until) break;
        const block = children[i], position = block.position;
        if (!position || position.end.offset! - position.start.offset! > 4096 ||
            !independent(block, { left: 96 })) continue;
        detached.set(block, painter!.renderBlock(i));
      }
      next = children.length;
    },
    get count() { return detached.size; },
    take(doc: ScorroDocument) {
      if (doc.partial || doc.root.children !== blocks || !Object.isFrozen(blocks)) return;
      blocks = painter = undefined;
      signal.removeEventListener("abort", reset);
      return detached.size ? detached : undefined;
    },
  };
}
