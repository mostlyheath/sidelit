// Use the input strings shipped with the pinned parser, without copying
// upstream test files into this repository. Scorro's mdast is the oracle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseTree } from "../../packages/engine/dist/parse.js";
import { createParser, recoverRow } from "./model.mjs";

const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--offline", "--locked",
  "--format-version", "1", "--manifest-path", "bench/wasm-parser/Cargo.toml"], { encoding: "utf8" }));
const crate = metadata.packages.find(pkg => pkg.name === "pulldown-cmark");
const dir = join(dirname(crate.manifest_path), "tests/suite");
const wasm = readFileSync(new URL("./target/wasm32-unknown-unknown/release/scorro_wasm_trial.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm);
const parse = createParser(instance);
const rowParser = (raw, position) => recoverRow(raw, position, parseTree);

for (const suite of ["spec", "gfm_table", "table", "gfm_strikethrough", "gfm_tasklist"]) {
  const source = readFileSync(join(dir, suite + ".rs"), "utf8");
  const inputs = [...source.matchAll(/fn (\w+)\(\) \{\s+let original = r##"([\s\S]*?)"##;/g)];
  assert.ok(inputs.length);
  assert.equal(inputs.length, source.match(/^fn /gm).length);
  let accepted = 0;
  for (const [, name, text] of inputs) {
    const root = parse(text, rowParser);
    if (!root) continue;
    accepted++;
    assert.ok(isDeepStrictEqual(root, parseTree(text)), "Tree mismatch in " + name);
  }
  console.log(JSON.stringify({ version: crate.version, suite, total: inputs.length, accepted }));
}
