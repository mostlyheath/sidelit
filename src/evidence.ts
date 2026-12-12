import { isClipboard } from "./clipboard-page";
import { frontmatter, parseMarkdown } from "./fidelity";
import type { SelectionContext } from "./inspection";

export interface Excerpt {
  path: string;
  line: number;
  text: string;
}

export type Match = { state: "Matches" | "Moved" | "Changed" | "Closed"; line: number };

// A selection takes whole lines, including indentation. The newline at the end belongs to the last selected line.
export function captureLines(path: string, source: string, first: number, last: number): Excerpt | undefined {
  if (isClipboard(path)) return;
  const lines = source.split(/\r?\n/);
  if (first < 1 || last < first || last > lines.length) return;
  const text = lines.slice(first - 1, last).join("\n");
  if (!text.trim() || text.length > 64 * 1024 || new TextEncoder().encode(text).length > 64 * 1024) return;
  return { path, line: first, text };
}

// Compare against the original place on every read. A second occurrence, even overlapping the first,
// invalidates a match at that place too. The sentinels keep a substring of a longer line from counting.
export function matchEvidence(excerpt: Excerpt, source: string | null | undefined): Match {
  if (source === undefined) return { state: "Closed", line: excerpt.line };
  const changed = { state: "Changed", line: excerpt.line } as const;
  if (source === null) return changed;
  const file = "\n" + source.replaceAll("\r\n", "\n") + "\n", quote = "\n" + excerpt.text + "\n";
  const at = file.indexOf(quote);
  if (at < 0 || file.indexOf(quote, at + 1) >= 0) return changed;
  let line = 1;
  for (let i = 0; i < at; i++) if (file[i] === "\n") line++;
  return { state: line === excerpt.line ? "Matches" : "Moved", line };
}

// Read omits Markdown marks. Match the DOM quote once among the parser's visible words, taking the
// source lines of the first and last characters. Anything we cannot map can still be selected in Source.
export function markdownLines(source: string, selection: SelectionContext): [number, number] | undefined {
  const quote = selection.anchorText;
  if (!quote?.trim() || selection.truncated) return;
  const { prefix, body } = frontmatter(source);
  const skip = prefix.split("\n").length - 1;
  const spans: { start: number; line: number; value: string }[] = [];
  let words = "";
  type Part = { type: string; children?: Part[]; value?: string; position?: { start: { line: number }; end: { line: number } } };
  function visit(node: Part) {
    if (node.children) node.children.forEach(visit);
    else if (node.value && node.position && ["text", "inlineCode", "code"].includes(node.type)) {
      const value = node.value.replaceAll("\r\n", "\n");
      const { start, end } = node.position;
      const extra = end.line - start.line - (value.split("\n").length - 1);
      const line = extra === 0 ? start.line : node.type === "code" && extra === 2 ? start.line + 1 : 0;
      spans.push({ start: words.length, line, value });
      words += value;
    }
  }
  visit(parseMarkdown(body));
  const before = selection.prefix ?? "", needle = before + quote + (selection.suffix ?? "");
  const match = words.indexOf(needle);
  if (match < 0 || words.indexOf(needle, match + 1) >= 0) return;
  const at = match + before.length;
  const lineAt = (offset: number) => {
    const span = spans.find(s => offset < s.start + s.value.length);
    return span?.line && skip + span.line + span.value.slice(0, offset - span.start).split("\n").length - 1;
  };
  const first = lineAt(at), last = lineAt(at + quote.length - 1);
  if (first && last) return [first, last];
}
