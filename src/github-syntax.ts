// GitHub alerts and footnote references, as Markdown text. Crepe reads an alert as a plain quote whose first line is
// the text `[!NOTE]`, and a reference with no note as the text `[^x]`. Its writer escapes every `[` in text, so the
// first edit anywhere wrote `\[!NOTE]`, which GitHub no longer draws as an alert, and `\[^x]`, which a note added
// later cannot reach. `keepSyntax` writes both as they were; `escapedSyntax` holds back the documents where that would
// change what the source says. tests/crepe-roundtrip.test.ts holds both to the real editor.

export const ALERT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_WORDS: Record<AlertKind, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
// GitHub takes the kind in any case.
const MARKER = /^\[!(note|tip|important|warning|caution)\]/i;

/** The kind of alert `text` names when it is the whole first line of a quote, as `[!NOTE]`. */
export function alertKind(text: string): AlertKind | undefined {
  const match = MARKER.exec(text);
  return match && match[0].length === text.length ? (match[1].toLowerCase() as AlertKind) : undefined;
}

// Bracketed text written bare: a footnote label, `[^x]`, or a word after `!`, `[!NOTE]`, wherever it stands, so a quote
// that only looks like an alert keeps its bytes too. Crepe writes no link definitions (it inlines reference links), so
// such text cannot become a link; it is kept escaped where remark could read it with what is beside it, or where its
// label holds an emphasis character or a `!`, `\`, or `]` stands next to it.
const BRACKETED = /\[(\^[^\s[\]\\*_`<>&|!^]+|![A-Za-z]+)\]/g;
const AFTER_BRACKETS = new Set([undefined, "text", "break", "emphasis", "strong", "delete", "inlineCode"]);
export interface Bracketed { from: number; to: number; label: string; note: boolean }
/** Each `[^label]` or `[!word]` in a text node's value that can be written without an escape, given the node after it. */
export function bareBrackets(value: string, next?: { type: string; value?: string }): Bracketed[] {
  if (!value.includes("[^") && !value.includes("[!")) return [];
  const found: Bracketed[] = [];
  for (const match of value.matchAll(BRACKETED)) {
    const from = match.index, to = from + match[0].length;
    if (from && (value[from - 1] === "!" || value[from - 1] === "\\")) continue;
    const after = to < value.length ? value[to] : next?.type === "text" ? next.value?.[0] : undefined;
    if (after ? "([:".includes(after) : !AFTER_BRACKETS.has(next?.type)) continue;
    found.push({ from, to, label: match[1].slice(1), note: match[1][0] === "^" });
  }
  return found;
}

interface Syntax {
  type: string;
  value?: string;
  identifier?: string;
  children?: Syntax[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}
const RAW = "sidelitRaw";
const raw = (value: string): Syntax => ({ type: RAW, value });

/** The marker at the start of a quote's first paragraph, and whether the line ends after it. */
function markerOf(paragraph: Syntax | undefined) {
  if (paragraph?.type !== "paragraph") return undefined;
  const [first, second] = paragraph.children ?? [];
  if (first?.type !== "text") return undefined;
  const match = MARKER.exec(first.value ?? "");
  if (!match) return undefined;
  const rest = first.value!.slice(match[0].length);
  const alone = rest ? rest.startsWith("\n") : !second || second.type === "break" || (second.type === "text" && !!second.value?.startsWith("\n"));
  return alone ? { marker: match[0], rest, first, second } : undefined;
}

function keep(node: Syntax, inLink: boolean) {
  const children = node.children;
  if (!children) return;
  if (node.type === "blockquote") {
    const found = markerOf(children[0]);
    if (found) {
      const paragraph = children[0].children!;
      paragraph.splice(0, 1, raw(found.marker), ...(found.rest ? [{ type: "text", value: found.rest }] : []));
      // remark writes a hard break as `\`; GitHub reads the marker's line only when nothing else is on it.
      if (!found.rest && found.second?.type === "break") paragraph.splice(1, 1, raw("  \n"));
    }
  }
  const link = inLink || node.type === "link" || node.type === "linkReference";
  // Built anew rather than spliced, so a paragraph of many references costs one pass.
  const next: Syntax[] = [];
  children.forEach((child, at) => {
    if (child.type !== "text") { keep(child, link); next.push(child); return; }
    const notes = link ? [] : bareBrackets(child.value ?? "", children[at + 1]);
    if (!notes.length) { next.push(child); return; }
    let from = 0;
    for (const note of notes) {
      if (note.from > from) next.push({ type: "text", value: child.value!.slice(from, note.from) });
      next.push(raw(child.value!.slice(note.from, note.to)));
      from = note.to;
    }
    if (from < child.value!.length) next.push({ type: "text", value: child.value!.slice(from) });
  });
  node.children = next;
}

type Processor = { compiler?: (tree: unknown, file: unknown) => unknown; data(): Record<string, unknown> };
/** A remark plugin for Crepe's writer: alert markers and references with no note are written without escapes. */
export function keepSyntax(this: Processor) {
  const data = this.data();
  const extensions = (data.toMarkdownExtensions ??= []) as unknown[];
  extensions.push({ handlers: { [RAW]: (node: Syntax) => node.value } });
  const compile = this.compiler!;
  // The tree is built afresh for each write, so it is changed in place.
  this.compiler = (tree, file) => { keep(tree as Syntax, false); return compile(tree, file); };
}

/** A footnote label as GFM matches it: case folded, runs of whitespace as one space (micromark's normalizeIdentifier). */
export function noteKey(label: string) {
  return label.replace(/[\t\n\r ]+/g, " ").replace(/^ | $/g, "").toLowerCase().toUpperCase();
}

const UNESCAPED_NOTE = /(?<!\\)\[\^([^\s[\]\\*_`<>&|!^]+)\]/g;
/** Why a parsed document cannot enter the rich editor, if writing these bare would change what its source says. */
export function escapedSyntax(tree: Syntax, body: string): string | undefined {
  const source = (node: Syntax) => body.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
  const defined = new Set<string>();
  const definitions = (node: Syntax) => {
    if (node.type === "footnoteDefinition" && node.identifier) defined.add(noteKey(node.identifier));
    node.children?.forEach(definitions);
  };
  definitions(tree);
  let reason: string | undefined;
  const visit = (node: Syntax, inLink: boolean) => {
    if (reason || !node.children) return;
    if (node.type === "blockquote") {
      const found = markerOf(node.children[0]);
      if (found && !source(found.first).startsWith(found.marker)) { reason = "An escaped alert marker is preserved in Source mode."; return; }
    }
    const link = inLink || node.type === "link" || node.type === "linkReference";
    node.children.forEach((child, at) => {
      if (reason) return;
      if (child.type !== "text" || link) { visit(child, link); return; }
      // References to a note that would be written bare, against those already bare in the source.
      const written = new Map<string, number>();
      for (const note of bareBrackets(child.value ?? "", node.children![at + 1])) {
        const key = noteKey(note.label);
        if (note.note && defined.has(key)) written.set(key, (written.get(key) ?? 0) + 1);
      }
      if (!written.size) return;
      for (const match of source(child).matchAll(UNESCAPED_NOTE)) {
        const key = noteKey(match[1]);
        if (written.has(key)) written.set(key, written.get(key)! - 1);
      }
      if ([...written.values()].some((count) => count > 0)) reason = "An escaped footnote reference is preserved in Source mode.";
    });
  };
  visit(tree, false);
  return reason;
}
