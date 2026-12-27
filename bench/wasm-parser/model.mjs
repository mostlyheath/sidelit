// Benchmark adapter only. Never use approximate positions for a real selection.
const names = ["", "paragraph", "heading", "text", "inlineCode", "code", "link",
  "strong", "emphasis", "list", "listItem", "table", "tableRow", "tableCell",
  "blockquote", "thematicBreak", "softBreak", "delete", "image", "display", "html", "tableCode", "raggedRow",
  "escaped", "entity", "checkedItem", "uncheckedItem", "autolink", "email",
  "definition", "reference", "collapsed", "shortcut", "fenced", "indented", "break"];
const entities = { "&amp;": "&", "&gt;": ">", "&lt;": "<", "&quot;": '"', "&apos;": "'" };
const unsupported = Symbol("unsupported");

// Pulldown has validated the syntax. Only reconstruct values that can
// be sliced verbatim, without decoding escapes, entities or continuations.
function destination(node, source) {
  const value = source.replace(/^ +| +$/g, "");
  if (/[\\\n]|&(?:#\w+|[a-zA-Z]\w*);/.test(value)) throw unsupported;
  const match = /^(?:<([^<>]*)>|([^\s<>]*))(?: +(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?$/.exec(value);
  if (!match) throw unsupported;
  node.url = match[1] ?? match[2];
  node.title = (match[3] ?? match[4] ?? match[5]) || null;
}

function label(node, value) {
  if (!/^[a-zA-Z0-9*._ -]+$/.test(value) || !value.trim()) throw unsupported;
  node.label = value;
  node.identifier = value.trim().replace(/ +/g, " ").toLowerCase();
}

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
      } else if (type === "definition") {
        const split = raw.indexOf("]:");
        if (split < 2 || raw[0] !== "[") throw unsupported;
        label(node, raw.slice(1, split));
        destination(node, raw.slice(split + 2));
      } else if (type === "html") {
        node.value = raw;
      } else if (type === "tableCode") {
        node.type = "inlineCode";
        node.value = raw.slice(1, -1).replaceAll("\\|", "|");
      } else if (type === "display") {
        if (node.position.start.column !== 1 || /[$\n]/.test(raw.slice(3, -3))) throw unsupported;
        node.value = raw.slice(3, -3);
      } else if (type === "inlineCode") {
        node.value = i === end ? raw.slice(1, -1) : children(end)[0].value;
      } else if (type === "code") {
        const opening = /^```([\w-]*)\n/.exec(raw);
        const last = raw.lastIndexOf("\n");
        if (!opening || !/^ {0,3}```$/.test(raw.slice(last + 1))) throw unsupported;
        const indent = node.position.start.column - 1;
        node.lang = opening[1] || null;
        node.meta = null;
        const body = raw.slice(opening[0].length, last);
        node.value = indent ? body.replace(new RegExp("^ {1," + indent + "}", "gm"), "") : body;
      } else if (type === "fenced" || type === "indented") {
        node.type = "code";
        node.lang = node.meta = null;
        if (type === "fenced") {
          const header = raw.slice(0, raw.indexOf("\n")).replace(/\r$/, "");
          const info = /^(?:~{3,}|`{3,})[ \t]*([^ \t]+)?(?:[ \t]+([^ \t].*))?$/.exec(header);
          if (!info || /[\\&]/.test(header)) throw unsupported;
          node.lang = info[1] ?? null;
          node.meta = info[2] ?? null;
        }
        const body = children(end);
        if (body.length > 1 || (body.length && body[0].type !== "text")) throw unsupported;
        node.value = body[0]?.value ?? "";
      } else if (type !== "thematicBreak" && type !== "break") {
        node.children = children(end);
        const items = node.children;
        // At a transition between containers, mdast may attach the
        // next line's quote prefix to the preceding container.
        for (let j = 1; j < items.length; j++) {
          const prev = items[j - 1];
          if ((prev.type === "list" || prev.type === "blockquote") &&
              text.slice(prev.position.end.offset, items[j].position.start.offset).includes(">")) throw unsupported;
        }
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
            const underline = /\n[ >\t]*(=+|-+)[ \t]*$/.exec(raw);
            const prefix = /^(#{1,6})(?:[ \t]|$)/.exec(raw);
            if (underline) node.depth = underline[1][0] === "=" ? 1 : 2;
            else if (prefix) node.depth = prefix[1].length;
            else throw unsupported;
            break;
          }
          case "email":
          case "autolink":
            if (items.length !== 1 || items[0].value !== raw.slice(1, -1)) throw unsupported;
            node.type = "link";
            node.url = (type === "email" ? "mailto:" : "") + items[0].value;
            node.title = null;
            break;
          case "reference":
          case "shortcut":
          case "collapsed":
            node.type = "linkReference";
            node.referenceType = type === "reference" ? "full" : type;
            label(node, type === "reference" ? raw.slice(raw.lastIndexOf("[") + 1, -1)
              : raw.slice(1, type === "collapsed" ? -3 : -1));
            break;
          case "image":
          case "link": {
            const split = items.at(-1)?.position.end.offset - from || (type === "image" ? 2 : 1);
            if (!raw.startsWith("](", split) || !raw.endsWith(")")) throw unsupported;
            destination(node, raw.slice(split + 2, -1));
            if (type === "image") {
              if (items.length > 1 || (items.length && items[0].type !== "text")) throw unsupported;
              node.alt = items[0]?.value ?? "";
              delete node.children;
            }
            break;
          }
          case "list": {
            if (!items.length) throw unsupported;
            const ordered = /^(\d{1,9})[.)](?:\s|$)/.exec(raw);
            node.position.end = { ...items.at(-1).position.end };
            node.start = ordered ? Number(ordered[1]) : null;
            node.ordered = !!ordered;
            node.spread = separated(items);
            break;
          }
          case "checkedItem":
          case "uncheckedItem":
          case "listItem": {
            if (!/^(?:[-+*]|\d{1,9}[.)])(?:[ \t\n]|$)/.test(raw)) throw unsupported;
            // Tight lists omit paragraph events. Restore the source range
            // from the first and last inline, leaving nested blocks intact.
            const inline = child => ["text","strong","emphasis","inlineCode","link","linkReference","delete","image","break"].includes(child.type);
            for (let j = 0; j < items.length; j++) {
              if (!inline(items[j])) continue;
              let n = j + 1;
              while (n < items.length && inline(items[n])) n++;
              const run = items.slice(j, n);
              let stop = run.at(-1).position.end.offset;
              while (stop < to && (text[stop] === " " || text[stop] === "\t")) stop++;
              items.splice(j, n - j, { type: "paragraph", children: run, position: {
                start: { ...run[0].position.start }, end: point(stop),
              } });
            }
            node.type = "listItem";
            node.checked = type === "listItem" ? null : type === "checkedItem";
            if (node.checked !== null) {
              const marker = /^(?:[-+*]|\d{1,9}[.)]) +\[[ xX]\] /.exec(raw);
              const first = items[0];
              if (!marker || first.type !== "paragraph" || !first.children.length ||
                  first.position.start.offset !== from + marker[0].length) throw unsupported;
              // mdast removes the marker from a leading text leaf. With
              // leading formatting the paragraph still starts at the '['.
              if (first.children[0].type !== "text") first.position.start = point(first.position.start.offset - 4);
            }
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
