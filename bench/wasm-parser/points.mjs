// Compare model construction on exactly the same Rust records. No worker or browser.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { stationSections } from "../scorro-report.ts";

const rounds = Number(process.argv[2] || 60);
const baseline = process.argv[3] || "1d34e6e";
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds % 2 === 0);
const batch = Number(process.env.SCORRO_BATCH || 6);
assert.ok(Number.isSafeInteger(batch) && batch > 0);
const model = "packages/engine/wasm/model.mjs";
const builds = [];
for (const build of process.argv.includes("--reverse") ? ["current", "before"] : ["before", "current"]) {
  const source = build === "before" ? execFileSync("git", ["show", baseline + ":" + model], { encoding: "utf8" }) :
    readFileSync(process.env.SCORRO_MODEL || model, "utf8");
  const code = source.replace('"micromark-util-decode-string"', JSON.stringify(import.meta.resolve("micromark-util-decode-string")));
  const { decode } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  builds.push({ build, decode });
}
assert.notEqual(builds[0].decode, builds[1].decode);
const bytes = readFileSync(new URL("../../packages/engine/wasm/target/wasm32-unknown-unknown/release/scorro_parser.wasm", import.meta.url));
const { instance: { exports: wasm } } = await WebAssembly.instantiate(bytes);
const manual = stationSections(200);
for (const [name, text] of Object.entries({
  manual, crlf: manual.replaceAll("\n", "\r\n"),
  table: "| Location | Size |\n| --- | --- |\n" + "| 東京 | 2 **km** |\n".repeat(900),
  nested: "> - **Check** the `value`\n> - Read the *result*.\n\n".repeat(500),
  code: "~~~js\n" + "const name = 1;\n".repeat(3200) + "~~~",
})) {
  assert.ok(text.length <= 65536);
  const encoded = new TextEncoder().encode(text);
  const ptr = wasm.reserve(encoded.length);
  new Uint8Array(wasm.memory.buffer, ptr, encoded.length).set(encoded);
  const size = wasm.parse_region(encoded.length);
  assert.ok(size, name + " was declined");
  const words = new Uint32Array(wasm.memory.buffer, wasm.nodes(), size).slice();
  assert.deepEqual(...builds.map(({ decode }) => decode(text, words)));
  for (let round = -8; round < rounds; round++) {
    for (const { build, decode } of round % 2 ? builds.slice().reverse() : builds) {
      const cpu = process.threadCpuUsage();
      const start = performance.now();
      let result;
      for (let i = 0; i < batch; i++) result = decode(text, words);
      const ms = (performance.now() - start) / batch;
      const { user, system } = process.threadCpuUsage(cpu);
      assert.equal(result.position.end.offset, text.length);
      if (round >= 0) console.log(JSON.stringify({ name, round, build, batch, ms, cpu: (user + system) / (1000 * batch) }));
    }
  }
}
