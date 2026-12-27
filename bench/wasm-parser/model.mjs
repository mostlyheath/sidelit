// Benchmark adapter only. Never use approximate positions for a real selection.
const names = ["", "paragraph", "heading", "text", "inlineCode", "code", "link",
  "strong", "emphasis", "list", "listItem", "table", "tableRow", "tableCell",
  "blockquote", "thematicBreak", "softBreak", "delete", "image", "display", "html", "tableCode", "raggedRow",
  "escaped", "entity"];
const entities = { "&amp;": "&", "&gt;": ">", "&lt;": "<", "&quot;": '"', "&apos;": "'" };
const unsupported = Symbol("unsupported");

export function decode(text, words, parseRow) {
  const repaired = new Set();
  const lines = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines.push(i + 1);
  function point(offset) {
    let lo = 0, hi = lines.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (lines[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return { offset, line: lo + 1, column: offset - lines[lo] + 1 };
  }
  const position = (start, end) => ({ start: point(start), end: point(end) });
  let i = 0;
  function children(limit) {
    const result = [];
    while (i < limit) {
      const type = names[words[i++]], from = words[i++], to = words[i++], end = words[i++];
      if (!type || from >= to || to > text.length || end < i || end > limit || end % 4) throw Error("Invalid Wasm node");
      const node = { type, position: position(from, to) };
      const raw = text.slice(from, to);
      if (type === "text" || type === "softBreak" || type === "escaped" || type === "entity") {
        const value = type === "escaped" ? raw.slice(1) : type === "entity" ? entities[raw] : raw;
        if (typeof value !== "string") throw unsupported;
        // remark combines adjacent text across soft wraps, omitting the
        // continuation indent and quote markers from the decoded value.
        const last = result.at(-1);
        if (last?.type === "text") {
          if (i !== end) throw Error("Invalid Wasm text");
          last.value += value;
          last.position.end = node.position.end;
          continue;
        }
        node.type = "text";
        node.value = value;
      } else if (type === "raggedRow") {
        // Only an explicit, complete top-level row can be read independently.
        // Limit parser startups if the whole table is irregular.
        if (!parseRow || repaired.size >= 4 || node.position.start.column !== 1 ||
            raw.includes("\n") || i !== end) throw unsupported;
        const row = parseRow(raw, node.position);
        if (!row) throw unsupported;
        repaired.add(row);
        result.push(row);
        continue;
      } else if (type === "html") {
        node.value = raw;
      } else if (type === "tableCode") {
        node.type = "inlineCode";
        node.value = raw.slice(1, -1).replaceAll("\\|", "|");
      } else if (type === "display") {
        if (node.position.start.column !== 1 || /[$\n]/.test(raw.slice(3, -3))) throw unsupported;
        node.value = raw.slice(3, -3);
      } else if (type === "inlineCode") node.value = raw.slice(1, -1);
      else if (type === "code") {
        const opening = /^```([\w-]*)\n/.exec(raw);
        const last = raw.lastIndexOf("\n");
        if (!opening || !/^ {0,3}```$/.test(raw.slice(last + 1))) throw unsupported;
        const indent = node.position.start.column - 1;
        node.lang = opening[1] || null;
        node.meta = null;
        const body = raw.slice(opening[0].length, last);
        node.value = indent ? body.replace(new RegExp("^ {1," + indent + "}", "gm"), "") : body;
      } else if (type !== "thematicBreak") {
        node.children = children(end);
        const items = node.children;
        switch (type) {
          case "paragraph":
            if (items.some(item => item.type === "display")) {
              if (items.length !== 1 || from !== items[0].position.start.offset ||
                  to !== items[0].position.end.offset) throw unsupported;
              node.type = "math";
              node.value = items[0].value;
              node.meta = null;
              delete node.children;
            }
            break;
          case "heading": {
            const prefix = /^#{1,6} /.exec(raw);
            if (!prefix || !items.length) throw unsupported;
            node.depth = prefix[0].length - 1;
            break;
          }
          case "image":
          case "link": {
            const dest = /\]\(([^\s()<>\\&]+)\)$/.exec(raw);
            if (!dest) throw unsupported;
            node.url = dest[1];
            node.title = null;
            if (type === "image") {
              if (items.length > 1 || (items.length && items[0].type !== "text")) throw unsupported;
              node.alt = items[0]?.value ?? "";
              delete node.children;
            }
            break;
          }
          case "list": {
            if (!items.length) throw unsupported;
            const ordered = /^(\d{1,9})[.)] /.exec(raw);
            node.position.end = { ...items.at(-1).position.end };
            node.start = ordered ? Number(ordered[1]) : null;
            node.ordered = !!ordered;
            node.spread = separated(items);
            break;
          }
          case "listItem": {
            if (!/^(?:[-+*]|\d{1,9}[.)]) /.test(raw) || !items.length) throw unsupported;
            // Tight lists omit paragraph events. Restore the source range
            // from the first and last inline, leaving nested blocks intact.
            let n = 0;
            while (n < items.length && ["text","strong","emphasis","inlineCode","link","delete","image"].includes(items[n].type)) n++;
            if (n) {
              const inline = items.splice(0, n);
              items.unshift({ type: "paragraph", children: inline, position: {
                start: { ...inline[0].position.start }, end: { ...inline.at(-1).position.end },
              } });
            }
            node.checked = null;
            node.spread = separated(items);
            break;
          }
          case "table": {
            const marker = /^ *\|([^\n]+)\|$/.exec(raw.split("\n", 2)[1]);
            if (!marker) throw unsupported;
            node.align = marker[1].split("|").map(cell => {
              const value = cell.trim();
              if (!/^:?-+:?$/.test(value)) throw unsupported;
              if (value.startsWith(":")) return value.endsWith(":") ? "center" : "left";
              return value.endsWith(":") ? "right" : null;
            });
            // pulldown can truncate a ragged row to the header width.
            if (items[0].children.length !== node.align.length ||
                !items.every(row => (repaired.has(row) || row.children.length === node.align.length) &&
                  row.children.at(-1)?.position.end.offset === row.position.end.offset)) throw unsupported;
            break;
          }
        }
      }
      if (i !== end) throw Error("Invalid Wasm subtree");
      result.push(node);
    }
    return result;
  }
  return { type: "root", children: children(words.length), position: position(0, text.length) };
}

function separated(items) {
  return items.some((item, i) => i && item.position.start.line > items[i-1].position.end.line + 1);
}

export function createParser(instance) {
  const wasm = instance.exports;
  const encoder = new TextEncoder();
  return (text, parseRow) => {
    if (!text.length || text.length > 4194304 || /[\ud800-\udfff]/u.test(text) ||
        /^(?:---|\+\+\+)[ \t]*\n/.test(text)) return;
    // A UTF-16 code unit needs at most three UTF-8 bytes. Encode straight
    // into the worker's reusable input buffer, then parse only its live prefix.
    const capacity = 3 * text.length;
    const ptr = wasm.reserve(capacity);
    if (!ptr) return;
    const { read, written } = encoder.encodeInto(text, new Uint8Array(wasm.memory.buffer, ptr, capacity));
    if (read !== text.length) return;
    const size = wasm.parse(written);
    if (!size) return;
    try { return decode(text, new Uint32Array(wasm.memory.buffer, wasm.nodes(), size), parseRow); }
    catch (error) {
      if (error !== unsupported) throw error;
    }
  };
}

// A synthetic one-column header activates remark's GFM row tokenizer. The
// original row starts at column one, so only offsets and lines need rebasing.
export function recoverRow(raw, position, parseMarkdown) {
  const prefix = "| X |\n| - |\n";
  const tree = parseMarkdown(prefix + raw);
  const table = tree.children[0];
  if (tree.children.length !== 1 || table?.type !== "table" || table.children.length !== 2) return;
  const row = table.children[1];
  if (row.position.start.offset !== prefix.length || row.position.end.offset !== prefix.length + raw.length) return;
  function rebase(node) {
    for (const point of [node.position.start, node.position.end]) {
      point.offset += position.start.offset - prefix.length;
      point.line += position.start.line - 3;
    }
    node.children?.forEach(rebase);
  }
  rebase(row);
  return row;
}
