import { bodyOffset } from "../../packages/engine/src/frontmatter";
import { expandBlock, leadingProse, type prosePreview } from "../../packages/engine/src/prose";

type Root = NonNullable<ReturnType<typeof prosePreview>>;

// When technical syntax interrupts a short prose preview, the section
// parser may already know a complete, reference-free opening. Never scan
// beyond the normal preview or use these provisional nodes for navigation.
export function opening(text: string): Root | undefined {
  const prefix = text.slice(0, 1024);
  let offset: number;
  try { offset = bodyOffset(prefix); } catch { return; }
  const line = prefix.slice(0, offset).split("\n").length;
  const children: Root["children"] = [];
  for (const batch of leadingProse(prefix, offset, line - 1)) {
    for (const node of batch) {
      if (children.length === 24) return;
      children.push(expandBlock(prefix, node));
    }
  }
  if (children.length < 2 || !children.some(node => node.type === "paragraph")) return;
  const end = children.at(-1)!.position!.end;
  return { type: "root", children, position: { start: { offset, line, column: 1 }, end } };
}
