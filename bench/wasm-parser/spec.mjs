// Use the input strings shipped with the pinned parser, without copying
// upstream test files into this repository. Scorro's mdast is the oracle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseTree } from "../../packages/engine/dist/parse.js";
import { plainText } from "../../packages/engine/dist/document.js";
import { createParser, decode, recoverRow } from "./model.mjs";

const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--offline", "--locked",
  "--format-version", "1", "--manifest-path", "bench/wasm-parser/Cargo.toml"], { encoding: "utf8" }));
const crate = metadata.packages.find(pkg => pkg.name === "pulldown-cmark");
const dir = join(dirname(crate.manifest_path), "tests/suite");
const session = process.argv[2] === "--session";
const path = session ? process.argv[3] ?? "test-results/scorro-session/cargo/wasm32-unknown-unknown/release/scorro_wasm_trial.wasm"
  : new URL("./target/wasm32-unknown-unknown/release/scorro_wasm_trial.wasm", import.meta.url);
const wasm = readFileSync(path);
const { instance } = await WebAssembly.instantiate(wasm);
const parse = createParser(instance);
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
  assert(w.session_open(send(text)));
  const size = w.session_inspect();
  const view = new Uint32Array(w.memory.buffer, w.nodes(), size);
  let pos = 0;
  for (const block of root.children) {
    const end = pos + 4 + view[pos + 3];
    const visible = String.fromCharCode(...view.subarray(pos + 4, end));
    assert.equal(visible, plainText(block), "Visible text mismatch in " + name);
    pos = end;
  }
  assert.equal(pos, size);
  return root;
}

for (const suite of ["spec", "gfm_table", "table", "gfm_strikethrough", "gfm_tasklist"]) {
  const source = readFileSync(join(dir, suite + ".rs"), "utf8");
  const inputs = [...source.matchAll(/fn (\w+)\(\) \{\s+let original = r##"([\s\S]*?)"##;/g)];
  assert.ok(inputs.length);
  assert.equal(inputs.length, source.match(/^fn /gm).length);
  let accepted = 0;
  const mismatches = [];
  for (const [, name, input] of inputs) {
    const text = session ? input.replace(/\n$/, "") : input;
    try {
      const root = session ? editedRegion(text, name) : parse(text, rowParser);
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
  console.log(JSON.stringify({ version: crate.version, suite, total: inputs.length, accepted,
    ...(mismatches.length && { mismatches }) }));
}
