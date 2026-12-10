// A code or other text file on another machine (SID-100): its kind follows its name, so it is `text` there as here,
// in Source and read only, and every gate that keeps a remote document or a text file from edits, Save, requests,
// notes, checkpoints, and saved baselines keeps it too. A link to one from a document there goes to Rust, which decides.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const invoked = vi.hoisted(() => [] as { cmd: string; args: unknown }[]);
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string, args: unknown) => { invoked.push({ cmd, args }); return "remote://arthur/home/me/src/server.rs"; }) }));

import { api, type Snapshot } from "../src/api";
import { historyTarget, menuState, why, type Facts } from "../src/availability";
import { Baselines } from "../src/baselines";
import { Documents, dirty, readOnly } from "../src/documents";
import { NOT_TEXT, formatForPath } from "../src/formats";
import { toolbarItems } from "../src/frame";
import { placeForAnchor } from "../src/headings";
import { sessionSnapshot } from "../src/recovery";
import { LINK_OUTSIDE, LINK_TOO_OLD, linkRefusal, linksFrom, pagesNotFrom, remoteLink } from "../src/remote-id";
import { NATIVE } from "../src/shortcuts";
import { allShown } from "../src/shown";

const REPORT = "remote://arthur/home/me/report.md";
const SERVER = "remote://arthur/home/me/src/server.rs";
const CODE = "use std::net::TcpListener;\n\nfn serve() {\n    let listener = TcpListener::bind(\"127.0.0.1:0\");\n}\n";
const snap = (text: string): Snapshot => ({ text, hash: "h:" + text });

function setup() {
  let there = snap(CODE);
  const save = vi.fn(async () => ({ kind: "saved" as const, snapshot: there }));
  const documents = new Documents({ read: async () => there, save });
  documents.open({ path: SERVER, parent: "remote://arthur/home/me/src", snapshot: there }, "rendered");
  return { documents, save, setThere: (text: string) => { there = snap(text); } };
}

describe("a code or text file on another machine", () => {
  it("has the kind its name gives, as a file on this Mac has", () => {
    for (const id of [SERVER, "remote://arthur/home/me/config.yaml", "remote://arthur/srv/Makefile", "remote://arthur/home/me/run.log", "remote://arthur/home/me/.gitignore"])
      expect(formatForPath(id), id).toBe("text");
    expect(formatForPath(REPORT)).toBe("markdown");
    expect(formatForPath("remote://arthur/home/me/page.html")).toBe("html");
    expect(formatForPath("remote://arthur/home/me/page.mdx")).toBe("mdx");
    // The machine's label is not the name: a machine called `notes.md` makes nothing Markdown.
    expect(formatForPath("remote://notes.md/home/me/main.rs")).toBe("text");
  });

  it("opens in Source, read only, whatever mode is asked for", () => {
    const { documents } = setup();
    const doc = documents.get(SERVER)!;
    expect(doc.format).toBe("text");
    expect(doc.mode).toBe("source");
    expect(readOnly(doc)).toBe(true);
    documents.setMode(SERVER, "rendered", true);
    expect(documents.get(SERVER)!.mode).toBe("source");
  });

  it("takes no edit and no Save, in the store itself", async () => {
    const { documents, save } = setup();
    documents.edit(SERVER, "changed");
    const doc = documents.get(SERVER)!;
    expect(doc.text).toBe(CODE);
    expect(dirty(doc)).toBe(false);
    await expect(documents.save(SERVER)).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });

  it("never enters a checkpoint, a restored session, or a saved baseline", async () => {
    const { documents, setThere } = setup();
    documents.open({ path: "/p/a.md", parent: "/p", snapshot: snap("# A\n") });
    expect(sessionSnapshot(documents, "/p", SERVER).documents.map((d) => d.path)).toEqual(["/p/a.md"]);
    documents.restore({ path: "remote://arthur/home/me/other.rs", text: "x", disk: snap("y"), mode: "source" });
    expect(documents.get("remote://arthur/home/me/other.rs")).toBeUndefined();
    const store = { loadBaseline: vi.fn(async () => null), storeBaseline: vi.fn(async () => {}) };
    const baselines = new Baselines(documents, store, () => {});
    documents.subscribe(() => baselines.sync());
    setThere(CODE.replace("serve", "listen"));
    await documents.refresh(SERVER);
    baselines.sync();
    await new Promise((resolve) => setTimeout(resolve));
    // Its marks are there, in memory.
    expect(documents.get(SERVER)!.review?.text).toBe(CODE);
    expect(store.loadBaseline).not.toHaveBeenCalledWith(SERVER);
    expect(store.storeBaseline).not.toHaveBeenCalledWith(SERVER, expect.anything());
  });

  // What App gives for one: no request can go, whatever Pi session is on that machine.
  const facts: Facts = { doc: true, serverUrl: false, format: "text", mode: "source", findable: false, findOpen: false, walk: false, changesShown: false, size: 16, checkingUpdate: false, target: true, remote: "arthur", remoteRequest: NOT_TEXT };
  it("says why Read, Edit, Save, Save As, and requests are off", () => {
    expect(why("mode-read", facts)).toBe("Only Markdown opens in Read");
    expect(why("mode-edit", facts)).toBe("On arthur: read only");
    expect(why("save", facts)).toBe("On arthur: read only");
    expect(why("save-as", facts)).toBe(NOT_TEXT);
    for (const id of ["compare", "links"]) expect(why(id, facts), id).toBe("Not for a document on arthur");
    expect(why("mode-source", facts)).toBeUndefined();
    expect(why("close", facts)).toBeUndefined();
    const disabled = menuState(NATIVE.map((c) => c.id), facts, { theme: "stillwater-deep", font: "plex", sidebar: false, mode: "source", editing: false, inspecting: false, fullWidth: false }).disabled;
    for (const id of ["save", "save-as", "mode-read", "mode-edit", "compare", "links", "inspect", "request"]) expect(disabled, id).toContain(id);
  });

  it("is never offered a request because a Pi session there could take one about Markdown", () => {
    // The reason App would give for Markdown on a machine with a session ready is none at all.
    for (const id of ["request", "inspect"]) {
      expect(why(id, { ...facts, remoteRequest: undefined }), id).toBe(NOT_TEXT);
      expect(why(id, { ...facts, remoteRequest: "Looking for a Pi session on arthur…" }), id).toBe(NOT_TEXT);
      expect(why(id, { ...facts, format: "markdown", remoteRequest: undefined }), id).toBeUndefined();
    }
  });

  it("has no undo, and no Request, Inspect, or Save button", () => {
    expect(historyTarget(null, { doc: true, serverUrl: false, format: "text", mode: "source", editing: false, notes: false, dialog: false, remote: "arthur" }).kind).toBe("none");
    for (const remote of [true, false]) {
      const bar = toolbarItems({ doc: true, serverUrl: false, request: false, format: "text", inspecting: false, notes: 0, notesError: false, notesOpen: false, saveLabel: "Saved", remote }, { ...allShown(false), "toolbar-inspect": true });
      expect(bar.request).toBe(false);
      expect(bar.inspect).toBe(false);
      expect(bar.save).toBe(false);
    }
  });

  it("goes to a line by #L42, as a file here does", () => {
    expect(placeForAnchor(CODE, formatForPath(SERVER), "L3")).toEqual({ index: 0, line: 3 });
    expect(placeForAnchor(CODE, formatForPath(SERVER), "L99")).toBeUndefined();
  });

  it("is refused by every local command, and nothing is invoked", async () => {
    invoked.length = 0;
    const request = { id: "r1", source: "sidelit" as const, document: { path: SERVER, format: "text" as const, revision: 1, diskHash: "h", unsaved: false, capturedAt: "t" },
      selection: { type: "text" as const, text: "x" }, instruction: "", intent: "explain" as const };
    for (const call of [
      api.open(SERVER), api.read(SERVER), api.save(SERVER, "x", "h"), api.copy(SERVER, "x"), api.loadBaseline(SERVER), api.storeBaseline(SERVER, "x"),
      api.storeSession({ documents: [{ path: SERVER, text: "x", disk: snap("x"), mode: "source" }], workspace: null, active: null }),
      api.sendFeedback("s1", request),
    ]) await expect(call).rejects.toThrow(/another machine/);
    expect(invoked).toEqual([]);
  });
});

describe("a link in a document on another machine", () => {
  it("to a code or text file there is Rust's to open, by the document and the link as written", () => {
    expect(remoteLink(REPORT, "src/server.rs#L42")).toEqual({ kind: "file", reference: "src/server.rs#L42", anchor: "L42" });
    expect(remoteLink(REPORT, "../shared/config.yaml")).toEqual({ kind: "file", reference: "../shared/config.yaml", anchor: undefined });
    expect(remoteLink(REPORT, "/etc/hosts")).toEqual({ kind: "file", reference: "/etc/hosts", anchor: undefined });
    expect(remoteLink(REPORT, "Makefile").kind).toBe("file");
    // Markdown is a document as before, asked of the person when it is not granted.
    expect(remoteLink(REPORT, "reports/plan.md#next")).toEqual({ kind: "document", id: "remote://arthur/home/me/reports/plan.md", anchor: "next" });
  });

  it("to a page there is refused in the window, with its own words", () => {
    for (const href of ["page.html", "sub/page.HTM", "notes.mdx#top"]) expect(remoteLink(REPORT, href), href).toEqual({ kind: "refused", why: pagesNotFrom("arthur") });
    expect(pagesNotFrom("arthur")).toBe("HTML and MDX pages do not open from arthur. Markdown, code, and text files there do.");
  });

  it("to a folder, another host, another scheme, or nothing is refused", () => {
    for (const href of ["src/", "..", "../../../..", "file:///etc/hosts", "//zaphod/x.rs", "javascript:alert(1)", "remote://zaphod/x.rs"])
      expect(remoteLink(REPORT, href), href).toEqual({ kind: "refused", why: linksFrom("arthur") });
    expect(remoteLink(REPORT, "").kind).toBe("refused");
  });

  it("is asked of Rust only for a document on another machine", async () => {
    invoked.length = 0;
    await expect(api.remoteLinked("/home/me/report.md", "src/server.rs")).rejects.toThrow(/Not a document on another machine/);
    expect(invoked).toEqual([]);
    expect(await api.remoteLinked(REPORT, "src/server.rs#L42")).toBe(SERVER);
    expect(invoked).toEqual([{ cmd: "remote_linked", args: { document: REPORT, reference: "src/server.rs#L42" } }]);
  });

  it("is answered in Rust's own two sentences, which the window's copies match", () => {
    const rust = readFileSync(new URL("../src-tauri/src/remote/mod.rs", import.meta.url), "utf8").replace(/"\s*\\\n\s*/g, "\"");
    for (const words of [LINK_OUTSIDE, LINK_TOO_OLD]) expect(rust, words).toContain(`"${words}"`);
    expect(LINK_OUTSIDE).toBe("That file is outside this document's folder and the folders Sidelit may read on that machine.");
    expect(LINK_TOO_OLD).toBe("The Sidelit host on that machine is too old to open code and text files. Run the install line there again.");
    // Only those two are said as they are; any other failure is explained as failures are, its text under Details.
    for (const words of [LINK_OUTSIDE, LINK_TOO_OLD]) expect(linkRefusal(words)).toBe(words);
    for (const other of ["That file or folder does not exist on that machine.", "That file is not UTF-8 text.", LINK_OUTSIDE + " And more.", ""]) expect(linkRefusal(other), other).toBeUndefined();
  });
});
