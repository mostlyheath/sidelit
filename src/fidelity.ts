import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { escapedSyntax } from "./github-syntax";

export const parser = unified().use(remarkParse).use(remarkGfm);
type Tree = ReturnType<typeof parser.parse>;
// Parsing is the slow part of the outline, change marks, the unsaved-changes text, Check Links, and this gate, and
// they often read the same text one after another. The last few trees are kept for them. Read them; never change one.
const trees: { text: string; tree: Tree }[] = [];
export function parseMarkdown(text: string): Tree {
  const at = trees.findIndex((kept) => kept.text === text);
  const tree = at >= 0 ? trees.splice(at, 1)[0].tree : parser.parse(text);
  trees.unshift({ text, tree });
  trees.length = Math.min(trees.length, 2);
  return tree;
}
/** Drop a closed clipboard page from the parser cache shared by the gate and the outline. */
export function forgetMarkdown(text: string) {
  const { body } = frontmatter(text);
  const at = trees.findIndex(kept => kept.text === body);
  if (at >= 0) trees.splice(at, 1);
}
const supported = new Set([
  "root",
  "paragraph",
  "text",
  "heading",
  "strong",
  "emphasis",
  "delete",
  "list",
  "listItem",
  "blockquote",
  "link",
  "image",
  "inlineCode",
  "code",
  "table",
  "tableRow",
  "tableCell",
  "thematicBreak",
  "break",
  // Crepe keeps these unchanged; tests/crepe-roundtrip.test.ts holds it to that.
  "html",
  "footnoteReference",
  "footnoteDefinition",
  // Rewritten as inline links and images on the first edit, with the same targets.
  "linkReference",
  "imageReference",
  "definition",
]);
export function frontmatter(text: string) {
  const opening = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  if (!opening) return { prefix: "", body: text, unclosed: false };
  const closing = opening[1] === "---"
    ? /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm
    : /^\+\+\+[ \t]*(?:\r?\n|$)/gm;
  closing.lastIndex = opening[0].length;
  const end = closing.exec(text);
  if (!end) return { prefix: "", body: text, unclosed: true };
  let at = end.index + end[0].length;
  at += /^(?:[ \t]*\r?\n)*/.exec(text.slice(at))![0].length;
  return { prefix: text.slice(0, at), body: text.slice(at), unclosed: false };
}

export function replaceBody(original: string, body: string) {
  const { prefix } = frontmatter(original);
  const separator = prefix && !prefix.endsWith("\n") && body
    ? original.includes("\r\n") ? "\r\n" : "\n"
    : "";
  return prefix + separator + lineEndings(body, original);
}

// Past EDIT_LIMIT a document opens in Source, Edit is off, and Read draws it on request. Past READ_LIMIT Read is
// off too: drawing it takes too long (docs/performance.md). Both count characters, read before any parse.
export const EDIT_LIMIT = 256 * 1024;
export const READ_LIMIT = 512 * 1024;
export const TOO_LARGE_TO_EDIT = "Edit works up to 256 KiB, so edit this document in Source.";
export const TOO_LARGE_TO_READ = "Read and Edit work up to 512 KiB, so this document stays in Source.";
/** Why a Markdown document of `length` characters is kept out of Read, or out of Edit. */
export function sizeReason(length: number, action: "read" | "edit"): string | undefined {
  if (length > READ_LIMIT) return TOO_LARGE_TO_READ;
  return action === "edit" && length > EDIT_LIMIT ? TOO_LARGE_TO_EDIT : undefined;
}

/** Whether a link or image target names a scheme other than the web's or mail's; such a target keeps a page in Source. */
export const unsupportedScheme = (url: string) => /^[a-z][a-z\d+.-]*:/i.test(url) && !/^(https?:|mailto:)/i.test(url);

/** Why the page cannot be drawn rendered at all. Over EDIT_LIMIT it may be read but not edited; see `sizeReason`. */
export function sourceReason(text: string): string | undefined {
  // Bound rendered work before parsing; Source can handle much larger files.
  if (text.length > READ_LIMIT) return TOO_LARGE_TO_READ;
  if (text.startsWith("\uFEFF"))
    return "A byte-order mark is preserved in Source mode.";
  const parts = frontmatter(text);
  if (parts.unclosed)
    return "Unclosed frontmatter is preserved in Source mode.";
  let reason: string | undefined;
  const visit = (node: {
    type: string;
    children?: unknown[];
    url?: string;
    meta?: string | null;
  }) => {
    if (!supported.has(node.type))
      reason = "This syntax is preserved in Source mode.";
    // Crepe drops fence metadata when it writes the document back.
    if (node.type === "code" && node.meta)
      reason = "Code metadata is preserved in Source mode.";
    if (node.url && unsupportedScheme(node.url))
      reason = "This URL scheme cannot be used in rendered mode.";
    node.children?.forEach((child) =>
      visit(child as Parameters<typeof visit>[0]),
    );
  };
  const tree = parseMarkdown(parts.body);
  visit(tree);
  // Crepe's writer is told to keep alert markers and unmatched references bare (github-syntax.ts); a source that escaped one says otherwise.
  if (!reason) reason = escapedSyntax(tree as Parameters<typeof escapedSyntax>[0], parts.body);
  return reason;
}
export function lineEndings(text: string, original: string) {
  return original.includes("\r\n") &&
    !original.replaceAll("\r\n", "").includes("\n")
    ? text.replace(/\r?\n/g, "\r\n")
    : text;
}
