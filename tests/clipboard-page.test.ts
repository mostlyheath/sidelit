import { describe, expect, it, vi } from "vitest";
import { api, type AgentTarget } from "../src/api";
import { historyTarget, why, type Facts } from "../src/availability";
import { Baselines } from "../src/baselines";
import { CLIPBOARD_ONLY, clipboardId, clipboardLink, clipboardTitle, isClipboard } from "../src/clipboard-page";
import { Documents, dirty, readOnly } from "../src/documents";
import { documentStrings } from "../src/error-log";
import { captureLines } from "../src/evidence";
import { EDIT_LIMIT } from "../src/fidelity";
import { formatForPath } from "../src/formats";
import type { FeedbackMessage } from "../src/inspection";
import { Reading } from "../src/reading";
import { sessionSnapshot } from "../src/recovery";
import { machineOf } from "../src/remote-id";
import { toSaved, type SavedRequest } from "../src/request-history";
import { Requests } from "../src/requests";
import { ReviewNotes, emptyReview } from "../src/review";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const path = clipboardId(1);
const text = "# Private answer\r\n";
const disk = { text, hash: "" };
const message: FeedbackMessage = {
  id: "1", source: "sidelit", document: { path, format: "markdown" },
  selection: { type: "text", text }, instruction: "Explain",
};
const batch = { id: "2", source: "sidelit" as const, notes: [message] };
const target: AgentTarget = { id: "agent", label: "Pi", connected: true, busy: false, projectRoot: "/" };

describe("clipboard pages", () => {
  it("reserves the whole scheme, even malformed names, without claiming a folder or machine", () => {
    expect(path).toBe("clipboard://1");
    expect(clipboardTitle(path)).toBe("Clipboard");
    expect(clipboardTitle(clipboardId(2))).toBe("Clipboard 2");
    for (const id of [path, "clipboard://", "clipboard://2/page.html"]) {
      expect(isClipboard(id)).toBe(true);
      expect(machineOf(id)).toBeUndefined();
      expect(formatForPath(id)).toBe("markdown");
    }
    for (const other of [null, undefined, "/clipboard://1", "remote://other/clipboard.md"]) expect(isClipboard(other)).toBe(false);
  });

  it("only follows absolute web and mail links", () => {
    for (const url of ["https://example.org", "HTTP://example.org", "mailto:x@example.org"]) expect(clipboardLink(url)).toBe(true);
    for (const ref of ["", "#title", "other.md", "/a", "//host/file", "file:///a", "javascript:alert(1)", "data:text/plain,x", path])
      expect(clipboardLink(ref)).toBe(false);
  });

  it("uses the Markdown gate, never changes the text and drops the tab on close", async () => {
    const docs = new Documents(api);
    expect(docs.openClipboard(text)).toBe(path);
    expect(docs.get(path)).toMatchObject({ text, format: "markdown", mode: "rendered" });
    expect(documentStrings(docs.docs)).toContain(text);
    docs.setMode(path, "source");
    docs.edit(path, "changed");
    await docs.refresh(path, true);
    expect(docs.compareWithCommit(path, { text: "other", hash: "other" })).toBe(false);
    await expect(docs.save(path)).rejects.toThrow(CLIPBOARD_ONLY);
    const doc = docs.get(path)!;
    expect(readOnly(doc)).toBe(true);
    expect(dirty(doc)).toBe(false);
    expect(doc.text).toBe(text);
    docs.remove(path);
    expect(documentStrings(docs.docs)).not.toContain(text);
    expect(docs.openClipboard("---\nunclosed")).toBe(clipboardId(2));
    expect(docs.docs[0].mode).toBe("source");
    expect(docs.get(docs.openClipboard("a".repeat(EDIT_LIMIT + 1)))?.mode).toBe("source");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps the local draft alone in recovery and skips baseline reads and writes", async () => {
    const docs = new Documents(api);
    docs.openClipboard(text);
    const baselines = new Baselines(docs, api, vi.fn());
    await baselines.flush();
    docs.update(path, { review: disk, reviewFrom: "disk" });
    await baselines.flush();
    expect(invoke).not.toHaveBeenCalled();
    docs.open({ path: "/a.md", parent: "/", snapshot: { text: "", hash: "1" } });
    docs.edit("/a.md", "local");
    for (const kind of ["note", "request"] as const) {
      const session = sessionSnapshot(docs, "/", path, [], { kind, message });
      expect(session.active).toBe("/a.md");
      expect(session.documents.map(d => d.text)).toEqual(["local"]);
      expect(session.unsent).toBeUndefined();
      expect(JSON.stringify(session)).not.toContain(path);
    }
    docs.remove(path);
    docs.restore({ path, text, disk, mode: "rendered" });
    expect(docs.get(path)).toBeUndefined();
  });

  it("never creates or restores a reading place or evidence excerpt", async () => {
    const storeReading = vi.fn(), lookup = vi.fn(() => disk);
    const reading = new Reading({ storeReading, loadReading: async () => ({ entries: [{ path, updated: 1 }] }) }, vi.fn(), lookup);
    await reading.load();
    reading.handoff(path);
    reading.move(path, "read", { block: 1, offset: 0 });
    await reading.seen(path, text, () => true);
    await reading.flush(true);
    expect(reading.snapshot()).toEqual([]);
    expect(reading.has(path)).toBe(false);
    expect(reading.index(path)).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    expect(storeReading).not.toHaveBeenCalled();
    expect(captureLines(path, text, 1, 1)).toBeUndefined();
  });

  it("gives one reason for unavailable actions and leaves reading controls on", () => {
    const facts: Facts = { doc: true, clipboard: true, format: "markdown", serverUrl: false, findable: true,
      findOpen: true, walk: false, changesShown: false, size: 16, checkingUpdate: false, target: true };
    for (const action of ["mode-edit", "save", "save-as", "request", "inspect", "notes", "links", "compare", "refresh", "show-me", "use-evidence", "export-html", "print"])
      expect(why(action, facts), action).toBe(CLIPBOARD_ONLY);
    for (const action of ["save", "save-as"]) expect(why(action, { ...facts, serverUrl: true })).toBe(CLIPBOARD_ONLY);
    for (const action of ["mode-read", "mode-source", "mode-toggle", "close", "find", "clipboard"]) expect(why(action, facts)).toBeUndefined();
    expect(historyTarget(null, { ...facts, editing: false, dialog: false, notes: false, mode: "source" })).toEqual({ kind: "none", reason: CLIPBOARD_ONLY });
  });

  it("rejects notes and requests before an attempt, including history", async () => {
    const notes = new ReviewNotes({ ...api, loadReview: async () => emptyReview() });
    await notes.load();
    await expect(notes.save(message)).rejects.toThrow(CLIPBOARD_ONLY);
    expect(notes.snapshot().record.notes).toEqual([]);
    const requests = new Requests(api);
    for (const intent of ["explain", "review", "edit"] as const) {
      for (const route of [undefined, "pane", "claude"] as const)
        await expect(requests.send({ ...message, intent }, { ...target, route }, message)).rejects.toThrow(CLIPBOARD_ONLY);
    }
    expect(requests.snapshot()).toEqual([]);
    expect(toSaved({ context: message, message, target, sending: false, checking: false, error: "", sentAt: 1 }, "failed")).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("refuses the identity before any local, remote, batch or storage command reaches Rust", async () => {
    const saved: SavedRequest = { id: "1", intent: "edit", quote: message.selection, instruction: "",
      document: { path, format: "markdown", unsaved: false, changes: false }, target, sent: 1, state: "failed" };
    const calls = [
      api.open(path), api.read(path), api.save(path, "", text), api.copy(path, text), api.close(path),
      api.workspace(path), api.list(path), api.collapse(path), api.image(path, "x"), api.link(path, "x"),
      api.link(null, path), api.link("/a.md", path), api.image("/a.md", path), api.linkTargets("/a.md", [path]),
      api.previewAsset("/a.md", path), api.remoteImage("remote://m/a.md", path), api.remoteLinked("remote://m/a.md", path),
      api.reveal(path), api.previewAsset(path, "x"), api.loadBaseline(path), api.storeBaseline(path, text),
      api.requestBaseline("1", path), api.gitStatus(path), api.gitCommitted(path), api.gitReferences(path),
      api.search(path, ""), api.searchContents(path, ""), api.linkTargets(path, []), api.agentTargets(path),
      api.paneTargets(path), api.paneTargets(undefined, path), api.paneSend("1", message), api.sendFeedback("1", message),
      api.claudeTargets(path), api.claudeNoteTargets([path]), api.claudeSend("1", message), api.claudeSendNotes("1", batch),
      api.storeSession({ workspace: null, active: null, documents: [{ path, disk, text, mode: "source" }] }),
      api.storeReading([{ path, updated: 1 }]), api.storeHistory([saved]), api.sendReview("1", batch),
      api.storeReview({ version: 1, notes: [message] }), api.storeReview({ version: 1, notes: [], attempt: { target: "1", message: batch } }),
      api.remoteChoose(path, false), api.remoteOpen(path), api.remoteRead(path), api.remoteImage(path, "x"),
      api.remoteLinked(path, "x"), api.remoteList(path), api.remoteWatch(path), api.remoteUnwatch(path), api.remoteClose(path),
      api.remoteAgentTargets(path), api.remoteSend("a", "1", message), api.remoteClaudeTargets(path),
      api.remoteClaudeSend("a", "1", message), api.remoteRequestBaseline("1", path),
      api.installCommandLine(path), api.installAgentSetup(path),
    ];
    for (const result of await Promise.allSettled(calls)) expect(result.status).toBe("rejected");
    expect(invoke).not.toHaveBeenCalled();
  });
});
