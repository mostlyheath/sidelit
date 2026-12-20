import { expect, test, vi } from "vitest";
import { createAnchor, parseDocument } from "@sidelit/scorro";
import { AnnotationFile } from "../src/annotations";
import { decodeAnnotations } from "../src/scorro/annotation-data";
import type { AnnotationData, LoadedAnnotations, ReadingMemory } from "../src/scorro/memory";

const id = "native-id";
const passage = createAnchor(parseDocument({ id, revision: "disk:1", text: "Hello there" }),
  { block: 0, start: 0, end: 5 })!;
const question = { kind: "question" as const, id: "q", text: "Why?", passage };
const data = { version: 1 as const, highlights: [passage], notes: [question] };
const initial = { id, token: "old", data };
const path = "/local/notes.md";

function open(load: LoadedAnnotations = initial) {
  const backend = {
    loadAnnotations: vi.fn(async () => load),
    storeAnnotations: vi.fn(async (_path: string, _expected: string | null, next: AnnotationData | null) => next ? "new" : null),
  };
  const file = new AnnotationFile(path, backend);
  const ready = new Promise<ReadingMemory>(resolve => {
    const off = file.subscribe(() => {
      const { memory } = file.snapshot();
      if (memory) { off(); resolve(memory); }
    });
  });
  return { file, ready, ...backend };
}

test("only real changes write, preserving unknown fields and excluding navigation and blank drafts", async () => {
  const h = { ...passage, future: 42, match: { ...passage.match, hint: "A" } };
  const q = { ...question, related: true };
  const record = { ...data, origin: "external", highlights: [h], notes: [q] };
  const { ready, file, storeAnnotations } = open({ ...initial, data: record });
  const memory = await ready;
  memory.position = { revision: "1", place: { block: 2, fraction: 0 }, bookmarks: [5] };
  const marks = { notes: memory.notes, highlights: memory.highlights };
  memory.update!({ ...marks, draft: { ...question, id: "new", text: "" } });
  await file.flush();
  expect(storeAnnotations).not.toHaveBeenCalled();
  memory.update!({ ...marks, notes: [{ ...q, answer: passage }] });
  await file.flush();
  expect(JSON.parse(JSON.stringify(storeAnnotations.mock.calls[0]))).toEqual([path, "old", {
    ...record, notes: [{ ...q, answer: passage }],
  }]);
  memory.update!({ highlights: [], notes: [] });
  await file.flush();
  expect(storeAnnotations).toHaveBeenLastCalledWith(path, "new", null);
});

test("a failed write preserves the latest unsaved edit and an older discard cannot erase it", async () => {
  const { ready, file, storeAnnotations } = open();
  const memory = await ready;
  storeAnnotations.mockRejectedValueOnce(new Error("sensitive failure"));
  memory.update!({ highlights: [], notes: [question] });
  await expect(file.flush()).rejects.toThrow("Reading annotations couldn’t be saved");
  expect(file.snapshot().status).toBe("failed");
  expect(JSON.stringify(file.snapshot())).not.toContain("sensitive failure");
  const revision = file.revision;
  memory.update!({ highlights: [], notes: [{ ...question, text: "Later" }] });
  file.discard(revision);
  expect(file.dirty).toBe(true);
  expect(storeAnnotations).toHaveBeenCalledTimes(1);
  file.retry();
  await file.flush();
  expect(file.dirty).toBe(false);
  expect(storeAnnotations.mock.calls[1]).toMatchObject([path, "old", { notes: [{ text: "Later" }] }]);
});

test("reload after a conflict ignores callbacks from the discarded view", async () => {
  const { ready, file, storeAnnotations, loadAnnotations } = open();
  const previous = await ready;
  storeAnnotations.mockRejectedValueOnce("The saved annotations changed. They were left alone.");
  previous.update!({ highlights: [], notes: [] });
  await expect(file.flush()).rejects.toThrow();
  loadAnnotations.mockResolvedValueOnce({ id, data: null, token: null });
  file.discard(file.revision);
  await vi.waitFor(() => expect(file.snapshot().status).toBe("ready"));
  previous.update!({ highlights: [passage], notes: [] });
  expect(file.snapshot().memory?.highlights).toEqual([]);
  expect(storeAnnotations).toHaveBeenCalledTimes(1);
});

test("newer, malformed and foreign evidence never gets rewritten or partially displayed", async () => {
  for (const [record, status] of [
    [{ ...data, version: 7 }, "newer"],
    [{ ...data, notes: [{ ...question, answer: { ...passage, version: 8 } }] }, "newer"],
    [{ ...data, highlights: [{ ...passage, id: "another document" }] }, "unavailable"],
    [{ ...data, notes: [{ ...question, kind: "thought", answer: passage }] }, "unavailable"],
    [{ ...data, draft: question }, "unavailable"],
    [{ ...data, highlights: [null] }, "unavailable"],
    [{ ...data, notes: [{ ...question, text: "x".repeat(2049) }] }, "unavailable"],
    [{ ...data, highlights: Array(512).fill(passage) }, "unavailable"],
  ] as const) {
    const { ready, file, storeAnnotations } = open({ ...initial, data: record });
    const memory = await ready;
    expect(file.snapshot().status).toBe(status);
    expect(memory.update).toBeUndefined();
    expect(memory.notes).toEqual([]);
    await file.flush();
    expect(storeAnnotations).not.toHaveBeenCalled();
  }
  expect(decodeAnnotations(id, data)).toEqual(data);
});
