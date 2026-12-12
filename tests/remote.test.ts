import { describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../src/appearance";

// A spy for every command: the guard in api.ts must refuse a remote identity before any of them is invoked.
const invoked = vi.hoisted(() => [] as { cmd: string; args: unknown }[]);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string, args: unknown) => { invoked.push({ cmd, args }); return null; }) }));

import { api, type RemoteStatus, type Snapshot } from "../src/api";
import { Documents, type Transport } from "../src/documents";
import { sessionSnapshot } from "../src/recovery";
import { Baselines } from "../src/baselines";
import { historyTarget, menuState, why, type Facts } from "../src/availability";
import { statusBar, toolbarItems } from "../src/frame";
import { allShown } from "../src/shown";
import { Machines, notGranted, offline } from "../src/remote";
import { INSTALL_COMMAND, MAX_REMEMBERED, hostTooOld, labelOk, noPiOn, REMEMBERED_KEY, cleanPath, isRemote, machineOf, readRemembered, remoteLink, remotePath, stateWords, whereOn } from "../src/remote-id";
import { NATIVE } from "../src/shortcuts";

const ID = "remote://arthur/home/me/notes.md";
const snap = (text: string): Snapshot => ({ text, hash: "h:" + text });

describe("remote identities", () => {
  it("names the machine and the path, and nothing local is one", () => {
    expect(isRemote(ID)).toBe(true);
    expect(isRemote("/home/me/notes.md")).toBe(false);
    expect(machineOf(ID)).toBe("arthur");
    expect(machineOf("/remote://arthur/x.md")).toBeUndefined();
    expect(machineOf("remote://-bad/x.md")).toBeUndefined();
    expect(remotePath(ID)).toBe("/home/me/notes.md");
    expect(whereOn(ID)).toBe("/home/me/notes.md on arthur");
    // Rust takes any character but NUL in a path, a line break too; so must the window, or the guards would miss it.
    expect(machineOf("remote://arthur/home/me/two\nlines.md")).toBe("arthur");
    expect(remotePath("remote://arthur/home/me/two\nlines.md")).toBe("/home/me/two\nlines.md");
  });

  it("takes a destination added over SSH as a machine, `USER@` and all, and refuses what Rust refuses", () => {
    expect(machineOf("remote://me@box/srv/report.md")).toBe("me@box");
    expect(remotePath("remote://me@box/srv/report.md")).toBe("/srv/report.md");
    expect(whereOn("remote://me@box/srv/report.md")).toBe("/srv/report.md on me@box");
    expect(labelOk("me@box") && labelOk("_svc@a.b-c") && labelOk("arthur")).toBe(true);
    for (const bad of ["", "-oProxyCommand=x", "me@-box", "-me@box", "a@b@c", "@box", "me@", "me@box:22", "a b", "x;y", "$(id)", "a\nb", "ssh://box", "x".repeat(65)]) {
      expect(labelOk(bad), bad).toBe(false);
    }
    expect(machineOf("remote://me@box:22/x.md")).toBeUndefined();
    expect(machineOf("remote://@box/x.md")).toBeUndefined();
    expect(machineOf(`remote://${"x".repeat(65)}/x.md`)).toBeUndefined();
    expect(readRemembered(JSON.stringify(["me@box", "-x@y", "arthur"]))).toEqual(["me@box", "arthur"]);
  });

  it("cleans a path as Rust does, refusing one that climbs out of the root", () => {
    expect(cleanPath("/home/me/./a//b.md")).toBe("/home/me/a/b.md");
    expect(cleanPath("/home/me/x/../b.md")).toBe("/home/me/b.md");
    expect(cleanPath("/../etc/passwd")).toBeUndefined();
    expect(cleanPath("relative.md")).toBeUndefined();
  });
});

describe("links in a document on another machine", () => {
  it("opens Markdown on the same machine as a remote document, with its anchor", () => {
    expect(remoteLink(ID, "reports/today.md")).toEqual({ kind: "document", id: "remote://arthur/home/me/reports/today.md", anchor: undefined });
    expect(remoteLink(ID, "../shared/plan.markdown#next-steps")).toEqual({ kind: "document", id: "remote://arthur/home/shared/plan.markdown", anchor: "next-steps" });
    expect(remoteLink(ID, "/srv/docs/a%20b.md")).toEqual({ kind: "document", id: "remote://arthur/srv/docs/a b.md", anchor: undefined });
  });

  it("keeps an anchor on the page and hands web and mail addresses to the browser", () => {
    expect(remoteLink(ID, "#summary")).toEqual({ kind: "anchor", anchor: "summary" });
    expect(remoteLink(ID, "https://example.com/pr/1")).toEqual({ kind: "web", url: "https://example.com/pr/1" });
    expect(remoteLink(ID, "mailto:me@example.com")).toEqual({ kind: "web", url: "mailto:me@example.com" });
  });

  it("refuses everything else: pages, file URLs, other hosts, other schemes, and the way out of /", () => {
    // Any other file there is Rust's to decide (tests/remote-text.test.ts); a picture is answered as not text.
    expect(remoteLink(ID, "picture.png")).toEqual({ kind: "file", reference: "picture.png", anchor: undefined });
    for (const href of ["page.html", "file:///etc/passwd.md", "//zaphod/x.md", "javascript:alert(1)", "remote://zaphod/x.md", "", "../../../../../x.md/.."]) {
      expect(remoteLink(ID, href).kind, href).toBe("refused");
    }
    // A path that climbs above / resolves to / in a URL; it is not a file, so it is refused.
    expect(remoteLink(ID, "../../../..").kind).toBe("refused");
    // What it reaches from there is a name like any other, which Rust refuses as outside the document's folder.
    expect(remoteLink(ID, "../../../../etc").kind).toBe("file");
  });
});

describe("remembered machines", () => {
  it("keeps only labels Rex could give, without repeats, within the bound", () => {
    expect(readRemembered(null)).toEqual([]);
    expect(readRemembered("not json")).toEqual([]);
    expect(readRemembered(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(readRemembered(JSON.stringify(["arthur", "arthur", "-x", "a/b", 7, "zaphod"]))).toEqual(["arthur", "zaphod"]);
    expect(readRemembered(JSON.stringify(Array.from({ length: 20 }, (_, i) => `m${i}`)))).toHaveLength(MAX_REMEMBERED);
  });

  it("are one key, written on remember and forget, and the newest is kept past the bound", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const machines = new Machines(storage);
    expect(machines.snapshot().remembered).toEqual([]);
    for (let i = 0; i < MAX_REMEMBERED + 2; i++) machines.remember(`m${i}`);
    machines.remember("bad/label");
    expect(machines.snapshot().remembered).toHaveLength(MAX_REMEMBERED);
    expect(machines.snapshot().remembered.at(-1)).toBe(`m${MAX_REMEMBERED + 1}`);
    machines.forget(`m${MAX_REMEMBERED + 1}`);
    expect(JSON.parse(store.get(REMEMBERED_KEY)!)).not.toContain(`m${MAX_REMEMBERED + 1}`);
    expect([...store.keys()]).toEqual([REMEMBERED_KEY]);
    expect(new Machines(storage).snapshot().remembered).toEqual(machines.snapshot().remembered);
  });

  it("tracks states and the documents a replaced host no longer serves", () => {
    const machines = new Machines({ getItem: () => null, setItem: () => {} });
    expect(machines.status({ machine: "arthur", state: "connecting" })).toBeUndefined();
    expect(machines.status({ machine: "arthur", state: "connected", version: "1" })?.state).toBe("connecting");
    machines.lose(ID);
    expect(machines.snapshot().lost).toEqual([ID]);
    machines.found(ID);
    expect(machines.snapshot().lost).toEqual([]);
    expect(notGranted("That document is not open.")).toBe(true);
    expect(notGranted("Sidelit has not been allowed to read that on that machine.")).toBe(true);
    expect(notGranted("The Sidelit host on that machine is not connected.")).toBe(false);
    // Away, not gone: the document is read again when the machine returns.
    expect(offline("The Sidelit host on that machine is not connected.")).toBe(true);
    expect(offline("Rex does not list that machine.")).toBe(true);
    expect(offline("That file or folder does not exist on that machine.")).toBe(false);
    expect(offline("That document is not open.")).toBe(false);
  });
});

describe("a machine's state in words", () => {
  const all: RemoteStatus[] = [
    { machine: "arthur", state: "connecting" },
    { machine: "arthur", state: "connected", version: "0.12.0" },
    { machine: "arthur", state: "notConnected", reason: "Rex could not reach that machine." },
    { machine: "arthur", state: "notInstalled" },
    { machine: "arthur", state: "tooOld", version: null },
    { machine: "arthur", state: "tooNew", version: "9.0.0" },
  ];
  it("says each state plainly and what to do next where there is something", () => {
    const words = all.map((s) => stateWords(s, "arthur"));
    for (const w of words) expect(w.text).toMatch(/arthur/);
    expect(words[2].next).toBe("Rex could not reach that machine.");
    expect(words[3]).toMatchObject({ install: true, next: expect.stringMatching(/Run this on arthur/) });
    expect(words[4]).toMatchObject({ install: true, next: expect.stringMatching(/update it/) });
    expect(words[5].next).toMatch(/Check for Updates/);
    expect(words[5].install).toBeUndefined();
    expect(stateWords(undefined, "arthur").short).toBe("Not connected");
  });
  it("gives the install line the user guide gives", async () => {
    const guide = (await import("../docs/user-guide.md?raw")).default;
    expect(guide).toContain(INSTALL_COMMAND);
  });
});

describe("the store with a document on another machine", () => {
  function setup(text = "# Report\n\nFirst.\n") {
    let there = snap(text);
    let fail: unknown;
    const io: Transport = {
      read: vi.fn(async () => { if (fail) throw fail; return there; }),
      save: vi.fn(async () => { throw new Error("never"); }),
    };
    const store = new Documents(io);
    store.open({ path: ID, parent: "remote://arthur/home/me", snapshot: there });
    return { store, io, change: (t: string) => { there = snap(t); }, fail: (e: unknown) => { fail = e; } };
  }

  it("never takes an edit, so its draft is always what was read", () => {
    const { store } = setup();
    store.edit(ID, "# Changed here\n");
    expect(store.get(ID)!.text).toBe("# Report\n\nFirst.\n");
    expect(store.get(ID)!.revision).toBe(0);
  });

  it("refuses to save, without reaching the transport", async () => {
    const { store, io } = setup();
    await expect(store.save(ID)).rejects.toThrow(/On arthur: read only/);
    expect(io.save).not.toHaveBeenCalled();
  });

  it("follows a change, marking it against the text first read, and says where it came from", async () => {
    const { store, change } = setup();
    change("# Report\n\nFirst.\n\nSecond.\n");
    await store.refresh(ID);
    const doc = store.get(ID)!;
    expect(doc.text).toBe("# Report\n\nFirst.\n\nSecond.\n");
    expect(doc.review?.text).toBe("# Report\n\nFirst.\n");
    expect(doc.reviewFrom).toBe("disk");
    expect(doc.notice).toBe("Updated from arthur");
    // A second change keeps the first baseline until the person marks it reviewed.
    change("# Report\n\nThird.\n");
    await store.refresh(ID);
    expect(store.get(ID)!.review?.text).toBe("# Report\n\nFirst.\n");
  });

  it("keeps the page it last read when the machine cannot be reached, and says nothing about the disk", async () => {
    const { store, fail } = setup();
    fail("The Sidelit host on that machine is not connected.");
    await expect(store.refresh(ID)).rejects.toBe("The Sidelit host on that machine is not connected.");
    const doc = store.get(ID)!;
    expect(doc.text).toBe("# Report\n\nFirst.\n");
    expect(doc.pending).toBeUndefined();
  });

  it("ignores a failed read that a later one overtook", async () => {
    const { store, io, change } = setup();
    let failFirst!: (e: unknown) => void;
    (io.read as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }));
    const first = store.refresh(ID);
    change("# Report\n\nNewer.\n");
    await store.refresh(ID);
    failFirst("That document is not open.");
    await expect(first).resolves.toBeUndefined();
    expect(store.get(ID)!.text).toBe("# Report\n\nNewer.\n");
  });

  it("is never checkpointed, restored, or given a saved baseline", async () => {
    const { store } = setup();
    store.open({ path: "/work/plan.md", parent: "/work", snapshot: snap("# Plan\n") });
    const session = sessionSnapshot(store, "/work", ID);
    expect(session.documents.map((d) => d.path)).toEqual(["/work/plan.md"]);
    expect(session.active).toBe("/work/plan.md");
    store.restore({ path: "remote://arthur/home/me/other.md", text: "x", disk: snap("x"), mode: "rendered" });
    expect(store.get("remote://arthur/home/me/other.md")).toBeUndefined();
    const baselineStore = { loadBaseline: vi.fn(async (_path: string) => null), storeBaseline: vi.fn(async (_path: string, _text: string | null) => {}) };
    store.update(ID, { review: snap("old"), reviewFrom: "disk" });
    new Baselines(store, baselineStore, () => {}).sync();
    await Promise.resolve();
    expect(baselineStore.loadBaseline.mock.calls.map(([path]) => path)).toEqual(["/work/plan.md"]);
    expect(baselineStore.storeBaseline).not.toHaveBeenCalled();
  });
});

describe("what is off for a document on another machine", () => {
  const noPi = noPiOn("arthur");
  const facts = (more: Partial<Facts> = {}): Facts => ({ doc: true, serverUrl: false, format: "markdown", length: 20, findable: true, findOpen: false, walk: false, mode: "rendered", changesShown: true, size: 16, checkingUpdate: false, target: true, remote: "arthur", remoteRequest: noPi, ...more });

  it("turns off writing and what needs this Mac, each with its reason", () => {
    const f = facts();
    expect(why("save", f)).toBe("On arthur: read only");
    expect(why("mode-edit", f)).toBe("On arthur: read only");
    for (const id of ["compare", "links"]) expect(why(id, f), id).toBe("Not for a document on arthur");
  });

  it("turns requests on only when Pi on that machine can take one, and says why not", () => {
    for (const id of ["inspect", "request"]) expect(why(id, facts()), id).toBe(noPi);
    expect(why("request", facts({ remoteRequest: hostTooOld("arthur") }))).toBe("The Sidelit host on arthur is older than this needs. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.");
    for (const id of ["inspect", "request"]) expect(why(id, facts({ remoteRequest: undefined })), id).toBeUndefined();
    // Writing stays off.
    expect(why("save", facts({ remoteRequest: undefined }))).toBe("On arthur: read only");
  });

  it("leaves reading on: Read, Source, Find, the outline's steps, appearance, Save As, Close, and the dialog itself", () => {
    const f = facts();
    for (const id of ["mode-read", "mode-source", "mode-toggle", "find", "change-next", "size-up", "theme-stillwater-light", "save-as", "close", "refresh", "remote", "sidebar"]) {
      expect(why(id, f), id).toBeUndefined();
    }
  });

  it("greys the same items in the native menu", () => {
    const disabled = menuState(NATIVE.map((c) => c.id), facts(), { appearance: DEFAULT_APPEARANCE, font: "plex", sidebar: false, editing: false, inspecting: false, fullWidth: false }).disabled;
    for (const id of ["save", "mode-edit", "compare", "links", "inspect", "request"]) expect(disabled, id).toContain(id);
    expect(disabled).not.toContain("save-as");
    expect(disabled).not.toContain("remote");
  });

  it("has no history to undo", () => {
    expect(historyTarget(null, { doc: true, serverUrl: false, format: "markdown", mode: "source", editing: false, notes: false, dialog: false, remote: "arthur" }))
      .toEqual({ kind: "none", reason: "On arthur: read only" });
  });

  it("hides Inspect and Request from the toolbar, and keeps the footer, which names the machine", () => {
    const shown = allShown(false);
    const bar = toolbarItems({ doc: true, serverUrl: false, request: false, format: "markdown", inspecting: false, notes: 0, notesError: false, notesOpen: false, saveLabel: "Saved", remote: true }, { ...shown, "toolbar-inspect": true });
    expect(bar.inspect).toBe(false);
    expect(bar.request).toBe(false);
    expect(bar.save).toBe(false);
    expect(statusBar({ doc: true, serverUrl: false, notice: "", update: false, notes: 0, crlf: false, remote: true }, shown).visible).toBe(true);
    expect(statusBar({ doc: true, serverUrl: false, notice: "", update: false, notes: 0, crlf: false }, shown).visible).toBe(false);
  });
});

describe("local commands refuse a remote identity in the window", () => {
  it("before anything is invoked", async () => {
    invoked.length = 0;
    const calls: Promise<unknown>[] = [
      api.open(ID), api.read(ID), api.save(ID, "h", "x"), api.copy(ID, "x"), api.close(ID), api.workspace("remote://arthur/home/me"),
      api.list("remote://arthur/home/me"), api.collapse("remote://arthur/home/me"), api.image(ID, "a.png"), api.link(ID, "b.md"),
      api.reveal(ID), api.reveal("remote://arthur/home/me"), api.previewAsset(ID, "a.css"), api.loadBaseline(ID), api.storeBaseline(ID, "x"), api.requestBaseline("r", ID), api.gitStatus(ID),
      api.gitCommitted(ID), api.gitReferences(ID), api.search(ID, "q"), api.searchContents(ID, "q"), api.linkTargets(ID, ["b.md"]),
      api.agentTargets("remote://arthur/home/me"),
      api.storeSession({ documents: [{ path: ID, text: "x", disk: snap("x"), mode: "rendered" }], workspace: null, active: null }),
    ];
    for (const call of calls) await expect(call).rejects.toThrow(/another machine/);
    expect(invoked).toEqual([]);
    // A copy on this Mac names no remote path: only a file name is suggested.
    await api.copy(null, "x", "notes.md");
    expect(invoked).toEqual([{ cmd: "save_copy", args: { path: null, text: "x", name: "notes.md" } }]);
  });

  const request = (path: string, more: object = {}) => ({ id: "r1", source: "sidelit" as const, document: { path, format: "markdown" as const, revision: 1, diskHash: "h", unsaved: false, capturedAt: "t" },
    selection: { type: "text" as const, text: "x" }, instruction: "", intent: "explain" as const, ...more });

  it("so a request about a remote document never goes to Pi on this Mac, nor a local one to another machine", async () => {
    invoked.length = 0;
    await expect(api.sendFeedback("s1", request(ID))).rejects.toThrow(/another machine/);
    for (const call of [
      api.remoteAgentTargets("/home/me/notes.md"), api.remoteSend("arthur", "s1", request("/home/me/notes.md")),
      api.remoteRequestBaseline("r1", "/home/me/notes.md"),
      // One about a remote document carries no project on this Mac and no unsaved changes.
      api.remoteSend("arthur", "s1", request(ID, { projectRoot: "/home/me" })),
      api.remoteSend("arthur", "s1", { ...request(ID), document: { ...request(ID).document, unsavedChanges: "x" } }),
    ]) await expect(call).rejects.toThrow(/Not a document on another machine/);
    expect(invoked).toEqual([]);
    await api.remoteSend("arthur", "s1", request(ID));
    expect(invoked.map((c) => c.cmd)).toEqual(["remote_send"]);
  });
});
