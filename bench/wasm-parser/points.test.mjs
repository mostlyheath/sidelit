import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "../../packages/engine/wasm/model.mjs";

test("decodes UTF-16 points across long containers, backward jumps and a final empty line", () => {
  // One blockquote spans all rows. Its end is decoded before the first child,
  // so the line lookup must handle a large jump in each direction.
  let text = "";
  const words = [14, 0, 0, 0];
  const expected = [];
  for (let row = 1; row <= 257; row++) {
    const value = "😀東京" + row;
    const start = text.length + 2;
    const end = start + value.length;
    const limit = words.length + 8;
    words.push(1, start, end, limit, 3, start, end, limit); // paragraph, text
    expected.push({ start: { line: row, column: 3, offset: start },
      end: { line: row, column: 3 + value.length, offset: end } });
    text += "> " + value + (row % 2 ? "\r\n" : "\n");
  }
  words[2] = expected.at(-1).end.offset;
  words[3] = words.length;
  const root = decode(text, Uint32Array.from(words));
  const [quote] = root.children;
  assert.deepEqual(quote.position.end, expected.at(-1).end);
  assert.deepEqual(quote.children.map(child => child.position), expected);
  assert.deepEqual(quote.children.map(child => child.children[0].position), expected);
  assert.deepEqual(root.position, { start: { offset: 0, line: 1, column: 1 },
    end: { offset: text.length, line: 258, column: 1 } });
});
