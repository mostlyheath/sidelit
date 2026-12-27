import type { Root, TableRow, Text } from "mdast";

// Only rows constructed by dataRow can safely travel as source ranges.
// Read their positions after section offsets are rebased to the full input.
const simpleRows = new WeakSet<TableRow>();
export type ParsedRow = TableRow | { start: number; end: number; line: number };

export function compactRow(row: TableRow): ParsedRow {
  if (!simpleRows.has(row)) return row;
  const { start, end } = row.position!;
  return { start: start.offset!, end: end.offset!, line: start.line };
}

export function expandRow(input: string, row: ParsedRow): TableRow {
  if ("type" in row) return row;
  const result = dataRow(input.slice(row.start, row.end), row.start, row.line);
  if (!result) throw new Error("Invalid table row");
  return result;
}

// Restrict the shortcut to whole physical rows with explicit outer pipes,
// no escapes, references, entities, code, math, HTML or literal autolinks.
// Allow a single emphasis span around the entire cell.
export function dataRow(source: string, offset: number, line: number): TableRow | undefined {
  if (!source.endsWith("|") || /www\.|https?:\/\//i.test(source)) return;
  const point = (i: number) => ({ line, column: i + 1, offset: offset + i });
  const position = (a: number, b: number) => ({ start: point(a), end: point(b) });
  const children: TableRow["children"] = [];
  for (let i = 0; i < source.length - 1;) {
    const next = source.indexOf("|", i + 1);
    const raw = source.slice(i + 1, next);
    const value = raw.trim();
    if (!value || /[^\p{L}\p{N} °.,:+%/*-]/u.test(raw)) return;
    const n = value.startsWith("**") ? 2 : value.startsWith("*") ? 1 : 0;
    if (n ? !/^(\*{1,2})[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*\1$/u.test(value) : value.includes("*")) return;
    const from = i + 1 + raw.indexOf(value), to = from + value.length;
    const text: Text = { type: "text", value: source.slice(from + n, to - n), position: position(from + n, to - n) };
    const b = next === source.length - 1 ? next + 1 : next;
    children.push({ type: "tableCell", position: position(i, b), children: n ? [
      { type: n === 2 ? "strong" : "emphasis", children: [text], position: position(from, to) },
    ] : [text] });
    i = next;
  }
  if (children.length) return { type: "tableRow", children, position: position(0, source.length) };
}

// Keep the first row in the ordinary parser. Mask the rest with spaces so
// every subsequent position stays exact. Commit only if GFM verified the
// retained row as the final data row of a top-level table. A fence, list,
// HTML block or other ambiguous context falls back to the complete parse.
export function parseDataTable(body: string, parse: (source: string) => Root): Root | undefined {
  // Scan each run once, even if an unterminated table spans the file.
  const run = /(?:^\|[^\r\n]*\|\r?\n)+/gm;
  let candidate: RegExpExecArray | null;
  do {
    candidate = run.exec(body);
    if (!candidate) return;
  } while (candidate[0].length < 4096 || (run.lastIndex < body.length &&
    body[run.lastIndex] !== "\n" && !body.startsWith("\r\n", run.lastIndex)));
  const end = run.lastIndex;
  const lines = candidate[0].split(/\r?\n/);
  if (lines.length < 66) return;
  // Keep the header, delimiter and first data row. Whole-document masking
  // preserves line numbers for mixed CRLF/LF sources and trailing blocks.
  let start = candidate.index;
  for (let i = 0; i < 3; i++) start = body.indexOf("\n", start) + 1;
  const masked = body.slice(0, start) + body.slice(start, end).replace(/[^\r\n]+/g, s => " ".repeat(s.length)) + body.slice(end);
  const root = parse(masked);
  const last = start - (body[start - 2] === "\r" ? 2 : 1);
  const table = root.children.find(n => n.type === "table" && n.position?.end.offset === last);
  if (table?.type !== "table" || table.children.length < 2 || !table.position) return;
  let line = table.position.end.line;
  for (let i = 3; i < lines.length - 1; i++) {
    const row = dataRow(lines[i], start, ++line);
    if (!row || row.children.length !== table.children[0].children.length) return;
    simpleRows.add(row);
    table.children.push(row);
    start += lines[i].length;
    start += body[start] === "\r" ? 2 : 1;
  }
  table.position.end = { ...table.children.at(-1)!.position!.end };
  return root;
}
