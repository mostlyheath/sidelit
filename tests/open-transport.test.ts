import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { api, decodeOpened, type Session } from "../src/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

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

function clean(): Session {
  const { path, snapshot: disk } = decodeOpened(encode());
  return { active: path, workspace: meta.parent, documents: [{ path, disk, text: disk.text, mode: "rendered" }] };
}

it("offers the immutable opening once and sends the full checkpoint on a native miss", async () => {
  const invokeMock = vi.mocked(invoke).mockReset();
  const session = clean();
  expect(Object.isFrozen(session.documents[0].disk)).toBe(true);
  invokeMock.mockResolvedValueOnce(true);
  await api.storeSession(session);
  expect(invokeMock).toHaveBeenCalledExactlyOnceWith("save_open_session", { opened: {
    version: 1, path: meta.path, hash: meta.hash, mode: "rendered", active: meta.path, workspace: meta.parent,
  } });
  await api.storeSession(session);
  expect(invokeMock).toHaveBeenLastCalledWith("save_session", { session });
  const next = clean();
  invokeMock.mockResolvedValueOnce(false);
  await api.storeSession(next);
  expect(invokeMock.mock.calls.map(([cmd]) => cmd)).toEqual(["save_open_session", "save_session", "save_open_session", "save_session"]);
  expect(invokeMock).toHaveBeenLastCalledWith("save_session", { session: next });
  invokeMock.mockRejectedValueOnce(Error("Write failed"));
  await expect(api.storeSession(clean())).rejects.toThrow("Write failed");
  expect(invokeMock).toHaveBeenCalledTimes(5);
});

it("always forwards edits, other baselines, changed identities, multiple tabs and unsent work intact", async () => {
  const invokeMock = vi.mocked(invoke);
  for (const change of [
    (s: Session) => { s.documents[0].text += "!"; },
    (s: Session) => { s.documents[0].disk = { ...s.documents[0].disk }; },
    (s: Session) => { s.documents[0].path = "/different.md"; },
    (s: Session) => { s.documents.push({ ...s.documents[0], path: "/another.md" }); },
    (s: Session) => { s.unsent = { kind: "request", message: { id: "pending", source: "sidelit",
      document: { path: meta.path, format: "markdown" }, selection: { type: "document", text: "" }, instruction: "Keep" } }; },
  ]) {
    invokeMock.mockReset();
    const session = clean();
    change(session);
    const expected = structuredClone(session);
    await api.storeSession(session);
    expect(invokeMock).toHaveBeenCalledExactlyOnceWith("save_session", { session: expected });
  }
});
