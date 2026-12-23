import { afterEach, describe, expect, it, vi } from "vitest";
import { RecoveryWriter, checkpointUnsent, sessionSnapshot } from "../src/recovery";
import { Documents } from "../src/documents";
import { api, type SavedUnsent, type Session } from "../src/api";
import { invoke } from "@tauri-apps/api/core";
import { feedbackSelection, sourceSelection, type FeedbackMessage } from "../src/inspection";

const session = (text: string): Session => ({ documents: [{ path: "/a.md", text, disk: { text: "base", hash: "base" }, mode: "source" }], workspace: "/", active: "/a.md" });
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => vi.useRealTimers());

it("shares only exact draft and baseline matches inside one checkpoint", async () => {
  const snapshot = session("base");
  const original = snapshot.documents[0];
  const dirty = ["", "base\n", "base\r\n", "disk-v1", '{"from":"disk-v1"}', "baſe"];
  for (const [i, text] of dirty.entries()) snapshot.documents.push({ ...original, path: `/${i}.md`, text });
  const before = structuredClone(snapshot);
  await api.storeSession(snapshot);
  expect(invoke).toHaveBeenCalledWith("save_session", { session: {
    ...before, documents: [{ ...original, text: { from: "disk-v1" } }, ...before.documents.slice(1)],
  } });
  expect(snapshot).toEqual(before);
});

it("checkpoints continuous input and serializes writes", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const first = new Promise<void>((resolve) => { release = resolve; });
  const write = vi.fn().mockImplementationOnce(() => first).mockResolvedValue(undefined);
  const writer = new RecoveryWriter(write, () => {});
  writer.start();
  writer.queue(session("first"));
  await vi.advanceTimersByTimeAsync(300);
  writer.queue(session("latest before interval"));
  await vi.advanceTimersByTimeAsync(200);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0][0].documents[0].text).toBe("latest before interval");
  writer.queue(session("second"));
  await vi.advanceTimersByTimeAsync(500);
  expect(write).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 20; i++) {
    writer.queue(session(`latest ${i}`));
    await vi.advanceTimersByTimeAsync(500);
  }
  release();
  await writer.flush();
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1][0].documents[0].text).toBe("latest 19");
  await writer.stop();
});

it("turning recovery off cancels pending checkpoints", async () => {
  vi.useFakeTimers();
  const write = vi.fn().mockResolvedValue(undefined);
  const writer = new RecoveryWriter(write, () => {});
  writer.start(); writer.queue(session("private"));
  await writer.stop();
  writer.queue(session("must not return"));
  await vi.runAllTimersAsync();
  expect(write).not.toHaveBeenCalled();
});

it("reports failures and permits the next checkpoint", async () => {
  vi.useFakeTimers();
  const report = vi.fn();
  const write = vi.fn().mockRejectedValueOnce(new Error("Disk full")).mockResolvedValue(undefined);
  const writer = new RecoveryWriter(write, report);
  writer.start(); writer.queue(session("first"));
  await vi.advanceTimersByTimeAsync(500);
  expect(report).toHaveBeenCalledOnce();
  await writer.flush(session("retry"));
  expect(write).toHaveBeenCalledTimes(2);
  await writer.stop();
});

it("does not restore explicitly discarded drafts after a normal quit", () => {
  const docs = new Documents({ read: async () => { throw new Error(); }, save: async () => { throw new Error(); } });
  docs.restore(session("discarded").documents[0]);
  const saved = sessionSnapshot(docs, "/", "/a.md", [{ path: "/a.md", revision: 1, discard: true }]);
  expect(saved.documents).toHaveLength(0);
  expect(saved.active).toBeNull();
});

describe("the unsent request in a checkpoint", () => {
  const message = (document: FeedbackMessage["document"], instruction = "Half writ"): SavedUnsent => ({
    kind: "request",
    message: { id: "request-1", source: "sidelit", document, selection: { type: "text", text: "Keep this" }, instruction, intent: "edit" },
  });
  const docs = () => {
    const d = new Documents({ read: async () => { throw new Error(); }, save: async () => { throw new Error(); } });
    d.restore(session("draft").documents[0]);
    return d;
  };

  it("keeps a request when the edges of its selection context cross emoji", () => {
    const side = "a".repeat(47);
    const source = "😀" + side + "word" + side + "😀";
    const unsent = message({ path: "/a.md", format: "markdown" });
    unsent.message.selection = feedbackSelection(sourceSelection(source, 49, 53)!);
    const saved = sessionSnapshot(docs(), "/", "/a.md", [], unsent);
    expect(saved.unsent?.message.selection).toMatchObject({ text: "word", prefix: side, suffix: side });
    expect(JSON.stringify(saved)).not.toMatch(/\\u[dD][89a-fA-F]/);
  });
  it("drops only the optional request when a string cannot be decoded by Rust", () => {
    const unsent = message({ path: "/a.md", format: "markdown" });
    unsent.message.selection.classes = ["\ud800"];
    const saved = sessionSnapshot(docs(), "/", "/a.md", [], unsent);
    expect(saved.unsent).toBeUndefined();
    expect(saved.documents[0].text).toBe("draft");
  });
  it("goes in with its document, without the draft's text it may carry", () => {
    const saved = sessionSnapshot(docs(), "/", "/a.md", [], message({ path: "/a.md", format: "markdown", revision: 1, unsavedChanges: "draft" }));
    expect(saved.unsent?.message.instruction).toBe("Half writ");
    expect(saved.unsent?.message.document).toEqual({ path: "/a.md", format: "markdown", revision: 1 });
  });
  it("goes in for a page, which has no path", () => {
    expect(sessionSnapshot(docs(), "/", "/a.md", [], message({ url: "http://localhost:5173/", format: "url" })).unsent).toBeDefined();
  });
  it("stays out when its document does not go in, or past what Rust accepts", () => {
    const d = docs();
    // Its document was discarded at Quit, is closed, or is on another machine.
    expect(sessionSnapshot(d, "/", "/a.md", [{ path: "/a.md", revision: 1, discard: true }], message({ path: "/a.md", format: "markdown" })).unsent).toBeUndefined();
    expect(sessionSnapshot(d, "/", "/a.md", [], message({ path: "/b.md", format: "markdown" })).unsent).toBeUndefined();
    // A note edit, though, can be made from Notes with its document closed.
    expect(sessionSnapshot(d, "/", "/a.md", [], { ...message({ path: "/b.md", format: "markdown" }), kind: "note" }).unsent?.kind).toBe("note");
    expect(sessionSnapshot(d, "/", "/a.md", [], { ...message({ path: "remote://arthur/b.md", format: "markdown" }), kind: "note" }).unsent).toBeUndefined();
    expect(sessionSnapshot(d, "/", "/a.md", [], message({ path: "remote://arthur/a.md", format: "markdown" })).unsent).toBeUndefined();
    expect(checkpointUnsent(message({ path: "/a.md", format: "markdown" }, "x".repeat(8001)), ["/a.md"])).toBeUndefined();
    // Without one, the checkpoint is the shape an older Sidelit wrote.
    expect("unsent" in sessionSnapshot(d, "/", "/a.md")).toBe(false);
  });
});
