import { test } from "node:test";
import assert from "node:assert/strict";
import { packPaths } from "./path-batch.mjs";

function paths(count, length = 13) {
  const fn = Array(count).fill(91);
  const args = fn.map((_, i) => [22, [Float32Array.from({ length }, (v, j) => i + j / 3)],
    new Float32Array([-0, i, i + 1, 14])]);
  return { fn, args };
}

test("one transferable preserves the order, offsets, bounds and precision of all short paths", () => {
  const { fn, args } = paths(20);
  const inputs = args.slice();
  const batch = packPaths(fn, args, 91);
  assert.equal(batch.byteLength, 20 * 17 * 4);
  const copy = structuredClone(args, { transfer: [batch] });
  assert.equal(batch.byteLength, 0);
  assert.deepEqual(copy, inputs);
  const shared = copy[0][1][0].buffer;
  for (const [i, [, [path], box]] of copy.entries()) {
    assert.equal(path.buffer, shared);
    assert.equal(box.buffer, shared);
    assert.equal(path.byteOffset, i * 17 * 4);
    assert.equal(box.byteOffset, (i * 17 + 13) * 4);
  }
});

test("ignore non-path commands, empty paths and large or non-float operands", () => {
  const { fn, args } = paths(21);
  fn[0] = 1;
  args[1] = [22, [null], null];
  args[2][1][0] = new Float32Array(65);
  args[3][2] = new Float64Array(4);
  args[4][1][0] = new Float64Array(13);
  const excluded = args.slice(0, 5);
  assert.equal(packPaths(fn, args, 91).byteLength, 16 * 17 * 4);
  excluded.forEach((value, i) => assert.equal(args[i], value));
});

test("small and oversized chunks leave every original operand intact", () => {
  for (const { fn, args } of [paths(15), paths(1000, 64)]) {
    const original = args.slice();
    assert.equal(packPaths(fn, args, 91), null);
    original.forEach((value, i) => assert.equal(args[i], value));
  }
});

test("a full chunk uses at most 256 KiB and transfers independently of long paths", () => {
  const { fn, args } = paths(965, 64);
  args[963][1][0] = new Float32Array(48);
  args[964][1][0] = new Float32Array(100);
  const original = structuredClone(args);
  const last = args.at(-1);
  const batch = packPaths(fn, args, 91);
  assert.equal(batch.byteLength, 256 * 1024);
  assert.equal(args.at(-1), last);
  const transfer = [batch, last[1][0].buffer, last[2].buffer];
  assert.deepEqual(structuredClone(args, { transfer }), original);
});
