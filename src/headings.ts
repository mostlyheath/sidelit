import { frontmatter, parseMarkdown } from "./fidelity";
import type { DocumentFormat } from "./formats";

export interface Heading {
  level: number;
  text: string;
  line: number;
  index: number;
  slug: string;
}
interface Node {
  type: string;
  depth?: number;
  value?: string;
  alt?: string;
  children?: Node[];
  position?: { start: { line: number } };
}
const MAX_HEADINGS = 500;
const plain = (node: Node): string =>
  node.value ?? node.alt ?? (node.children ?? []).map(plain).join("");
// GitHub's rule, which is what links written for a repository's docs expect.
const slugify = (text: string) =>
  text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");

// Markdown read line by line, without a parse: `#` headings outside code fences and frontmatter. Setext
// headings and headings inside quotes or lists are left out, and their text keeps its inline marks.
function lineHeadings(text: string, found: Omit<Heading, "index" | "slug">[]) {
  const { prefix } = frontmatter(text);
  let line = prefix ? prefix.split("\n").length - 1 : 0, fence = "";
  for (const row of text.slice(prefix.length).split("\n")) {
    line++;
    if (found.length === MAX_HEADINGS) return;
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(row);
    if (fence) { if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !row.slice(open[0].length).trim()) fence = ""; continue; }
    // A backtick fence's info string has no backtick; such a line is not a fence.
    if (open && !(open[1][0] === "`" && row.slice(open[0].length).includes("`"))) { fence = open[1]; continue; }
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*\r?$/.exec(row);
    if (heading) found.push({ level: heading[1].length, text: (heading[2] ?? "").trim(), line });
  }
}

/** The outline. `lines` reads Markdown without parsing it, for a document too large to parse while typing. */
export function headings(text: string, format: DocumentFormat | "lines"): Heading[] {
  const found: Omit<Heading, "index" | "slug">[] = [];
  // A code or other text file has no outline: a `#` line there is a comment, not a heading.
  if (format === "text") return [];
  if (format === "lines") lineHeadings(text, found);
  else if (format === "html") {
    const page = new DOMParser().parseFromString(text, "text/html");
    // Each heading is found after the last, so lines are counted once, from one heading to the next.
    let from = 0, counted = 0, line = 1;
    for (const el of page.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
      if (found.length === MAX_HEADINGS) break;
      const content = (el.textContent ?? "").trim();
      const at = content ? text.indexOf(content, from) : -1;
      if (at >= 0) {
        for (let next = text.indexOf("\n", counted); next >= 0 && next < at; next = text.indexOf("\n", next + 1)) line++;
        counted = at;
        from = at + content.length;
      }
      found.push({ level: Number(el.tagName[1]), text: content, line: at < 0 ? 1 : line });
    }
  } else {
    const { prefix, body } = frontmatter(text);
    const offset = prefix ? prefix.split("\n").length - 1 : 0;
    const visit = (node: Node) => {
      if (found.length === MAX_HEADINGS) return;
      if (node.type === "heading") found.push({ level: node.depth ?? 1, text: plain(node).trim(), line: (node.position?.start.line ?? 1) + offset });
      else node.children?.forEach(visit);
    };
    visit(parseMarkdown(body) as Node);
  }
  const seen = new Map<string, number>();
  return found.map((heading, index) => {
    const base = slugify(heading.text), count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { ...heading, index, slug: count ? `${base}-${count}` : base };
  });
}

export function headingForAnchor(list: Heading[], anchor: string) {
  let wanted = anchor;
  try { wanted = decodeURIComponent(anchor); } catch { /* Keep a fragment that is not valid encoding. */ }
  wanted = wanted.toLowerCase();
  return list.find((heading) => heading.slug === wanted);
}

/** Where a link's anchor points: a heading, or in a code or other text file a line, as GitHub writes `#L42` or `#L42-L50`. */
export function placeForAnchor(text: string, format: DocumentFormat, anchor: string): { index: number; line: number } | undefined {
  if (format === "text") {
    const line = Number(/^L(\d{1,9})(?:-L?\d{1,9})?$/.exec(anchor)?.[1]);
    return line > 0 && line <= text.split("\n").length ? { index: 0, line } : undefined;
  }
  const heading = headingForAnchor(headings(text, format), anchor);
  return heading && { index: heading.index, line: heading.line };
}
