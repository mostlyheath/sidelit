import { test } from "node:test";
import assert from "node:assert/strict";
import { rename, writeFile } from "node:fs/promises";
import { openFixture, unit } from "./host.mjs";
import { report, fixtures } from "../pdf/fixtures.mjs";

const input = report(fixtures.atlas);
const fixture = run => openFixture(input, run, process.argv.includes("--debug-host"));
test("first, final, then middle range on one pinned host", () => fixture(async ({ read }) => {
  const { tag } = await read(0, unit);
  for (const [begin, end] of [[2 * unit, input.length], [unit, 2 * unit]]) {
    const reply = await read(begin, end, tag);
    assert.equal(reply.tag, tag);
    assert.ok(reply.body.equals(input.subarray(begin, end)));
  }
}));
for (const fault of ["replacement", "revoke", "queued revoke", "in-flight revoke", "wrong revision", "unaligned"]) {
  test(fault + " terminates the transfer", () => fixture(async ({ read, path, revoke, stats }) => {
    const { tag } = await read(0, unit);
    if (fault === "replacement") {
      // Identical content masks the replacement from a byte-only check.
      await writeFile(path + ".new", input);
      await rename(path + ".new", path);
    }
    if (fault === "revoke") revoke();
    const pending = read(fault === "unaligned" ? 1 : unit, input.length, fault === "wrong revision" ? '"stale"' : tag);
    if (fault === "queued revoke") revoke();
    if (fault === "in-flight revoke") {
      // Let the serialized read dispatch its first call, then cancel before I/O returns.
      await Promise.resolve();
      assert.equal(stats.hostCalls, 2);
      revoke();
    }
    await assert.rejects(pending);
    await assert.rejects(read(unit, input.length, tag));
    assert.equal(stats.hostBytes, unit);
  }));
}

test("narrow browser reads expose only the requested interval", () => fixture(async ({ slice, stats }) => {
  const first = await slice(0, 65536);
  assert.ok(first.body.equals(input.subarray(0, 65536)));
  const boundary = await slice(unit - 7, unit + 13, first.tag);
  assert.ok(boundary.body.equals(input.subarray(unit - 7, unit + 13)));
  assert.equal(stats.hostCalls, 3);
  const last = await slice(input.length - 1, input.length, first.tag);
  assert.ok(last.body.equals(input.subarray(-1)));
  await assert.rejects(slice(input.length - 1, input.length + 1, first.tag));
  await assert.rejects(slice(0, 65536, first.tag));
}));
