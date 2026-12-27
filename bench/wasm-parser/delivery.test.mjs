import assert from "node:assert/strict";
import test from "node:test";
import { parseTree } from "../../packages/engine/dist/parse.js";
import { stationSections } from "../scorro-report.ts";
import { packRich, unpackRich } from "../../packages/engine/src/delivery.ts";

const batch = () => parseTree(stationSections(3) +
  '\n\n1. [x] A &amp; B\n2. [ ] [a](./map "title")\n\n| A | B |\n| :- | -: |\n| | 😀 |\n').children;

test("transfers the exact tree including Unicode offsets, empty cells and nullable fields", () => {
  const children = batch();
  const packet = packRich(children);
  const received = structuredClone(packet, { transfer: [packet.words.buffer] });
  assert.equal(packet.words.byteLength, 0);
  assert.deepEqual(unpackRich(received), children);
});

test("leaves small, deep, oversize and unsupported batches for structured clone", () => {
  const children = batch();
  const first = children[0];
  assert.equal(packRich([first]), undefined);
  assert.equal(packRich(Array(16385).fill(first)), undefined);
  let nested = first;
  for (let i = 0; i < 64; i++) nested = { ...first, children: [nested] };
  for (const extra of [nested, { ...first, type: "definition" }, { ...first, data: {} },
    { ...first, children: null }, { ...first, position: undefined },
    { ...first, position: { ...first.position, indent: [2] } },
    ...[undefined, -1, 0.5, 2 ** 32].map(offset => ({ ...first,
      position: { ...first.position, end: { ...first.position.end, offset } } }))]) {
    assert.equal(packRich([...children, extra]), undefined);
  }
  assert.deepEqual(unpackRich(packRich(children)), children);
});

test("rejects stale, truncated and corrupt packets", () => {
  const packet = packRich(batch());
  for (const bad of [{ version: 2 }, { count: 0 }, { words: packet.words.slice(1) },
    { values: packet.values.slice(1) }, { values: [...packet.values, null] }]) {
    assert.throws(() => unpackRich({ ...packet, ...bad }), /Invalid rich batch/);
  }
  for (const index of [0, 1, 2]) {
    const words = packet.words.slice();
    words[index] = 0xffffffff;
    assert.throws(() => unpackRich({ ...packet, words }), /Invalid rich batch/);
  }
});
