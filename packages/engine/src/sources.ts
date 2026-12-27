import type { Nodes, Paragraph, Root } from "mdast";

interface Entry {
  start: number;
  next: number;
  url: string;
  end: number;
}

function paragraph(body: string, { start, next, url, end }: Entry, line: number): Paragraph {
  // CommonMark strips continuation indentation from the text. Keep the
  // original line ending and three spaces in source coordinates. normalize
  // rebases points in place, so each position needs independent objects.
  const from = () => ({ line, column: 1, offset: start });
  const point = (offset: number) => ({ line: line + 1, column: offset - next + 1, offset });
  const link = end - url.length;
  const position = () => ({ start: point(link), end: point(end) });
  return { type: "paragraph", position: { start: from(), end: point(end) }, children: [
    { type: "text", value: body.slice(start, next) + "URL: ", position: { start: from(), end: point(link) } },
    { type: "link", title: null, url, position: position(), children: [
      { type: "text", value: url, position: position() },
    ] },
  ] };
}

// Replace consecutive simple bibliography entries by one ordinary paragraph.
// Both surrounding blank lines stay in the input. Accept only markers that
// Markdown verified as standalone top-level paragraphs (never code, lists,
// HTML, tables, etc.). Any uncertain context retries the original input.
export function parseSources(body: string, parse: (masked: string) => Root): Root | undefined {
  const pattern = /^\[\d+(?:, ?\d+)*\] ([^\r\n]+)\r?\n   URL: (https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}\/[-A-Za-z0-9._%+?=/:#]*[A-Za-z0-9/])(?=\r?\n\r?\n)/gm;
  const runs: Entry[][] = [];
  let count = 0, adjacent = -1;
  for (const match of body.matchAll(pattern)) {
    const start = match.index!;
    if (start && !body.startsWith("\n\n", start - 2) && !body.startsWith("\n\r\n", start - 3)) continue;
    if (match[2].includes("..")) continue;
    if (/[\x00-\x1f\\`*~_$!@<&>\[\]]|www\.|https?:\/\/|\s$/i.test(match[1])) continue;
    const end = start + match[0].length, url = match[2];
    if (start !== adjacent) runs.push([]);
    runs[runs.length - 1].push({ start, next: end - url.length - 8, end, url });
    count++;
    adjacent = body.indexOf("\n", body.indexOf("\n", end) + 1) + 1;
  }
  if (count < 16) return;
  let cursor = 0;
  const pieces: string[] = [];
  for (const run of runs) {
    pieces.push(body.slice(cursor, run[0].start), "x");
    cursor = run[run.length - 1].end;
  }
  pieces.push(body.slice(cursor));
  const root = parse(pieces.join(""));
  const children: Root["children"] = [];
  let index = 0, lines = 0, units = 0;
  function restore(node: Nodes) {
    if (node.position) {
      for (const p of [node.position.start, node.position.end]) {
        p.line += lines;
        if (p.offset !== undefined) p.offset += units;
      }
    }
    if ("children" in node) node.children.forEach(restore);
  }
  for (const block of root.children) {
    const run = runs[index];
    const marker = block.position?.start.offset;
    if (!run || marker === undefined || marker + units !== run[0].start) {
      if (units) restore(block);
      children.push(block);
      continue;
    }
    if (block.type !== "paragraph" || block.position!.end.offset !== marker + 1) return;
    let line = block.position!.start.line + lines;
    for (const row of run) {
      children.push(paragraph(body, row, line));
      line += 3;
    }
    // Each pair spans two lines. There is one empty line between pairs.
    lines += 3 * run.length - 2;
    units += run[run.length - 1].end - run[0].start - 1;
    index++;
  }
  if (index !== runs.length) return;
  if (root.position) {
    root.position.end.line += lines;
    if (root.position.end.offset !== undefined) root.position.end.offset += units;
  }
  root.children = children;
  return root;
}
