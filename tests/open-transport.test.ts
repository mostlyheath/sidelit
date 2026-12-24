import { expect, it } from "vitest";
import { decodeOpened } from "../src/api";

const encoder = new TextEncoder();
const text = "\ufeff\ufeff# Document\r\n\0\n\u2028\n\u{1f600}";
const original = encoder.encode(text);
const meta = { version: 1, path: "/μ/a\nb.md", parent: "/μ", stagedPlan: true, hash: "a".repeat(64) };

function encode(bytes = original, changes = {}) {
  const header = encoder.encode(JSON.stringify({ ...meta, length: bytes.length, ...changes }));
  const data = new ArrayBuffer(bytes.length + header.length + 4);
  new Uint8Array(data).set(bytes);
  new Uint8Array(data).set(header, bytes.length);
  new DataView(data).setUint32(data.byteLength - 4, header.length, true);
  return data;
}

it("preserves local file identity, baseline and every UTF-8 byte including BOM and CRLF", () => {
  const file = decodeOpened(encode(original, { future: true }));
  expect(file).toEqual({ path: meta.path, parent: meta.parent, stagedPlan: true, snapshot: { text, hash: meta.hash } });
  expect(encoder.encode(file.snapshot.text)).toEqual(original);
  expect(decodeOpened(file)).toBe(file);
});

it("refuses partial, malformed or newer open responses without exposing input or paths", () => {
  for (const data of [new ArrayBuffer(0), encode().slice(1), encode().slice(0, -2),
    encode(new Uint8Array([0xff])), encode(original, { version: 2 }), encode(original, { hash: null }),
    encode(original, { length: text.length }), encode(original, { parent: null })]) {
    expect(() => decodeOpened(data)).toThrow(/^Could not decode the opened document\.$/);
  }
});
