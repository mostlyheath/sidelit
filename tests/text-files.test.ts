// A code or other text file opens in Source, read only: no draft, no save, no checkpoint, no saved baseline.
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../src/appearance";
import type { Snapshot } from "../src/api";
import { historyTarget, menuState, why, type Facts } from "../src/availability";
import { Baselines } from "../src/baselines";
import { Documents, dirty, readOnly } from "../src/documents";
import { formatForPath } from "../src/formats";
import { toolbarItems } from "../src/frame";
import { headings, placeForAnchor } from "../src/headings";
import { sessionSnapshot } from "../src/recovery";
import { allShown } from "../src/shown";

const snap = (text: string): Snapshot => ({ text, hash: "hash:" + text });
const CODE = "// # not a heading\nfn main() {\n    println!(\"hi\");\n}\n";

function setup() {
  let disk = snap(CODE);
  const save = vi.fn(async () => ({ kind: "saved" as const, snapshot: disk }));
  const documents = new Documents({ read: async () => disk, save });
  documents.open({ path: "/p/src/main.rs", parent: "/p/src", snapshot: disk });
  return { documents, save, setDisk: (text: string) => { disk = snap(text); } };
}

describe("code and other text files", () => {
  it("are their own kind; HTML, MDX, and Markdown keep theirs", () => {
    for (const path of ["/p/main.rs", "/p/config.yaml", "/p/Makefile", "/p/a.json", "/p/fragment.html.txt", "/p/icon.svg", "/p/.env", "/p/.html", "/p/.md", "/p.md/notes"])
      expect(formatForPath(path), path).toBe("text");
    expect(formatForPath("/p/a.md")).toBe("markdown");
    expect(formatForPath("/p/a.HTM")).toBe("html");
    expect(formatForPath("/p/a.mdx")).toBe("mdx");
    expect(formatForPath("/p/.notes.md")).toBe("markdown");
  });

  it("open in Source, and stay there whatever mode is asked for", () => {
    const { documents } = setup();
    const doc = documents.get("/p/src/main.rs")!;
    expect(doc.format).toBe("text");
    expect(doc.mode).toBe("source");
    expect(readOnly(doc)).toBe(true);
    documents.setMode(doc.path, "rendered", true);
    expect(documents.get(doc.path)!.mode).toBe("source");
    documents.open({ path: "/p/b.toml", parent: "/p", snapshot: snap("a = 1\n") }, "rendered");
    expect(documents.get("/p/b.toml")!.mode).toBe("source");
  });

  it("ignore edits and refuse to save, in the store itself", async () => {
    const { documents, save } = setup();
    documents.edit("/p/src/main.rs", "changed");
    const doc = documents.get("/p/src/main.rs")!;
    expect(doc.text).toBe(CODE);
    expect(doc.revision).toBe(0);
    expect(dirty(doc)).toBe(false);
    await expect(documents.save("/p/src/main.rs")).rejects.toThrow("This file is read only.");
    expect(save).not.toHaveBeenCalled();
  });

  it("show a change on disk at once and mark it", async () => {
    const { documents, setDisk } = setup();
    setDisk(CODE.replace("hi", "hello"));
    await documents.refresh("/p/src/main.rs");
    const doc = documents.get("/p/src/main.rs")!;
    expect(doc.text).toContain("hello");
    expect(doc.pending).toBeUndefined();
    expect(doc.review?.text).toBe(CODE);
    expect(doc.notice).toBe("Updated from disk");
  });

  it("never enter a recovery checkpoint or a session restore", () => {
    const { documents } = setup();
    documents.open({ path: "/p/a.md", parent: "/p", snapshot: snap("# A\n") });
    expect(sessionSnapshot(documents, "/p", "/p/src/main.rs").documents.map((d) => d.path)).toEqual(["/p/a.md"]);
    documents.restore({ path: "/p/other.rs", text: "x", disk: snap("y"), mode: "source" });
    expect(documents.get("/p/other.rs")).toBeUndefined();
  });

  it("keep their marks in memory only, never as a saved baseline", async () => {
    const { documents, setDisk } = setup();
    const store = { loadBaseline: vi.fn(async () => null), storeBaseline: vi.fn(async () => {}) };
    const baselines = new Baselines(documents, store, () => {});
    documents.subscribe(() => baselines.sync());
    setDisk("fn main() {}\n");
    await documents.refresh("/p/src/main.rs");
    baselines.sync();
    await new Promise((resolve) => setTimeout(resolve));
    expect(documents.get("/p/src/main.rs")!.review).toBeDefined();
    expect(store.loadBaseline).not.toHaveBeenCalled();
    expect(store.storeBaseline).not.toHaveBeenCalled();
  });

  it("have no outline; a line anchor goes to its line", () => {
    expect(headings(CODE, "text")).toEqual([]);
    expect(placeForAnchor(CODE, "text", "L3")).toEqual({ index: 0, line: 3 });
    expect(placeForAnchor(CODE, "text", "L2-L4")).toEqual({ index: 0, line: 2 });
    for (const anchor of ["L0", "L6", "L999", "main", "l3", "L3x"]) expect(placeForAnchor(CODE, "text", anchor), anchor).toBeUndefined();
    expect(placeForAnchor("# Setup\n", "markdown", "setup")).toEqual({ index: 0, line: 1 });
  });

  const facts: Facts = { doc: true, serverUrl: false, format: "text", mode: "source", findable: false, findOpen: false, walk: false, changesShown: false, size: 16, checkingUpdate: false, target: true };
  it("say why Read, Edit, Save, and requests are off", () => {
    expect(why("mode-read", facts)).toBe("Only Markdown opens in Read");
    expect(why("mode-toggle", facts)).toBe("Only Markdown opens in Read");
    expect(why("mode-edit", facts)).toBe("This file is read only");
    expect(why("save", facts)).toBe("This file is read only");
    for (const id of ["save-as", "links", "inspect", "request"]) expect(why(id, facts), id).toBe("Not for a code or text file");
    // Source, Find in Source, Compare with Commit, closing, and the changes stay as they are.
    for (const id of ["mode-source", "compare", "close", "refresh"]) expect(why(id, facts), id).toBeUndefined();
    expect(why("find", facts)).toBe("Find is for a rendered Markdown page. Source has its own.");
    expect(menuState(["save", "mode-read", "mode-edit", "mode-source"], facts, { appearance: DEFAULT_APPEARANCE, font: "plex", sidebar: true, mode: "source", editing: false, inspecting: false, fullWidth: false }).disabled)
      .toEqual(["save", "mode-read", "mode-edit"]);
    // A server preview in front of it is not the file.
    expect(why("request", { ...facts, serverUrl: true })).toBeUndefined();
    // Save and Save As still mean the file behind it.
    expect(why("save", { ...facts, serverUrl: true })).toBe("This file is read only");
    expect(why("save-as", { ...facts, serverUrl: true })).toBe("Not for a code or text file");
  });

  it("have no undo, and no request or inspect button", () => {
    expect(historyTarget(null, { doc: true, serverUrl: false, format: "text", mode: "source", editing: false, notes: false, dialog: false })).toEqual({ kind: "none", reason: "This file is read only" });
    const bar = toolbarItems({ doc: true, serverUrl: false, request: false, format: "text", inspecting: false, notes: 0, notesError: false, notesOpen: false, saveLabel: "Saved" }, { ...allShown(false), "toolbar-inspect": true });
    expect(bar.request).toBe(false);
    expect(bar.inspect).toBe(false);
    expect(bar.save).toBe(false);
  });
});
