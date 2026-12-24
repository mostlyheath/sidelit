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
  reader.startReport(report.replace("## Observation 640", "## Observation 08V"));
  assert.equal(reader.advanceReport(), false);
  assert.throws(() => reader.textStorage());
  assert.equal(reader.openReport(report), input.blocks.length);
  const flat = reader.textStorage();
  assert.equal(flat.text, input.blocks.map(block => block.text).join("\n"));
  const starts = [], styles = [];
  let at = 0;
  for (const { text, heading, spans } of input.blocks) {
    starts.push(at);
    if (heading) styles.push(at, text.length, heading);
    for (const span of spans) styles.push(at + span.start, span.length, span.bold ? -1 : 0);
    at += text.length + 1;
  }
  assert.deepEqual(JSON.parse(flat.ranges), { starts, styles });
  assert.throws(() => reader.search("08"));
  assert.deepEqual(JSON.parse(reader.search()), { target: input.target, query: input.query });
  input.blocks.forEach((block, i) => assert.deepEqual(JSON.parse(reader.blockAt(i)), block));
  reader.closeReport();
  assert.throws(() => reader.search());
  assert.throws(() => reader.textStorage());
  reader.startReport("# Heading\n\nUnicode 🙂 **é** and 中.\n");
  assert.equal(reader.advanceReport(), false);
  assert.equal(reader.advanceReport(), true);
  const unicode = reader.textStorage();
  const [, , , from, length] = JSON.parse(unicode.ranges).styles;
  assert.equal(unicode.text.slice(from, from + length), "é");
  assert.equal(reader.openReport(report.replace("## Observation 640", "## Observation 09V")), input.blocks.length);
  assert.throws(() => reader.search("08"));
  assert.deepEqual(JSON.parse(reader.search("09")), { target: input.target, query: input.query });
  reader.closeReport();
  console.log("Matched", input.blocks.length, "blocks and the indexed destination");
} finally {
  await rm(directory, { recursive: true, force: true });
}
