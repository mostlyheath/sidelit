// The live adapter must project the same generated content as the public parser.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";

const directory = await mkdtemp(join(tmpdir(), "scorro-jsc-"));
try {
  execFileSync(process.execPath, ["bench/engines/core-text-bundle.mjs", directory]);
  const input = JSON.parse(execFileSync(process.execPath, ["bench/engines/core-text-input.mjs"],
    { maxBuffer: 8 * 1024 * 1024 }));
  const context = vm.createContext({});
  vm.runInContext(await readFile(join(directory, "reader.js"), "utf8"), context);
  const reader = context.Scorro;
  const report = await readFile(join(directory, "report.md"), "utf8");
  const opening = JSON.parse(reader.preview(report.slice(0, 1024)));
  assert.equal(opening.length, 2);
  assert.ok(opening[1].text.startsWith("The observatory logged"));
  assert.equal(reader.openReport(report), input.blocks.length);
  assert.deepEqual(JSON.parse(reader.search()), { target: input.target, query: input.query });
  input.blocks.forEach((block, i) => assert.deepEqual(JSON.parse(reader.blockAt(i)), block));
  reader.closeReport();
  assert.throws(() => reader.search());
  assert.equal(reader.openReport(report.replace("## Observation 640", "## Observation 09V")), input.blocks.length);
  assert.throws(() => reader.search("08"));
  assert.deepEqual(JSON.parse(reader.search("09")), { target: input.target, query: input.query });
  reader.closeReport();
  console.log("Matched", input.blocks.length, "blocks and the indexed destination");
} finally {
  await rm(directory, { recursive: true, force: true });
}
