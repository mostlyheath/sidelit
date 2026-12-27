// Use the input strings shipped with the pinned parser, without copying
// upstream test files into this repository. Scorro's mdast is the oracle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--offline", "--locked",
  "--format-version", "1", "--manifest-path", "packages/engine/wasm/Cargo.toml"], { encoding: "utf8" }));
const crate = metadata.packages.find(pkg => pkg.name === "pulldown-cmark");
const dir = join(dirname(crate.manifest_path), "tests/suite");

export const version = crate.version;
export function* fixtures() {
  for (const suite of ["spec", "gfm_table", "table", "gfm_strikethrough", "gfm_tasklist"]) {
    const source = readFileSync(join(dir, suite + ".rs"), "utf8");
    const inputs = [...source.matchAll(/fn (\w+)\(\) \{\s+let original = r##"([\s\S]*?)"##;/g)];
    assert.ok(inputs.length);
    assert.equal(inputs.length, source.match(/^fn /gm).length);
    yield { suite, inputs: inputs.map(([, name, input]) => ({ name, input })) };
  }
}
