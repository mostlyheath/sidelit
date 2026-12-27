import assert from "node:assert/strict";
import { inlineCases } from "./inline-cases.mjs";
import { linkCases } from "./link-cases.mjs";
import { tableCases } from "./table-cases.mjs";
import { fixtures, version } from "./fixtures.mjs";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { parseTree } from "../../packages/engine/dist/parse.js";
import { plainText } from "../../packages/engine/dist/document.js";
import { createParser, decode, recoverRow } from "../../packages/engine/wasm/model.mjs";

const session = process.argv[2] === "--session";
const path = process.argv.slice(2).find(arg => !arg.startsWith("--")) ?? (session
  ? "test-results/scorro-session/cargo/wasm32-unknown-unknown/release/scorro_parser.wasm"
  : new URL("../../packages/engine/wasm/target/wasm32-unknown-unknown/release/scorro_parser.wasm", import.meta.url));
const wasm = readFileSync(path);
const { instance } = await WebAssembly.instantiate(wasm);
const region = process.argv.includes("--region");
if (region) assert.equal(typeof instance.exports.parse_region, "function");
const parse = createParser(instance, region ? instance.exports.parse_region : instance.exports.parse);
const rowParser = (raw, position) => recoverRow(raw, position, parseTree);

// A reader patch ends at the final block, before the trailing newline.
function editedRegion(text, name) {
  const w = instance.exports;
  function send(value) {
    const bytes = new TextEncoder().encode(value);
    const ptr = w.reserve(bytes.length);
    new Uint8Array(w.memory.buffer, ptr, bytes.length).set(bytes);
    return bytes.length;
  }
  assert(w.index_open(1, send("a")));
  const n = w.index_edit(0, 0, 1, send(text));
  if (!n) return;
  let root;
  try {
    root = decode(text, new Uint32Array(w.memory.buffer, w.nodes(), n));
  } catch (error) {
    if (typeof error !== "symbol") throw error;
    return;
  }
  const hits = w.index_hits(1);
  const indexed = [...new Uint32Array(w.memory.buffer, w.nodes(), hits)];
  const expected = [];
  assert(w.session_open(send(text)));
  const size = w.session_inspect();
  const view = new Uint32Array(w.memory.buffer, w.nodes(), size);
  let pos = 0;
  for (const [i, block] of root.children.entries()) {
    assert.equal(view[pos + 1], block.position.start.offset, "Block start mismatch in " + name);
    assert.equal(view[pos + 2], block.position.end.offset, "Block end mismatch in " + name);
    const end = pos + 4 + view[pos + 3];
    const visible = String.fromCharCode(...view.subarray(pos + 4, end));
    assert.equal(visible, plainText(block), "Visible text mismatch in " + name);
    for (const { index } of visible.matchAll(/a/gi)) expected.push(i, index, index + 1);
    pos = end;
  }
  assert.equal(pos, size);
  assert.deepEqual(indexed, expected, "Indexed hits mismatch in " + name);
  return root;
}

// Deterministic stress cases. Keep synthetic totals separate from the
// pinned suites and the browser's edit/undo checks.
function* generated() {
  const tokens = ["*", "**", "***", "_", "__", "___", "~~", "a_", "*b", "東京", "😀", "€", ".", " "];
  for (const a of tokens) for (const b of tokens) for (const c of tokens)
    for (const middle of [" ", "a", "", "😀"]) yield a + "ab" + b + middle + c;
  for (const prefix of ["- ", "* ", "+ ", "1. ", "> - ", "- outer\n  - "])
    for (const marker of ["[x] ", "[ ] ", "[X] ", "[x]  ", "[x]\n  "])
      for (const body of ["ab", "**ab**", "*ab* ab", "&amp; ab", "\\*ab", "- ab", "# ab", "~~ab~~",
        "[ab](foo)", "ab\n  continued", "<a@b.org>", "ab\n  - [ ] ab", "ab\n\n- [x] ab", "ab\n  ==="])
        yield prefix + marker + body;
  for (const label of ["ab", "**ab**", "ab ab", "", "ab  ab", "AB", " ab ", "é", "ab\nb"])
    for (const url of ["<foo>", "<a b>", "< x >", "<>", "", "https://example.com/ab?a=ab&b=c",
      "a(b)c", "abc", "x&copy;", "x\\*", "/ab", "foo\u00a0"])
      for (const title of ["", ' "hi"', " 'hi'", " (hi)", ' ""', "  (a b)  "]) {
        yield "[" + label + "](" + url + title + ")";
        for (const ref of ["[ab][" + label + "]", "[" + label + "]", "[" + label + "][]"])
          yield ref + "\n\n[" + label + "]: " + url + title;
      }

  // Weight letters and single markers to exercise ambiguous runs inside words.
  const pieces = ["*", "**", "_", "__", "a", "b", " ", " . ", "_", "€", "**", "*", "*", "a", "b", "ab",
    "_", ".", "東", "!", "/", "!", "*", "a", "b", "a", "b", "a", "b", "a", "b", "**"];
  let seed = 30918;
  for (let i = 0; i < 40000; i++) {
    let text = "a";
    for (let j = 0; j < 10; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      text += pieces[seed >>> 27];
    }
    yield text + "a";
  }
}

for (const { suite, inputs } of fixtures()) {
  let accepted = 0;
  const mismatches = [];
  for (const { name, input } of inputs) {
    const text = session ? input.replace(/\n$/, "") : input;
    try {
      const root = session ? editedRegion(text, name) : parse(text, region ? undefined : rowParser);
      if (!root) continue;
      assert.ok(isDeepStrictEqual(root, parseTree(text)), "Tree mismatch in " + name);
      accepted++;
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      mismatches.push(name);
      console.error(error.message);
      process.exitCode = 1;
    }
  }
  console.log(JSON.stringify({ version, suite, total: inputs.length, accepted,
    ...(mismatches.length && { mismatches }) }));
}

// CRLF and mixed line endings must map to the original source even when
// Rust normalizes them internally. Compare the entire tree and all points.
function* lineEndings() {
  for (const { inputs } of fixtures()) for (const { input } of inputs) {
    if (!input.includes("\n") || input.includes("\r")) continue;
    yield input.replaceAll("\n", "\r\n");
    if (input.indexOf("\n") !== input.lastIndexOf("\n")) {
      let i = 0;
      yield input.replaceAll("\n", () => i++ % 2 ? "\n" : "\r\n");
    }
  }
}

function* structures() {
  const containers = [["", ""], ["> ", "> "], ["> > ", "> > "], ["- ", "  "], ["- > ", "  > "],
    ["1. ", "   "], ["> - ", ">   "], ["  - ", "    "], ["- one\n  - ", "    "]];
  for (const eol of ["\n", "\r\n"]) for (const [prefix, indent] of containers) {
    const wrap = s => (prefix + s.split("\n").join("\n" + indent)).replaceAll("\n", eol);
    for (const marker of ["~~~", "```", "````"]) {
      for (const info of ["", "js", "  js title=ab  ", "rust abc", " js\tmeta"]) {
        for (const body of ["ab", "    ab  ", "ab\n  cd", "\n", " \n ab \n", "a\tb", "\tab", "  \n\n ab", "😀東京 ab"]) {
          for (const pad of ["", "  "]) yield wrap(pad + marker + info + "\n" + body + "\n" + pad + marker + "  ");
        }
      }
    }
    for (const first of ["ab", "**ab**", "*ab*", "[ab](t)", "ab  ", "", "-", "## h", "> text", "    ab", "\tab"])
      for (const gap of ["\n", " \n", "  \n", "\\\n", "\n\n", "\n   \n", "\n\t"])
        for (const next of ["ab", "  ab", "> ab", "- ab", "    ab", "\tab", "-", "* ab", "---"])
          yield wrap(first + gap + next);
  }
}

function* codeSpans() {
  for (const marker of ["`", "``", "```", "````"]) {
    for (const before of ["", " ", "  ", "\n", "\r\n", "\t"]) {
      for (const after of ["", " ", "  ", "\n", "\r\n", "\t"]) {
        for (const body of ["ab", "東京 😀", "`", "``", "a`b", "a\nb", "a\r\nb", " ", "\t", "&amp;"]) {
          yield "Use " + marker + before + body + after + marker + " here.";
        }
      }
    }
  }
}

function* html() {
  for (const [start, close] of [
    ["<div>", "</div>"], ["<table>", "</table>"], ["<span>", "</span>"], ["<b>", "</b>"],
    ["<br/>", ""], ['<i title="a > b">', "</i>"], ["<SCRIPT type='text/plain'>", "</script>"],
    ["<pre>", "</PRE>"], ["<style>", "</style>"], ["<textarea>", "</textarea>"],
    ["<!--", "-->"], ["<?", "?>"], ["<![CDATA[", "]]>"], ["<!DOCTYPE ", ">"],
  ]) {
    for (const body of ["", "ab", " 東京 😀 ", "*ab*", "&amp;", "\nab\n", "\n\nab\n", "ab\n  cd", "<br/>"]) {
      for (const prefix of ["", "  ", "See ", "- Use ", "> Try ", "# Heading "]) {
        for (const suffix of ["", "\nTail.", "\n\nTail.", " ab"]) {
          const text = prefix + start + body + close + suffix;
          yield text;
          if (text.includes("\n")) yield text.replaceAll("\n", "\r\n");
        }
      }
    }
  }
}

function compare(suite, cases) {
  let total = 0, accepted = 0;
  for (const text of cases) {
    total++;
    const root = region ? parse(text) : editedRegion(text, JSON.stringify(text));
    if (!root) continue;
    assert.deepEqual(root, parseTree(text), "Tree mismatch in " + JSON.stringify(text));
    accepted++;
  }
  console.log(JSON.stringify({ version, suite, total, accepted }));
}

if ((session || region) && process.argv.includes("--generated")) {
  if (region) compare("lineEndings", lineEndings());
  compare("inline", inlineCases());
  compare("links", linkCases());
  compare("tables", tableCases());
  compare("generated", generated());
  compare("structures", structures());
  compare("codeSpans", codeSpans());
  compare("html", html());
}
