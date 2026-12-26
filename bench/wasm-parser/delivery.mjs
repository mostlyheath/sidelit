// Benchmark protocol for resolved mdast batches. Keep the worker's exact
// decoded strings (including escapes) and all six source coordinates.
const types = [
  "text", "paragraph", "inlineCode", "strong", "emphasis", "heading", "link",
  "table", "tableRow", "tableCell", "list", "listItem", "code", "blockquote",
  "delete", "thematicBreak", "html", "image", "math", "inlineMath", "break",
];
const kinds = new Map(types.map((type, i) => [type, i]));
const fields = ["value", "depth", "url", "title", "align", "ordered", "start", "spread", "checked", "lang", "meta", "alt"];
const flags = new Map(fields.map((field, i) => [field, 1 << i]));
const width = 9;
const limit = 16384;

function point(p) {
  if (!p || p.offset !== (p.offset >>> 0) || p.line !== (p.line >>> 0) || !p.line ||
      p.column !== (p.column >>> 0) || !p.column) return false;
  for (const key in p) if (key !== "offset" && key !== "line" && key !== "column") return false;
  return true;
}

export function packRich(children) {
  // A small batch costs less to clone. Leave compact prose to the engine.
  if (!children.length) return;
  const words = [], values = [];
  function visit(node, depth) {
    const kind = kinds.get(node.type);
    if (kind === undefined || !node.position || depth >= 64 || words.length >= limit * width) return false;
    const { start, end } = node.position;
    if (!point(start) || !point(end) || end.offset < start.offset) return false;
    for (const key in node.position) if (key !== "start" && key !== "end") return false;
    if ("children" in node && !Array.isArray(node.children)) return false;
    let mask = 0;
    for (const key in node) {
      if (key === "type" || key === "position" || key === "children") continue;
      const flag = flags.get(key);
      if (!flag) return false;
      mask |= flag;
    }
    // Zero means no children field. A present empty array is distinct.
    words.push(kind, node.children ? node.children.length + 1 : 0, mask,
      start.offset, start.line, start.column, end.offset, end.line, end.column);
    for (let bits = mask; bits; bits &= bits - 1) values.push(node[fields[31 - Math.clz32(bits & -bits)]]);
    if (node.children) for (const child of node.children) if (!visit(child, depth + 1)) return false;
    return true;
  }
  for (const child of children) if (!visit(child, 0)) return;
  if (words.length < 64 * width) return;
  return { version: 1, count: words.length / width, words: Uint32Array.from(words), values };
}

export function unpackRich({ version, count, words, values }) {
  const invalid = () => { throw Error("Invalid rich batch"); };
  if (version !== 1 || !(words instanceof Uint32Array) || !words.length || words.length % width || count !== words.length / width ||
      words.length > limit * width || !Array.isArray(values)) invalid();
  let i = 0, v = 0;
  function read(depth) {
    if (depth >= 64 || i === words.length) invalid();
    const type = types[words[i++]], count = words[i++], mask = words[i++];
    if (!type || mask >= 1 << fields.length) invalid();
    const start = { offset: words[i++], line: words[i++], column: words[i++] };
    const end = { offset: words[i++], line: words[i++], column: words[i++] };
    const node = { type, position: { start, end } };
    for (let bits = mask; bits; bits &= bits - 1) node[fields[31 - Math.clz32(bits & -bits)]] = values[v++];
    if (count) {
      const children = [];
      for (let n = 1; n < count; n++) children.push(read(depth + 1));
      node.children = children;
    }
    return node;
  }
  const children = [];
  while (i < words.length) children.push(read(0));
  if (v !== values.length) invalid();
  return children;
}
