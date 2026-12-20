import readme from "../README.md?raw";
import userGuide from "../docs/user-guide.md?raw";
import product from "../PRODUCT.md?raw";
import { describe, expect, it, vi } from "vitest";
import { Documents, dirty, comparisonStale, readAs, returnedToBaseline, type Transport } from "../src/documents";
import { sourceReason, lineEndings, frontmatter, replaceBody } from "../src/fidelity";
import * as fidelity from "../src/fidelity";
import { sessionSnapshot } from "../src/recovery";
import { documentKind } from "../src/marks";
import type { Snapshot, SaveResult } from "../src/api";
import { checkBeforeWrite } from "../src/markdown-blocks";
const snap = (text: string): Snapshot => ({ text, hash: text });
function setup(text = "# Original\r\n") {
  let disk = snap(text);
  const io: Transport = {
    read: async () => disk,
    save: async (_p, expected, text) =>
      expected === disk.hash
        ? { kind: "saved", snapshot: (disk = snap(text)) }
        : { kind: "conflict", snapshot: disk, error: null },
  };
  const store = new Documents(io);
  store.open({ path: "/a.md", parent: "/", snapshot: disk });
  return {
    store,
    io,
    disk: (text: string) => {
      disk = snap(text);
    },
  };
}
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
};
describe("canonical buffers", () => {
  it.each([
    "# Hello\r\n\r\n- one\r\n",
    "---\r\ntitle: Keep\r\n---\r\n# Hi\r\n",
    "<script>alert(1)</script>\n",
    "$$x^2$$\n",
    "```mermaid\ngraph LR; A-->B\n```\n",
  ])("preserves bytes during open, modes, and no-op save: %s", async (text) => {
    const { store } = setup(text);
    store.update("/a.md", { mode: "source" });
    store.update("/a.md", { mode: "rendered" });
    expect(dirty(store.get("/a.md")!)).toBe(false);
    await store.save("/a.md");
    expect(store.get("/a.md")!.text).toBe(text);
  });
  it("lets the rich editor correct the draft, as an edit, before Save reads it, and not while a save is running", async () => {
    const { store } = setup();
    store.edit("/a.md", "# Cached");
    let corrections = 0;
    const stop = checkBeforeWrite("/a.md", () => { corrections++; store.edit("/a.md", "# Full"); });
    const revision = store.get("/a.md")!.revision;
    const first = store.save("/a.md");
    expect(await store.save("/a.md")).toBe(false);
    expect(await first).toBe(true);
    stop();
    expect(corrections).toBe(1);
    expect(store.get("/a.md")!.revision).toBe(revision + 1);
    expect(store.get("/a.md")!.disk.text).toBe("# Full");
    expect(dirty(store.get("/a.md")!)).toBe(false);
  });
  it("retains drafts across tabs and modes", async () => {
    const { store } = setup();
    store.edit("/a.md", "# Rich edit");
    store.update("/a.md", { mode: "source" });
    store.open({ path: "/b.md", parent: "/", snapshot: snap("# B") });
    expect(store.get("/a.md")!.text).toBe("# Rich edit");
    store.edit("/a.md", "# Source edit");
    store.update("/a.md", { mode: "rendered" });
    await store.save("/a.md");
    expect(store.get("/a.md")!.disk.text).toBe("# Source edit");
    expect(dirty(store.get("/a.md")!)).toBe(false);
  });
  it("refreshes clean buffers and preserves dirty buffers in conflicts", async () => {
    const { store, disk } = setup();
    disk("# Agent");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.text).toBe("# Agent");
    store.edit("/a.md", "# Draft");
    disk("# Agent two");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.text).toBe("# Draft");
    expect(store.get("/a.md")!.pending?.snapshot?.text).toBe("# Agent two");
    await store.refresh("/a.md", true);
    expect(store.get("/a.md")!.text).toBe("# Agent two");
  });
  it("clears a refused save when the disk returns to the version the draft started from", async () => {
    const { store, disk } = setup("# Original");
    store.edit("/a.md", "draft");
    disk("external");
    expect(await store.save("/a.md")).toBe(false);
    expect(store.get("/a.md")!.pending?.conflict).toBe(true);
    disk("# Original");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.pending).toBeUndefined();
    expect(store.get("/a.md")!.text).toBe("draft");
    expect(await store.save("/a.md")).toBe(true);
  });
  it("says the disk matches the starting version only when it does, not after Save Merged", async () => {
    let disk = snap("A");
    const store = new Documents({
      read: async () => disk,
      save: async (_p, expected, text) => expected === disk.hash
        ? { kind: "saved", snapshot: (disk = snap(text)) } : { kind: "conflict", snapshot: disk, error: null },
    });
    store.open({ path: "/a.md", parent: "/", snapshot: disk });
    store.edit("/a.md", "merged draft");
    disk = snap("B");
    await store.refresh("/a.md");
    const opened = store.get("/a.md")!.disk.hash; // Compare opens on B; the draft started from A
    const shown = store.get("/a.md")!.pending!.snapshot!;
    expect(returnedToBaseline(opened, store.get("/a.md")!)).toBe(false);
    // Save Merged writes against the reviewed disk version and succeeds.
    expect(await store.save("/a.md", shown)).toBe(true);
    const after = store.get("/a.md")!;
    expect(after.pending).toBeUndefined();
    expect(comparisonStale("conflict", after)).toBe(true);
    expect(after.disk.text).toBe("merged draft");
    expect(returnedToBaseline(opened, after)).toBe(false);
    // When the disk really goes back to A, the notice is true.
    store.edit("/a.md", "another draft");
    const base = store.get("/a.md")!.disk.hash;
    disk = snap("B2");
    await store.refresh("/a.md");
    disk = snap("merged draft");
    await store.refresh("/a.md");
    expect(returnedToBaseline(base, store.get("/a.md")!)).toBe(true);
  });
  it("leaves no half-open comparison when the disk returns to the baseline and then cannot be read", async () => {
    let failing = false;
    let disk = snap("A");
    const store = new Documents({
      read: async () => { if (failing) throw new Error("gone"); return disk; },
      save: async (_p, expected, text) => expected === disk.hash
        ? { kind: "saved", snapshot: (disk = snap(text)) } : { kind: "conflict", snapshot: disk, error: null },
    });
    store.open({ path: "/a.md", parent: "/", snapshot: disk });
    store.edit("/a.md", "draft");
    disk = snap("B");
    await store.refresh("/a.md");
    const shown = store.get("/a.md")!.pending!.snapshot!; // Compare opens on B
    expect(shown.text).toBe("B");
    disk = snap("C");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.pending!.snapshot!.text).toBe("C");
    disk = snap("A");
    await store.refresh("/a.md");
    const back = store.get("/a.md")!;
    expect(back.pending).toBeUndefined();
    expect(comparisonStale("conflict", back)).toBe(true);
    expect(comparisonStale("review", back)).toBe(false);
    expect(back.text).toBe("draft");
    failing = true;
    await store.refresh("/a.md");
    const gone = store.get("/a.md")!;
    expect(gone.pending).toEqual({ snapshot: null, error: "Error: gone", conflict: undefined });
    expect(comparisonStale("conflict", gone)).toBe(false);
    expect(documentKind(gone)).toBe("unavailable");
    expect(gone.text).toBe("draft");
  });
  it("detects disk changes before watcher delivery", async () => {
    const { store, disk } = setup();
    store.edit("/a.md", "draft");
    disk("unseen external write");
    expect(await store.save("/a.md")).toBe(false);
    expect(store.get("/a.md")!.text).toBe("draft");
    expect(store.get("/a.md")!.pending?.snapshot?.text).toBe(
      "unseen external write",
    );
  });
  it("rejects stale reads and treats edits made during read as dirty", async () => {
    const { store, io } = setup();
    const first = deferred<Snapshot>();
    const second = deferred<Snapshot>();
    io.read = () => first.promise;
    const p1 = store.refresh("/a.md");
    io.read = () => second.promise;
    const p2 = store.refresh("/a.md");
    second.resolve(snap("new"));
    await p2;
    first.resolve(snap("old"));
    await p1;
    expect(store.get("/a.md")!.text).toBe("new");
    const third = deferred<Snapshot>();
    io.read = () => third.promise;
    const p3 = store.refresh("/a.md");
    store.edit("/a.md", "typed");
    third.resolve(snap("external"));
    await p3;
    expect(store.get("/a.md")!.text).toBe("typed");
    expect(store.get("/a.md")!.pending?.snapshot?.text).toBe("external");
  });
  it.each([true, false])("keeps the draft and review marks when the watcher sees a save first (Undo %s)", async (undo) => {
    const { store, io, disk } = setup("A");
    const saving = deferred<SaveResult>();
    io.save = () => saving.promise;
    store.edit("/a.md", "B");
    const task = store.save("/a.md");
    if (undo) store.edit("/a.md", "A");
    disk("B");
    await store.refresh("/a.md");
    saving.resolve({ kind: "saved", snapshot: snap("B") });
    expect(await task).toBe(!undo);
    const doc = store.get("/a.md")!;
    expect(doc.text).toBe(undo ? "A" : "B");
    expect(doc.disk).toEqual(snap("B"));
    expect(dirty(doc)).toBe(undo);
    expect(doc.review).toBeUndefined();
  });
  it("refreshes a refused save when the watcher reported a later change", async () => {
    const { store, io, disk } = setup("A");
    const saving = deferred<SaveResult>();
    io.save = () => saving.promise;
    store.edit("/a.md", "draft");
    const task = store.save("/a.md");
    disk("C");
    await store.refresh("/a.md");
    saving.resolve({ kind: "conflict", snapshot: snap("B"), error: null });
    expect(await task).toBe(false);
    expect(store.get("/a.md")!.pending).toMatchObject({ snapshot: snap("C"), conflict: true });
  });
  it.each([true, false])("a watcher does not cancel an approved reload or discard a later edit (edit %s)", async (edit) => {
    const { store, io } = setup("A");
    store.edit("/a.md", "draft");
    const reading = deferred<Snapshot>();
    io.read = () => reading.promise;
    const task = store.refresh("/a.md", true);
    if (edit) store.edit("/a.md", "later edit");
    io.read = async () => snap("new disk");
    await store.refresh("/a.md");
    reading.resolve(snap("disk"));
    if (edit) await expect(task).rejects.toThrow("draft changed");
    else await task;
    expect(store.get("/a.md")!.text).toBe(edit ? "later edit" : "new disk");
  });
  it("save acknowledgments cannot replace newer in-memory edits", async () => {
    const { store, io } = setup();
    store.edit("/a.md", "submitted");
    const saving = deferred<SaveResult>();
    io.save = () => saving.promise;
    io.read = async () => snap("submitted");
    const task = store.save("/a.md");
    store.edit("/a.md", "newer draft");
    saving.resolve({ kind: "saved", snapshot: snap("submitted") });
    await task;
    expect(store.get("/a.md")!.text).toBe("newer draft");
    expect(store.get("/a.md")!.disk.text).toBe("submitted");
    expect(dirty(store.get("/a.md")!)).toBe(true);
  });
  it("preserves the buffer on deletion and refreshes after recreation", async () => {
    const { store, io } = setup();
    const initial = store.get("/a.md")!.text;
    io.read = async () => {
      throw new Error("Not found");
    };
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.text).toBe(initial);
    expect(store.get("/a.md")!.pending?.error).toContain("Not found");
    io.read = async () => snap("recreated");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.text).toBe("recreated");
    expect(store.get("/a.md")!.pending).toBeUndefined();
  });
  it("retains a pending external snapshot when that file becomes unavailable", async () => {
    const { store, io, disk } = setup();
    store.edit("/a.md", "draft");
    disk("external");
    await store.refresh("/a.md");
    io.read = async () => {
      throw new Error("Deleted");
    };
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.pending?.snapshot?.text).toBe("external");
    expect(store.get("/a.md")!.text).toBe("draft");
  });
  it("does not create duplicate tabs or reset a draft on repeated CLI requests", () => {
    const { store } = setup();
    store.edit("/a.md", "draft");
    store.open({ path: "/a.md", parent: "/", snapshot: snap("disk") });
    expect(store.docs).toHaveLength(1);
    expect(store.get("/a.md")!.text).toBe("draft");
  });
  it("does not restore a closed document after a delayed read", async () => {
    const { store, io } = setup();
    const pending = deferred<Snapshot>();
    io.read = () => pending.promise;
    const task = store.refresh("/a.md");
    store.remove("/a.md");
    pending.resolve(snap("late"));
    await task;
    expect(store.docs).toHaveLength(0);
  });
});
describe("review and recovery", () => {
  it("Mark reviewed clears only the baseline the bar showed", async () => {
    const { store, disk } = setup("earliest");
    disk("at send");
    await store.refresh("/a.md");
    disk("latest");
    await store.refresh("/a.md");
    store.markReviewed("/a.md", snap("at send"));
    expect(store.get("/a.md")!.review).toEqual(snap("earliest"));
    store.markReviewed("/a.md", snap("earliest"));
    expect(store.get("/a.md")!.review).toBeUndefined();
    expect(store.get("/a.md")!.text).toBe("latest");
  });
  it("keeps the last reviewed version across external changes and own saves", async () => {
    const { store, disk } = setup("first");
    disk("second");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.review?.text).toBe("first");
    await store.save("/a.md");
    expect(store.get("/a.md")!.review?.text).toBe("first");
    disk("third");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.review?.text).toBe("first");
    expect(store.get("/a.md")!.reviewFrom).toBe("disk");
    store.update("/a.md", { review: undefined });
    disk("fourth");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.review?.text).toBe("third");
  });
  it("compares with a commit only when nothing is already under review", async () => {
    const { store, disk } = setup("first");
    store.compareWithCommit("/a.md", { text: "first", hash: "same" });
    expect(store.get("/a.md")!.review).toBeUndefined();
    store.compareWithCommit("/a.md", { text: "older", hash: "h" });
    expect(store.get("/a.md")!).toMatchObject({ review: { text: "older" }, reviewFrom: "commit" });
    disk("second");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!).toMatchObject({ review: { text: "older" }, reviewFrom: "commit" });
  });
  it("saves a merged draft only against the explicitly reviewed version", async () => {
    const { store, disk } = setup("base");
    store.edit("/a.md", "draft");
    disk("agent");
    await store.refresh("/a.md");
    const reviewed = store.get("/a.md")!.pending!.snapshot!;
    store.edit("/a.md", "merged");
    disk("agent changed again");
    expect(await store.save("/a.md", reviewed)).toBe(false);
    expect(store.get("/a.md")!.text).toBe("merged");
    expect(store.get("/a.md")!.disk.text).toBe("base");
    const latest = store.get("/a.md")!.pending!.snapshot!;
    expect(await store.save("/a.md", latest)).toBe(true);
    expect(store.get("/a.md")!.disk.text).toBe("merged");
  });
  it("drops the pending version when an external writer restores the baseline, and a normal save works", async () => {
    const { store, disk } = setup("base");
    store.edit("/a.md", "draft");
    disk("agent");
    await store.refresh("/a.md");
    disk("base");
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.pending).toBeUndefined();
    expect(await store.save("/a.md")).toBe(true);
    expect(store.get("/a.md")!.disk.text).toBe("draft");
  });
  it("restores drafts against their saved baseline, not the current disk", async () => {
    const { store, disk } = setup("base");
    store.remove("/a.md");
    disk("changed while away");
    store.restore({ path: "/a.md", text: "recovered draft", disk: snap("base"), mode: "rendered" });
    await store.refresh("/a.md");
    expect(store.get("/a.md")!.text).toBe("recovered draft");
    expect(store.get("/a.md")!.pending?.snapshot?.text).toBe("changed while away");
    store.restore({ path: "/a.md", text: "older checkpoint", disk: snap("base"), mode: "source" });
    expect(store.get("/a.md")!.text).toBe("recovered draft");
  });
  it("keeps Source selected after the reason for it is removed", () => {
    const { store } = setup("x".repeat(300_000));
    expect(store.get("/a.md")!.mode).toBe("source");
    store.edit("/a.md", "Price 5");
    expect(store.get("/a.md")!.mode).toBe("source");
    store.setMode("/a.md", "rendered");
    expect(store.get("/a.md")!.mode).toBe("rendered");
  });
  it("defers the editor gate through reader opens and refreshes, then checks the current bytes", async () => {
    const { store, disk } = setup();
    const path = "/a.md";
    store.remove(path);
    const check = vi.spyOn(fidelity, "sourceReason");
    try {
      store.open({ path, parent: "/", snapshot: snap("# Original\r\n") }, "reader");
      const text = "\uFEFF# Changed\r\n";
      disk(text);
      await store.refresh(path);
      expect(store.get(path)).toMatchObject({ editorPending: true, text, revision: 1 });
      expect(sessionSnapshot(store, "/", path).documents).toEqual([{ path, text, disk: snap(text), mode: "rendered" }]);
      expect(check).not.toHaveBeenCalled();
      store.setMode(path, "rendered");
      expect(check).toHaveBeenCalledExactlyOnceWith(text);
      expect(store.get(path)).toMatchObject({ mode: "source", reason: expect.stringContaining("byte-order"), text, revision: 1 });
      expect(store.get(path)?.editorPending).toBeUndefined();
    } finally { check.mockRestore(); }
  });
  it("never replaces an open draft or its mode with a new reader session", () => {
    const { store } = setup();
    store.edit("/a.md", "unsaved");
    const original = store.get("/a.md");
    store.open({ path: "/a.md", parent: "/", snapshot: snap("# Replacement") }, "reader");
    expect(store.get("/a.md")).toBe(original);
  });
  it("does not run the Markdown parser for typing or unrelated updates", () => {
    const check = vi.spyOn(fidelity, "sourceReason");
    const { store } = setup("hello");
    expect(check).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 100; i++) store.edit("/a.md", `edit ${i}`);
    store.update("/a.md", { notice: "status" });
    expect(check).toHaveBeenCalledTimes(1);
    store.setMode("/a.md", "source");
    store.setMode("/a.md", "rendered");
    expect(check).toHaveBeenCalledTimes(2);
    check.mockRestore();
  });
});

describe("a document over the size limit for Edit", () => {
  const large = "# Large\n\n" + "A paragraph of words.\n\n".repeat(14_000);
  it("opens in Source without a parse, and reads rendered only when Read asks", () => {
    expect(large.length).toBeGreaterThan(fidelity.EDIT_LIMIT);
    const parse = vi.spyOn(fidelity.parser, "parse");
    const { store } = setup(large);
    expect(store.get("/a.md")).toMatchObject({ mode: "source", reason: undefined });
    // Edit asks for the rendered page without Read's word: it stays in Source.
    store.setMode("/a.md", "rendered");
    expect(store.get("/a.md")!.mode).toBe("source");
    expect(parse).not.toHaveBeenCalled();
    store.setMode("/a.md", "rendered", true);
    expect(store.get("/a.md")).toMatchObject({ mode: "rendered", reason: undefined, text: large, revision: 0 });
    parse.mockRestore();
  });
  it("keeps the fidelity gate's reasons for Read", () => {
    const { store } = setup("\uFEFF" + large);
    store.setMode("/a.md", "rendered", true);
    expect(store.get("/a.md")).toMatchObject({ mode: "source", reason: expect.stringContaining("byte-order") });
    const fenced = setup(large + "```js title=a\nx\n```\n").store;
    fenced.setMode("/a.md", "rendered", true);
    expect(fenced.get("/a.md")).toMatchObject({ mode: "source", reason: expect.stringContaining("metadata") });
  });
  it("switches Source, Read, Source without changing a clean text or a dirty draft", () => {
    const { store } = setup(large);
    for (const text of [large, large + "Typed.\n"]) {
      store.edit("/a.md", text);
      const revision = store.get("/a.md")!.revision;
      store.setMode("/a.md", "rendered", true);
      store.setMode("/a.md", "source");
      store.setMode("/a.md", "rendered", true);
      expect(store.get("/a.md")).toMatchObject({ mode: "rendered", text, revision, disk: snap(large) });
      store.setMode("/a.md", "source");
      expect(store.get("/a.md")).toMatchObject({ text, revision });
    }
    expect(dirty(store.get("/a.md")!)).toBe(true);
  });
  it("stays in Read when the file changes on disk, and goes back to Source past the Read limit", async () => {
    const { store, disk } = setup(large);
    store.setMode("/a.md", "rendered", true);
    disk(large + "More.\n");
    await store.refresh("/a.md");
    expect(store.get("/a.md")).toMatchObject({ mode: "rendered", text: large + "More.\n" });
    disk("x".repeat(fidelity.READ_LIMIT + 1));
    await store.refresh("/a.md");
    expect(store.get("/a.md")).toMatchObject({ mode: "source", reason: fidelity.TOO_LARGE_TO_READ });
  });
  it("is read as lines for marks and the outline only in Source", () => {
    expect(readAs({ format: "markdown", mode: "source", text: large })).toBe("lines");
    expect(readAs({ format: "markdown", mode: "rendered", text: large })).toBe("markdown");
    expect(readAs({ format: "markdown", mode: "source", text: "# Small\n" })).toBe("markdown");
    expect(readAs({ format: "html", mode: "source", text: large })).toBe("html");
  });
});

describe("frontmatter", () => {
  it.each([
    "---\ntitle: 'Keep $ and <html>'\n# comment\n---\n\n",
    "+++\r\ntitle = \"Test\"\r\n+++\r\n\r\n",
    "---\r\ntags: [one, two]\r\n...\r\n",
  ])("keeps metadata bytes during body edits: %s", (prefix) => {
    const original = prefix + "# Original\n";
    expect(frontmatter(original).prefix).toBe(prefix);
    expect(sourceReason(original)).toBeUndefined();
    expect(replaceBody(original, "# Edited\n").startsWith(prefix)).toBe(true);
    expect(frontmatter(replaceBody(original, "# Edited\n")).prefix).toBe(prefix);
  });
  it("handles metadata-only files, mixed body syntax, and malformed delimiters", () => {
    const original = "---\ntitle: Test\n---";
    expect(replaceBody(original, "Body\n")).toBe(original + "\nBody\n");
    expect(sourceReason("---\ntitle: Test\n")).toContain("Unclosed");
    expect(sourceReason(original + "\n```js title=a\nx\n```\n")).toContain("metadata");
    expect(frontmatter("plain text").body).toBe("plain text");
    expect(sourceReason("x".repeat(300_000))).toBeUndefined();
    expect(sourceReason("x".repeat(fidelity.READ_LIMIT + 1))).toBe(fidelity.TOO_LARGE_TO_READ);
  });
});

describe("fidelity gate", () => {
  const comments = '# Product\r\n\r\n<!-- impeccable:product-schema 1 -->\r\n\r\nRead <!-- hidden $ metadata -->this.\r\n';
  const diagram = "---\r\ntitle: Keep\r\n---\r\n\r\n# Plan\r\n\r\n```mermaid\r\nflowchart LR\r\n A --> B\r\n```\r\n";
  it.each([
    comments, diagram, '<!-- unclosed', '<script>inert()</script>', '<details><summary>More</summary>Hidden</details>', 'one<br>two',
    'Budget is $500.', 'Set $HOME first.', '$$x$$', 'Use \\[optional\\] args', ':::note\nHi\n:::', 'Claim[^1]\n\n[^1]: Source',
    '[x][ref]\n\n[ref]: https://example.com', '![x][ref]\n\n[ref]: a.png', '```sh\necho $HOME\n```', '```html\n<script>example</script>\n```',
  ])('opens in the rich editor: %s', text => {
    expect(sourceReason(text)).toBeUndefined();
    expect(setup(text).store.get('/a.md')).toMatchObject({ mode: 'rendered', reason: undefined, revision: 0, text });
  });
  it.each([
    ['fence metadata', '```js title="a"\nx\n```', 'metadata'],
    ['Mermaid metadata', '```mermaid title=Keep\ngraph LR; A-->B\n```', 'metadata'],
    ['a dangerous link', '[x](javascript:alert)', 'URL scheme'],
    ['a dangerous image', '![x](file:///etc/passwd)', 'URL scheme'],
    ['a byte-order mark', '\uFEFF# Marked', 'byte-order'],
    ['unclosed frontmatter', '---\ntitle: Open\n\n# Body', 'Unclosed'],
    ['a document too large to read', 'x'.repeat(fidelity.READ_LIMIT + 1), '512 KiB'],
  ])('keeps %s in Source', (_name, text, reason) => {
    expect(sourceReason(text)).toContain(reason);
    expect(setup(text).store.get('/a.md')).toMatchObject({ mode: 'source' });
  });
  it('keeps bytes and drafts across modes, saves, and conflicts for syntax Crepe carries', async () => {
    const { store, disk } = setup(diagram);
    store.setMode('/a.md', 'source');
    store.setMode('/a.md', 'rendered');
    expect(await store.save('/a.md')).toBe(true);
    expect(store.get('/a.md')).toMatchObject({ text: diagram, disk: snap(diagram), revision: 0 });
    store.edit('/a.md', diagram.replace('A --> B', 'A --> C'));
    disk(diagram.replace('A --> B', 'A --> D'));
    await store.refresh('/a.md');
    expect(store.get('/a.md')!.text).toContain('A --> C');
    expect(store.get('/a.md')!.pending?.snapshot?.text).toContain('A --> D');
    expect(dirty(store.get('/a.md')!)).toBe(true);
  });
  it('rechecks the gate on clean disk refresh and explicit mode entry', async () => {
    const { store, disk } = setup('# Plain');
    const blocked = '```js title="a"\nx\n```';
    disk(blocked);
    await store.refresh('/a.md');
    expect(store.get('/a.md')).toMatchObject({ mode: 'source' });
    disk('# Plain again');
    await store.refresh('/a.md');
    expect(store.get('/a.md')!.mode).toBe('source');
    store.setMode('/a.md', 'rendered');
    expect(store.get('/a.md')).toMatchObject({ mode: 'rendered', reason: undefined });
    store.setMode('/a.md', 'source');
    store.edit('/a.md', blocked);
    expect(store.get('/a.md')!.mode).toBe('source');
    store.setMode('/a.md', 'rendered');
    expect(store.get('/a.md')).toMatchObject({ mode: 'source', reason: expect.stringContaining('metadata') });
  });
  it.each([
    ["README", readme],
    ["product record", product],
    ["user guide", userGuide],
  ] as const)("opens the %s in the rich editor without changing bytes", async (_name, text) => {
    const { store } = setup(text);
    expect(store.get("/a.md")).toMatchObject({ mode: "rendered" });
    store.setMode("/a.md", "source");
    store.setMode("/a.md", "rendered");
    expect(store.get("/a.md")).toMatchObject({ mode: "rendered" });
    await store.save("/a.md");
    expect(store.get("/a.md")!.text).toBe(text);
    expect(store.get("/a.md")!.disk.text).toBe(text);
    expect(dirty(store.get("/a.md")!)).toBe(false);
  });
  it("supports ordinary GFM and restores CRLF", () => {
    expect(
      sourceReason(
        "# Hello\n\n- [x] done\n\n|a|b|\n|-|-|\n|c|d|\n\n~~old~~ ![image](assets/test.png)",
      ),
    ).toBeUndefined();
    expect(lineEndings("# Hello\n", "old\r\n")).toBe("# Hello\r\n");
  });
});
